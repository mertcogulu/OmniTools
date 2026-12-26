/**
 * AVI to MP4 and MP4 to AVI. What the target holds is copied as it is; what it cannot hold is
 * decoded and encoded again in the browser (WebCodecs): Motion JPEG pictures and PCM or ADPCM
 * sound going into MP4, and pictures other than H.264 or sound other than AAC, MP3 and AC-3
 * going into AVI (sound as PCM).
 */
import { blobReader, type ReadAt } from "../container";
import { RemuxError } from "../remux/iso-demux";
import type { Left } from "../remux/cross";
import { writeMp4, type Frame, type Track } from "../remux/tracks";
import { geometry, videoBitrate } from "../transcode/choose";
import { aacEncodes, audioCodecsAvailable, encodeAudio, encodeVideo, median, nameOf, openSource, pickEncoder, videoDecoderConfig, webCodecsAvailable } from "../transcode/engine";
import { demuxAvi } from "./avi-read";
import { aviSource } from "./avi-tracks";
import { bitmapInfo, waveFormat, writeAvi, type ChunkPart, type OutChunk, type OutStream } from "./avi-write";

type Progress = (done: number, total: number) => void;

export interface AviResult {
  blob: Blob;
  video: { codec: string; copied: boolean; width: number; height: number };
  audio: { codec: string; copied: boolean }[];
  left: Left[];
  /** AVI to MP4: whether the file had an index (else its data was walked). */
  indexed?: boolean;
  /** MP4 to AVI: frame rate of the AVI, and empty chunks that keep the timing of a variable rate. */
  frameRate?: number;
  dropped?: number;
}

const split = (items: (Track | Left)[]) => ({ tracks: items.filter((x): x is Track => !("reason" in x)), left: items.filter((x): x is Left => "reason" in x) });

function fpsOf(t: Track): number {
  const shown = t.frames.map((f) => f.pts).sort((a, b) => a - b);
  const step = median(shown.slice(1).map((v, i) => v - shown[i]!).filter((d) => d > 0));
  return Math.min(240, Math.max(1, t.frameDuration ? 1 / t.frameDuration : step ? 1 / step : 30));
}

/** AVI to MP4. */
export async function aviToMp4(file: Blob, progress?: Progress): Promise<AviResult> {
  const read = blobReader(file);
  const avi = await demuxAvi(read, file.size);
  const { tracks, left } = split((await aviSource(read, avi)).items);
  const videos = tracks.filter((t) => t.kind === "video");
  const video = videos[0];
  if (!video) {
    const lost = left.find((l) => l.kind === "video");
    throw lost ? new RemuxError("codec", lost.codec) : new RemuxError("no_video");
  }
  videos.slice(1).forEach((t) => left.push({ kind: "video", codec: nameOf(t), reason: "codec" }));
  const audios = tracks.filter((t) => t.kind === "audio");
  const needsCodecs = !video.mp4 || audios.some((t) => !t.mp4);
  if (needsCodecs && !webCodecsAvailable()) throw new RemuxError("not_supported", "webcodecs");

  const encodeAudios = audios.filter((t) => !t.mp4);
  const total = (video.mp4 ? 0 : video.frames.length) + encodeAudios.reduce((n, t) => n + t.frames.length, 0);
  let done = 0;
  const tick = (n: number) => progress?.((done = Math.min(total, done + n)), total);

  let outVideo = video;
  let videoCodec = nameOf(video);
  if (!video.mp4) {
    const decoderConfig = await videoDecoderConfig(video);
    if (!decoderConfig) throw new RemuxError("codec", nameOf(video));
    const fps = fpsOf(video);
    const bytes = video.frames.reduce((n, f) => n + f.size, 0);
    const span = video.frames.length / fps;
    const enc = await pickEncoder(["avc", "vp9"], video.width, video.height, fps, (family) => videoBitrate(family, "high", video.width, video.height, fps, span > 0 ? (bytes * 8) / span : 0));
    if (!enc) throw new RemuxError("not_supported", "encoder");
    const g = geometry({ shownWidth: video.width, shownHeight: video.height, rotation: 0 });
    outVideo = await encodeVideo([{ read, t: video, decoderConfig, g, paint: null }], enc, { speed: 1, fps: null }, () => tick(1));
    videoCodec = outVideo.name;
  }
  const outAudio: Track[] = [];
  const audioInfo: AviResult["audio"] = [];
  for (const t of audios) {
    if (t.mp4) {
      outAudio.push(t);
      audioInfo.push({ codec: nameOf(t), copied: true });
      continue;
    }
    if (!audioCodecsAvailable()) {
      left.push({ kind: "audio", codec: nameOf(t), reason: "codec" });
      continue;
    }
    const want = (await aacEncodes(t.rate, Math.min(2, t.channels))) ? "aac" : "opus";
    const out = await encodeAudio([{ read, t, offsetUs: 0, endUs: Infinity }], want, 1, tick);
    outAudio.push(out);
    audioInfo.push({ codec: out.name, copied: false });
  }
  const blob = writeMp4(file, [outVideo, ...outAudio], { created: 0, keepTags: false });
  return { blob, video: { codec: videoCodec, copied: outVideo === video, width: outVideo.width, height: outVideo.height }, audio: audioInfo, left, indexed: avi.indexed };
}

// ---------- MP4 to AVI ----------

export interface ToAviOptions {
  /** Sound as uncompressed PCM, for players and editors without AAC in AVI. */
  pcm: boolean;
}

/** Bytes of single-range frames, read in windows of the file. */
async function* frameBytes(read: ReadAt, frames: Frame[]): AsyncGenerator<[number, Uint8Array]> {
  const WINDOW = 4 * 1024 * 1024;
  for (let i = 0; i < frames.length; ) {
    const d = frames[i]!.data;
    if (d instanceof Uint8Array) {
      yield [i, d];
      i++;
      continue;
    }
    if (!Array.isArray(d) || typeof d[0] !== "number") throw new RemuxError("damaged", "frame parts");
    const from = d[0] as number;
    let to = d[1] as number;
    let j = i + 1;
    while (j < frames.length) {
      const e = frames[j]!.data;
      if (e instanceof Uint8Array || typeof e[0] !== "number" || (e[0] as number) < from || (e[1] as number) - from > WINDOW) break;
      to = Math.max(to, e[1] as number);
      j++;
    }
    const buf = await read(from, to - from);
    for (let k = i; k < j; k++) {
      const [s, e] = frames[k]!.data as [number, number];
      yield [k, buf.subarray(s - from, e - from)];
    }
    i = j;
  }
}

const START = Uint8Array.of(0, 0, 0, 1);

/** The parameter sets of an avcC record as Annex B bytes. */
export function annexBParameterSets(avcC: Uint8Array): Uint8Array {
  const out: number[] = [];
  let p = 5;
  for (const count of [avcC[5]! & 31, -1]) {
    let n = count;
    if (n < 0) n = avcC[p++] ?? 0;
    else p = 6;
    for (let i = 0; i < n && p + 2 <= avcC.length; i++) {
      const len = (avcC[p]! << 8) | avcC[p + 1]!;
      out.push(0, 0, 0, 1, ...avcC.subarray(p + 2, p + 2 + len));
      p += 2 + len;
    }
  }
  return Uint8Array.from(out);
}

/** An H.264 track's frames as Annex B chunk parts, in decode order (start codes in place of lengths). */
async function annexBFrames(read: ReadAt, t: Track, avcC: Uint8Array, order: number[]): Promise<{ parts: ChunkPart[]; size: number }[]> {
  const lengths = (avcC[4]! & 3) + 1;
  const params = annexBParameterSets(avcC);
  const sorted = order.map((i) => t.frames[i]!);
  const out: { parts: ChunkPart[]; size: number }[] = [];
  for await (const [k, b] of frameBytes(read, sorted)) {
    const f = sorted[k]!;
    const parts: ChunkPart[] = f.key ? [params] : [];
    let size = f.key ? params.length : 0;
    const base = f.data instanceof Uint8Array ? -1 : (f.data as [number, number])[0];
    for (let p = 0; p + lengths <= b.length; ) {
      let n = 0;
      for (let q = 0; q < lengths; q++) n = n * 256 + b[p + q]!;
      const s = p + lengths;
      const e = Math.min(b.length, s + n);
      if (e > s) {
        parts.push(START, base < 0 ? b.subarray(s, e) : [base + s, base + e]);
        size += 4 + e - s;
      }
      p = s + n;
    }
    out.push({ parts, size });
  }
  return out;
}

/** A frame rate as AVI's rate over scale. */
export function rational(fd: number, timescale?: number): { rate: number; scale: number } {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  for (const [rate, scale] of [
    [24000, 1001],
    [30000, 1001],
    [60000, 1001],
  ])
    if (Math.abs(fd - scale / rate) < 1e-7) return { rate, scale };
  let rate = timescale && timescale <= 1_000_000 ? timescale : 1_000_000;
  let scale = Math.max(1, Math.round(fd * rate));
  if (Math.abs(scale / rate - fd) > 1e-6) {
    rate = 1_000_000;
    scale = Math.max(1, Math.round(fd * rate));
  }
  const g = gcd(rate, scale);
  return { rate: rate / g, scale: scale / g };
}

/** MPEGLAYER3WAVEFORMAT extra bytes. */
const mp3Extra = (blockSize: number) => Uint8Array.of(1, 0, 2, 0, 0, 0, blockSize & 0xff, blockSize >> 8, 1, 0, 0x71, 0x05);

/** Decodes a sound track to interleaved 16-bit PCM. */
async function decodeToPcm(read: ReadAt, t: Track, tick: (n: number) => void): Promise<{ data: Int16Array[]; rate: number; channels: number }> {
  const d = t.decode!;
  const data: Int16Array[] = [];
  let rate = 0;
  let channels = 0;
  let failure: unknown = null;
  const decoder = new AudioDecoder({
    output: (a) => {
      try {
        if (!rate) {
          rate = a.sampleRate;
          channels = Math.min(8, a.numberOfChannels);
        }
        const n = a.numberOfFrames;
        const out = new Int16Array(n * channels);
        const plane = new Float32Array(n);
        for (let ch = 0; ch < channels; ch++) {
          a.copyTo(plane, { planeIndex: Math.min(ch, a.numberOfChannels - 1), format: "f32-planar" });
          for (let i = 0; i < n; i++) {
            const v = plane[i]!;
            out[i * channels + ch] = v >= 1 ? 32767 : v <= -1 ? -32768 : Math.round(v * 32767);
          }
        }
        data.push(out);
      } catch (e) {
        failure ??= e;
      } finally {
        a.close();
      }
    },
    error: (e) => (failure ??= e),
  });
  decoder.configure({ codec: d.codec, description: d.description, sampleRate: t.rate || 48000, numberOfChannels: t.channels || 2 });
  for await (const [i, bytes] of frameBytes(read, t.frames)) {
    if (failure) break;
    while (decoder.decodeQueueSize > 6) await new Promise((r) => setTimeout(r, 2));
    const f = t.frames[i]!;
    decoder.decode(new EncodedAudioChunk({ type: "key", timestamp: Math.round(f.pts * 1e6), duration: f.dur ? Math.round(f.dur * 1e6) : undefined, data: bytes }));
    tick(1);
  }
  if (!failure) await decoder.flush().catch((e) => (failure ??= e));
  if (decoder.state !== "closed") decoder.close();
  if (failure) throw new RemuxError("damaged", failure instanceof Error ? failure.message : String(failure));
  return { data, rate, channels };
}

async function audioDecodable(t: Track): Promise<boolean> {
  if (!t.decode || !audioCodecsAvailable()) return false;
  try {
    return (await AudioDecoder.isConfigSupported({ codec: t.decode.codec, description: t.decode.description, sampleRate: t.rate || 48000, numberOfChannels: t.channels || 2 })).supported ?? false;
  } catch {
    return false;
  }
}

type Timed = OutChunk & { time: number };

/** MP4 (or MOV) to AVI. */
export async function mp4ToAvi(file: Blob, o: ToAviOptions, progress?: Progress): Promise<AviResult> {
  const { read, src, rotation, container } = await openSource(file);
  if (container !== "mp4" && container !== "mov") throw new RemuxError("not_supported", container);
  const { tracks, left } = split(src.items);
  const videos = tracks.filter((t) => t.kind === "video");
  const video = videos[0];
  if (!video) throw new RemuxError("no_video");
  videos.slice(1).forEach((t) => left.push({ kind: "video", codec: nameOf(t), reason: "codec" }));
  left.splice(0, left.length, ...left.filter((l) => l.kind !== "subtitle" && l.kind !== "other"), ...left.filter((l) => l.kind === "subtitle" || l.kind === "other"));

  // Sound plan: copy AAC, MP3 and AC-3 unless PCM is asked for; decode the rest to PCM.
  type Plan = { t: Track; copy: "aac" | "mp3" | "ac3" | null };
  const plans: Plan[] = [];
  for (const t of tracks.filter((x) => x.kind === "audio")) {
    const codec = t.decode?.codec ?? "";
    const copy = o.pcm ? null : codec.startsWith("mp4a.40") && t.decode?.description ? "aac" : codec === "mp3" ? "mp3" : t.mp4?.format === "ac-3" ? "ac3" : null;
    if (copy) plans.push({ t, copy });
    else if (await audioDecodable(t)) plans.push({ t, copy: null });
    else left.push({ kind: "audio", codec: nameOf(t), reason: "codec" });
  }

  const isAvc = !!video.decode && /^avc[13]\./.test(video.decode.codec) && !!video.decode.description;
  const copyVideo = isAvc && rotation === 0;
  const decodeAudio = plans.filter((p) => !p.copy);
  if ((!copyVideo || decodeAudio.length) && !webCodecsAvailable()) throw new RemuxError("not_supported", "webcodecs");
  const total = (copyVideo ? 0 : video.frames.length) + decodeAudio.reduce((n, p) => n + p.t.frames.length, 0);
  let done = 0;
  const tick = (n: number) => progress?.((done = Math.min(total, done + n)), total);

  // The picture: H.264 as it is, anything else (or a turned picture) encoded to H.264.
  let pic = video;
  let avcC = video.decode?.description;
  if (!copyVideo) {
    const decoderConfig = await videoDecoderConfig(video);
    if (!decoderConfig) throw new RemuxError("codec", nameOf(video));
    const fps = fpsOf(video);
    const g = geometry({ shownWidth: video.displayWidth || video.width, shownHeight: video.displayHeight || video.height, rotation });
    const enc = await pickEncoder(["avc"], g.width, g.height, fps, (family) => videoBitrate(family, "high", g.width, g.height, fps, 0));
    if (!enc) throw new RemuxError("not_supported", "encoder");
    pic = await encodeVideo([{ read, t: video, decoderConfig, g, paint: null }], enc, { speed: 1, fps: null }, () => tick(1));
    avcC = pic.mkv?.codecPrivate;
    if (!avcC) throw new RemuxError("damaged", "no avcC");
  }
  const width = pic.width;
  const height = pic.height;
  // Decode order, one frame per time slot of the frame rate; gaps (a variable rate) get empty chunks.
  const order = pic.frames.map((_, i) => i).sort((a, b) => pic.frames[a]!.dts - pic.frames[b]!.dts || a - b);
  const fd = 1 / fpsOf(pic);
  const { rate, scale } = rational(fd, pic.timescale);
  const slotLength = scale / rate;
  const frames = await annexBFrames(read, pic, avcC!, order);
  const streams: OutStream[] = [{ type: "vids", handler: "H264", scale, rate, sampleSize: 0, format: bitmapInfo(width, height, "H264"), width, height }];
  const chunks: Timed[] = [];
  const dts0 = pic.frames[order[0]!]!.dts;
  let slot = -1;
  let dropped = 0;
  order.forEach((i, k) => {
    const want = Math.max(slot + 1, Math.round((pic.frames[i]!.dts - dts0) / slotLength));
    for (let s = slot + 1; s < want; s++, dropped++) chunks.push({ stream: 0, size: 0, key: false, duration: 1, parts: [], time: s * slotLength });
    slot = want;
    chunks.push({ stream: 0, size: frames[k]!.size, key: pic.frames[i]!.key, duration: 1, parts: frames[k]!.parts, time: slot * slotLength });
  });

  // The sound.
  const audioInfo: AviResult["audio"] = [];
  for (const p of plans) {
    const t = p.t;
    const n = streams.length;
    if (p.copy) {
      const durs = t.frames.map((f) => f.dur ?? 0).filter((x) => x > 0);
      // Samples a frame, snapped to the codec's frame sizes (MP4 durations may be rounded).
      const sizes = p.copy === "aac" ? [1024, 960, 2048] : p.copy === "mp3" ? [1152, 576, 384] : [1536];
      const measured = median(durs) * t.rate;
      const perFrame = measured ? sizes.reduce((best, n) => (Math.abs(n - measured) < Math.abs(best - measured) ? n : best)) : sizes[0]!;
      const bytes = t.frames.reduce((s, f) => s + f.size, 0);
      const seconds = Math.max(1e-3, (t.frames.length * perFrame) / t.rate);
      const avg = Math.round(bytes / seconds);
      const format =
        p.copy === "aac"
          ? waveFormat(0xff, t.channels, t.rate, avg, perFrame, 16, t.decode!.description!)
          : p.copy === "mp3"
            ? waveFormat(0x55, t.channels, t.rate, avg, 1, 0, mp3Extra(Math.round(bytes / Math.max(1, t.frames.length))))
            : waveFormat(0x2000, t.channels, t.rate, avg, 3840, 0);
      streams.push({ type: "auds", handler: "", scale: perFrame, rate: t.rate, sampleSize: 0, format });
      const first = t.frames[0]?.pts ?? 0;
      t.frames.forEach((f) => {
        if (!Array.isArray(f.data) || typeof f.data[0] !== "number") throw new RemuxError("damaged", "frame parts");
        chunks.push({ stream: n, size: f.size, key: true, duration: 1, parts: [f.data as [number, number]], time: f.pts - first + Math.max(0, first) });
      });
      audioInfo.push({ codec: nameOf(t), copied: true });
      continue;
    }
    const pcm = await decodeToPcm(read, t, tick);
    if (!pcm.rate) continue;
    const block = 2 * pcm.channels;
    streams.push({ type: "auds", handler: "", scale: 1, rate: pcm.rate, sampleSize: block, format: waveFormat(1, pcm.channels, pcm.rate, pcm.rate * block, block, 16) });
    // Silence for sound that starts after the picture, then chunks of about a quarter second.
    const lead = Math.max(0, Math.round((t.frames[0]?.pts ?? 0) * pcm.rate));
    if (lead * block > 2 ** 31 || pcm.data.reduce((s, a) => s + a.length * 2, 0) > 2 ** 31) throw new RangeError("PCM too large");
    const all: Int16Array[] = lead ? [new Int16Array(lead * pcm.channels), ...pcm.data] : pcm.data;
    const per = Math.round(pcm.rate / 4) * pcm.channels;
    let pending: Int16Array[] = [];
    let have = 0;
    let written = 0;
    const flush = () => {
      if (!have) return;
      const joined = new Int16Array(have);
      let at = 0;
      for (const a of pending) {
        joined.set(a, at);
        at += a.length;
      }
      const bytes = new Uint8Array(joined.buffer);
      chunks.push({ stream: n, size: bytes.length, key: true, duration: have / pcm.channels, parts: [bytes], time: written / pcm.rate });
      written += have / pcm.channels;
      pending = [];
      have = 0;
    };
    for (const a of all) {
      pending.push(a);
      have += a.length;
      if (have >= per) flush();
    }
    flush();
    audioInfo.push({ codec: "PCM", copied: false });
  }

  // Stored in time order, the picture first at equal times.
  const stored = chunks.map((c, i) => ({ c, i })).sort((a, b) => a.c.time - b.c.time || a.c.stream - b.c.stream || a.i - b.i);
  const blob = writeAvi(file, streams, stored.map((x) => x.c), (1e6 * scale) / rate);
  return { blob, video: { codec: "H.264", copied: copyVideo, width, height }, audio: audioInfo, left, frameRate: rate / scale, dropped };
}
