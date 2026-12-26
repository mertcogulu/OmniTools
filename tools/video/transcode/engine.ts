/**
 * Re-encoding video in the browser with WebCodecs: the source's frames are decoded, drawn turned,
 * cropped, flipped or scaled when asked (OffscreenCanvas), encoded again (H.264, VP9 or VP8), and
 * written with the remuxer's MP4 and Matroska writers. Sound is copied when the target can hold
 * it, else decoded and encoded again (AAC or Opus). Nothing leaves the browser.
 */
import { blobReader, detectVideoContainer, type ReadAt } from "../container";
import * as C from "../remux/codecs";
import { readIso, readMkv, type Left, type Source } from "../remux/cross";
import { demuxIso, RemuxError } from "../remux/iso-demux";
import { demuxMkv } from "../remux/mkv";
import { writeMkv, writeMp4, type Frame, type Track } from "../remux/tracks";
import { cueText, drawCue, drawMark, type Cue, type Mark, type SubtitleStyle } from "./paint";
import { Resampler } from "./resample";
import { TimeStretcher } from "./stretch";
import { candidates, drawMatrix, geometry, padded, untouched, videoBitrate, type Crop, type Family, type Geometry, type Quality } from "./choose";

export type Target = "mp4" | "webm" | "mkv";

export interface TranscodeOptions {
  target: Target;
  /** Video codecs to encode with, best first: the first this browser can encode is used. */
  video: Family[];
  /** Source codecs (WebCodecs strings' first part, as "avc1") copied unchanged when the picture is not edited. */
  copyVideo?: string[];
  /** Copied unchanged too, but only when this browser cannot encode the first codec of `video`. */
  copyIfNoEncoder?: string[];
  quality: Quality;
  /** A box the picture is scaled down to fit in, or exact sizes with `exact`. */
  fit?: { width: number; height: number } | null;
  /** Scale down so the shorter side is at most this (720 for "720p"), keeping the shape. */
  shortSide?: number | null;
  exact?: boolean;
  /** In the turned picture's pixels. */
  crop?: Crop | null;
  /** An output size the picture is fitted into, centred, with black bars. */
  pad?: { width: number; height: number } | null;
  flipH?: boolean;
  flipV?: boolean;
  /** Encode sound again unless it is AAC or MP3, so the MP4 plays everywhere. */
  compatibleAudio?: boolean;
  /** Playback speed (0.25–4): times are divided by it; the sound keeps its pitch. */
  speed?: number;
  /** A constant output frame rate: frames are dropped or repeated to fill it. */
  frameRate?: number | null;
  /** Leave the sound out. */
  mute?: boolean;
  /** Drawn over every frame. */
  watermark?: Mark | null;
  /** Burned into the picture, timed in the source's seconds. */
  subtitles?: { cues: Cue[]; style: SubtitleStyle } | null;
  keepTags: boolean;
}

export interface TranscodeResult {
  blob: Blob;
  video: { codec: string; width: number; height: number; copied: boolean; frameRate?: number };
  audio: { codec: string; copied: boolean }[];
  left: Left[];
  /** The file's rotation setting, now part of the picture. */
  turned: number;
  /** The sound was left out as asked. */
  muted?: boolean;
}

type Progress = (done: number, total: number) => void;

export const FAMILY_NAME: Record<Family, string> = { avc: "H.264", vp9: "VP9", vp8: "VP8" };
export const WEBM_VIDEO = ["V_VP8", "V_VP9", "V_AV1"];
export const WEBM_AUDIO = ["A_OPUS", "A_VORBIS"];
const KEY_EVERY = 2_000_000; // µs: a keyframe at least this often, so the result seeks well
const QUEUE = 6;

export function webCodecsAvailable(): boolean {
  return typeof VideoEncoder !== "undefined" && typeof VideoDecoder !== "undefined" && typeof EncodedVideoChunk !== "undefined" && typeof OffscreenCanvas !== "undefined";
}
export const audioCodecsAvailable = () => typeof AudioEncoder !== "undefined" && typeof AudioDecoder !== "undefined";

/** A readable codec name for the result lines. */
export function nameOf(t: Track): string {
  const c = t.decode?.codec ?? "";
  const pairs: [string, string][] = [["avc", "H.264"], ["hvc1", "HEVC"], ["hev1", "HEVC"], ["av01", "AV1"], ["vp09", "VP9"], ["vp8", "VP8"], ["mp4a.40", "AAC"], ["mp3", "MP3"], ["opus", "Opus"], ["vorbis", "Vorbis"], ["flac", "FLAC"], ["ac-3", "AC-3"], ["ec-3", "E-AC-3"]];
  return pairs.find(([p]) => c.startsWith(p))?.[1] ?? t.name;
}

export async function aacEncodes(rate: number, channels: number): Promise<boolean> {
  try {
    return !!(await AudioEncoder.isConfigSupported({ codec: "mp4a.40.2", sampleRate: rate, numberOfChannels: Math.min(2, channels), bitrate: 128_000 })).supported;
  } catch {
    return false;
  }
}

/** The source's frames in decode order, read in windows instead of one read per frame. */
async function* frameBytes(read: ReadAt, frames: Frame[]): AsyncGenerator<[number, Uint8Array]> {
  const WINDOW = 4 * 1024 * 1024;
  const range = (k: number) => frames[k].data as [number, number];
  for (let i = 0; i < frames.length; ) {
    const from = range(i)[0];
    let to = range(i)[1];
    let j = i + 1;
    while (j < frames.length) {
      const [s, e] = range(j);
      if (s < from || e - from > WINDOW) break;
      to = Math.max(to, e);
      j++;
    }
    const buf = await read(from, to - from);
    for (let k = i; k < j; k++) {
      const [s, e] = range(k);
      yield [k, buf.subarray(s - from, e - from)];
    }
    i = j;
  }
}

/** Resolves when a codec's queue shrinks (or soon anyway, so a stalled codec cannot hang us). */
function settle(...codecs: { addEventListener(type: "dequeue", fn: () => void, o: { once: boolean }): void }[]): Promise<void> {
  return new Promise((done) => {
    const t = setTimeout(done, 25);
    for (const c of codecs)
      c.addEventListener(
        "dequeue",
        () => {
          clearTimeout(t);
          done();
        },
        { once: true },
      );
  });
}

const bytesOf = (b: AllowSharedBufferSource) => (ArrayBuffer.isView(b) ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength) : new Uint8Array(b)).slice();
export const median = (v: number[]) => (v.length ? [...v].sort((a, b) => a - b)[v.length >> 1] : 0);

/** Presentation durations (µs) of frames in decode order: up to the next frame shown. */
function showDurations(pts: number[], last: number): number[] {
  const order = pts.map((_, i) => i).sort((a, b) => pts[a] - pts[b]);
  const out = new Array<number>(pts.length).fill(last);
  for (let j = 0; j + 1 < order.length; j++) out[order[j]] = Math.max(1, pts[order[j + 1]] - pts[order[j]]);
  return out;
}

interface Encoded {
  ts: number;
  dur: number;
  key: boolean;
  data: Uint8Array;
}

/** Frames out of an encoder, as track frames on the shared timeline. */
function framesFrom(chunks: Encoded[], shift: number): Frame[] {
  const pts = chunks.map((c) => c.ts / 1e6 - shift);
  const order = [...pts].sort((a, b) => a - b);
  return chunks.map((c, k) => ({ pts: pts[k], dts: order[k], dur: c.dur ? c.dur / 1e6 : undefined, key: c.key, size: c.data.length, data: c.data }));
}

export async function pickEncoder(families: Family[], width: number, height: number, fps: number, bitrate: (f: Family) => number): Promise<{ family: Family; config: VideoEncoderConfig } | null> {
  for (const family of families) {
    for (const codec of candidates(family, width, height, fps)) {
      const config: VideoEncoderConfig = { codec, width, height, bitrate: bitrate(family), framerate: fps, bitrateMode: "variable", latencyMode: "quality", hardwareAcceleration: "no-preference" };
      if (family === "avc") config.avc = { format: "avc" };
      try {
        if ((await VideoEncoder.isConfigSupported(config)).supported) return { family, config };
      } catch {
        // An invalid string for this browser: try the next one.
      }
    }
  }
  return null;
}

export async function videoDecoderConfig(t: Track): Promise<VideoDecoderConfig | null> {
  if (!t.decode) return null;
  const config: VideoDecoderConfig = { codec: t.decode.codec, codedWidth: t.width, codedHeight: t.height, hardwareAcceleration: "no-preference" };
  if (t.decode.description) config.description = t.decode.description;
  if (t.decode.colorSpace) config.colorSpace = t.decode.colorSpace as VideoColorSpaceInit;
  if (t.displayWidth && t.displayHeight && (t.displayWidth !== t.width || t.displayHeight !== t.height)) {
    config.displayAspectWidth = t.displayWidth;
    config.displayAspectHeight = t.displayHeight;
  }
  try {
    return (await VideoDecoder.isConfigSupported(config)).supported ? config : null;
  } catch {
    return null;
  }
}

/** Decodes, edits and encodes the picture. */
/** One source's picture going into the encoder. Every part's geometry has the same output size. */
export interface VideoPart {
  read: ReadAt;
  t: Track;
  decoderConfig: VideoDecoderConfig;
  g: Geometry;
  paint: Paint | null;
}

/** A video track's frame times (µs), its usual frame length, and where its picture ends (s). */
export function videoSpan(t: Track) {
  const frames = t.frames;
  const ptsUs = frames.map((f) => Math.round(f.pts * 1e6));
  const steps = ptsUs.slice(1).map((v, i) => Math.abs(v - ptsUs[i]));
  const typical = Math.round((t.frameDuration ?? 0) * 1e6) || median(steps) || 33_333;
  // How long the last frame shows: to the edit's end, its stated duration, or the file's end.
  let lastIdx = 0;
  ptsUs.forEach((v, k) => v >= ptsUs[lastIdx] && (lastIdx = k));
  const lastPts = frames[lastIdx]?.pts ?? 0;
  let tail = t.presentEnd !== undefined ? t.presentEnd - lastPts : (frames[lastIdx]?.dur ?? (t.end !== undefined ? t.end - lastPts : 0));
  if (!(tail > 0 && tail <= 1) || tail * 1e6 < typical / 2) tail = typical / 1e6;
  return { ptsUs, typical, tail, end: t.presentEnd ?? lastPts + tail };
}

/** Decodes each part in turn, draws it where its geometry says, and encodes one picture track. */
export async function encodeVideo(parts: VideoPart[], enc: { family: Family; config: VideoEncoderConfig }, timing: { speed: number; fps: number | null }, progress: (n: number) => void): Promise<Track> {
  const { speed, fps: outFps } = timing;
  const spans = parts.map((p) => videoSpan(p.t));
  /** Where each part starts in the output (µs), and where the output ends. */
  const starts: number[] = [];
  let outEndUs = 0;
  for (const sp of spans) {
    starts.push(outEndUs);
    outEndUs += Math.round((sp.end * 1e6) / speed);
  }
  const slotUs = outFps ? 1e6 / outFps : 0;
  const slotAt = (k: number) => Math.round(k * slotUs);
  /** A slot's length; the last one stops where the source ends. */
  const slotLength = (k: number) => Math.min(slotAt(k + 1), outEndUs) - slotAt(k);

  const chunks: Encoded[] = [];
  let config: EncodedVideoChunkMetadata["decoderConfig"];
  let failure: unknown = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (meta?.decoderConfig && !config) config = meta.decoderConfig;
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      chunks.push({ ts: chunk.timestamp, dur: chunk.duration ?? 0, key: chunk.type === "key", data });
    },
    error: (e) => (failure ??= e),
  });
  encoder.configure(enc.config);

  const g0 = parts[0].g;
  const drawn = parts.some((p) => p.paint || !untouched(p.g, p.t.width, p.t.height));
  const canvas = drawn ? new OffscreenCanvas(g0.width, g0.height) : null;
  const ctx = canvas?.getContext("2d", { alpha: false }) ?? null;
  if (drawn && !ctx) throw new RemuxError("not_supported", "canvas");
  let lastKey = -Infinity;
  let done = 0;
  const encodeAt = (frame: VideoFrame, timestamp: number, duration: number) => {
    const copy = new VideoFrame(frame, { timestamp, duration: Math.max(1, Math.round(duration)) });
    const key = timestamp - lastKey >= KEY_EVERY;
    if (key) lastKey = timestamp;
    encoder.encode(copy, { keyFrame: key });
    copy.close();
  };
  // With a constant frame rate, each slot shows the latest frame up to half a slot after it.
  let held: VideoFrame | null = null;
  let slot = 0;
  for (const [k, part] of parts.entries()) {
    const { read, t, g, paint } = part;
    const frames = t.frames;
    const first = frames.findIndex((f) => f.key);
    if (first < 0) throw new RemuxError("damaged", "no keyframe");
    const { ptsUs, typical, tail } = spans[k];
    const endUs = t.presentEnd !== undefined ? Math.round(t.presentEnd * 1e6) : Infinity;
    const durUs = showDurations(ptsUs, Math.round(tail * 1e6));
    const direct = !paint && untouched(g, t.width, t.height);
    const m = drawMatrix(g);
    const bars = padded(g);
    const base = starts[k];
    const decoder = new VideoDecoder({
      output: (frame) => {
        const ts = frame.timestamp;
        if (ts < 0 || ts >= endUs || failure) {
          frame.close();
          return;
        }
        let out = frame;
        const duration = frame.duration;
        if (!direct && ctx && canvas) {
          if (bars) {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.fillStyle = "#000";
            ctx.fillRect(0, 0, g.width, g.height);
          }
          ctx.setTransform(...m);
          ctx.imageSmoothingQuality = "high";
          ctx.drawImage(frame, 0, 0, g.shownWidth, g.shownHeight);
          paint?.(ctx, ts / 1e6);
          out = new VideoFrame(canvas, { timestamp: ts, duration: frame.duration ?? undefined });
          frame.close();
        }
        const at = base + Math.round(ts / speed);
        if (!outFps) {
          encodeAt(out, at, (duration ?? typical) / speed);
          out.close();
        } else if (held) {
          for (; slotAt(slot) + slotUs / 2 <= at && slotAt(slot) < outEndUs; slot++) encodeAt(held, slotAt(slot), slotLength(slot));
          held.close();
          held = out;
        } else {
          slot = Math.max(0, Math.ceil((at - slotUs / 2) / slotUs));
          held = out;
        }
        progress(++done);
      },
      error: (e) => (failure ??= e),
    });
    decoder.configure(part.decoderConfig);
    for await (const [n, data] of frameBytes(read, frames.slice(first))) {
      const i = n + first;
      while (!failure && (decoder.decodeQueueSize > QUEUE || encoder.encodeQueueSize > QUEUE)) await settle(decoder, encoder);
      if (failure) break;
      decoder.decode(new EncodedVideoChunk({ type: frames[i].key ? "key" : "delta", timestamp: ptsUs[i], duration: durUs[i], data }));
    }
    if (!failure) await decoder.flush().catch((e) => (failure ??= e));
    if (decoder.state !== "closed") decoder.close();
    if (failure) break;
  }
  if (held) {
    const last: VideoFrame = held;
    if (!failure) for (; slotAt(slot) < outEndUs; slot++) encodeAt(last, slotAt(slot), slotLength(slot));
    last.close();
  }
  if (!failure) await encoder.flush().catch((e) => (failure ??= e));
  if (encoder.state !== "closed") encoder.close();
  if (failure) throw new RemuxError("damaged", failure instanceof Error ? failure.message : String(failure));
  if (!chunks.length) throw new RemuxError("damaged", "no frames");

  const W = g0.width;
  const H = g0.height;
  const desc = config?.description ? bytesOf(config.description) : undefined;
  let mp4: Track["mp4"] = null;
  let mkv: Track["mkv"];
  if (enc.family === "avc") {
    if (!desc) throw new RemuxError("damaged", "no avcC");
    mp4 = { entry: C.visualEntry("avc1", W, H, [C.box("avcC", desc)]), format: "avc1" };
    mkv = { codec: "V_MPEG4/ISO/AVC", codecPrivate: desc };
  } else if (enc.family === "vp9") {
    mp4 = { entry: C.visualEntry("vp09", W, H, [C.vpccFromFrame(chunks.find((c) => c.key)!.data, W, H)]), format: "vp09" };
    mkv = { codec: "V_VP9" };
  } else mkv = { codec: "V_VP8" };
  const outFrames = framesFrom(chunks, 0);
  if (outFps) {
    // Exact slot lengths (the encoder's are rounded to microseconds); the last stops at the end.
    let last = 0;
    outFrames.forEach((f, i) => f.pts > outFrames[last].pts && (last = i));
    outFrames.forEach((f, i) => (f.dur = i === last ? Math.max(1e-3, Math.min(1 / outFps, outEndUs / 1e6 - f.pts)) : 1 / outFps));
  }
  const t = parts[0].t;
  const one = parts.length === 1;
  const sameRate = parts.every((p) => p.t.frameDuration && Math.abs(p.t.frameDuration - (t.frameDuration ?? 0)) < 1e-9);
  return {
    kind: "video",
    name: FAMILY_NAME[enc.family],
    frames: outFrames,
    timescale: speed !== 1 || outFps || !one ? 90000 : t.timescale,
    precision: t.timescale || speed !== 1 || outFps || !one ? 0 : t.precision,
    frameDuration: outFps ? 1 / outFps : sameRate && t.frameDuration ? t.frameDuration / speed : undefined,
    presentEnd: !one ? outEndUs / 1e6 : t.presentEnd !== undefined ? t.presentEnd / speed : undefined,
    language: t.language,
    width: W,
    height: H,
    displayWidth: W,
    displayHeight: H,
    rate: 0,
    channels: 0,
    bits: 0,
    mp4,
    mkv,
  };
}

/** Samples an AAC encoder adds in front (its priming), measured: a tone burst in, found again out. */
async function aacPriming(config: AudioEncoderConfig): Promise<number> {
  const rate = config.sampleRate;
  const channels = config.numberOfChannels;
  const start = 8192;
  const total = start + 8192;
  const chunks: EncodedAudioChunk[] = [];
  let description: Uint8Array | undefined;
  const enc = new AudioEncoder({ output: (c, m) => (chunks.push(c), m?.decoderConfig?.description && !description && (description = bytesOf(m.decoderConfig.description))), error: () => {} });
  enc.configure(config);
  for (let at = 0; at < total; at += 4096) {
    const d = new Float32Array(4096 * channels);
    for (let i = 0; i < 4096; i++) {
      const k = at + i;
      const v = k >= start ? 0.5 * Math.sin(((k - start) * 2 * Math.PI * 1000) / rate) : 0;
      for (let ch = 0; ch < channels; ch++) d[ch * 4096 + i] = v;
    }
    enc.encode(new AudioData({ format: "f32-planar", sampleRate: rate, numberOfFrames: 4096, numberOfChannels: channels, timestamp: Math.round((at / rate) * 1e6), data: d }));
  }
  await enc.flush();
  enc.close();
  const out: number[] = [];
  const dec = new AudioDecoder({
    output: (a) => {
      const d = new Float32Array(a.numberOfFrames);
      a.copyTo(d, { planeIndex: 0, format: "f32-planar" });
      out.push(...d);
      a.close();
    },
    error: () => {},
  });
  dec.configure({ codec: config.codec, sampleRate: rate, numberOfChannels: channels, description });
  for (const c of chunks) dec.decode(c);
  await dec.flush();
  dec.close();
  const at = out.findIndex((x) => Math.abs(x) > 0.25);
  if (at < 0) return 2112;
  const delay = at - start;
  // Encoders use a handful of known values; the threshold lands a few samples into the burst.
  for (const known of [0, 1024, 2048, 2112]) if (Math.abs(delay - known) <= 48) return known;
  return Math.max(0, delay);
}

interface AudioPlan {
  track: Track;
  /** Encode again with this codec, or copy when null. */
  encode: "aac" | "opus" | null;
}

/** One source's sound on the output timeline; `t` null is a clip without sound (silence). */
export interface AudioPart {
  read: ReadAt;
  t: Track | null;
  /** Where the part starts in the output (µs). */
  offsetUs: number;
  /** Where its sound stops, in its own time (µs). */
  endUs: number;
}

/** Mixes planes to `outCh` channels: 5.1 (L R C LFE Ls Rs) with the usual -3 dB, mono doubled. */
function mixTo(planes: Float32Array[], outCh: number): Float32Array[] {
  const inCh = planes.length;
  if (inCh === outCh) return planes;
  if (outCh === 2 && inCh === 1) return [planes[0], planes[0]];
  if (outCh === 1) {
    const m = planes[0].length;
    const out = new Float32Array(m);
    for (let i = 0; i < m; i++) out[i] = (planes[0][i] + planes[1][i]) / 2;
    return [out];
  }
  if (inCh < 6) return planes.slice(0, 2);
  const m = planes[0].length;
  const l = new Float32Array(m);
  const r = new Float32Array(m);
  const w = 0.7071;
  const norm = 1 / (1 + 2 * w);
  const [L, R, C, , Ls, Rs] = planes;
  for (let i = 0; i < m; i++) {
    l[i] = (L[i] + w * C[i] + w * Ls[i]) * norm;
    r[i] = (R[i] + w * C[i] + w * Rs[i]) * norm;
  }
  return [l, r];
}

function planesOf(a: AudioData, from: number, to: number): Float32Array[] {
  const planes: Float32Array[] = [];
  for (let ch = 0; ch < a.numberOfChannels; ch++) {
    const p = new Float32Array(a.numberOfFrames);
    a.copyTo(p, { planeIndex: ch, format: "f32-planar" });
    planes.push(p.subarray(from, to));
  }
  return planes;
}

const planarData = (planes: Float32Array[]) => {
  const m = planes[0]?.length ?? 0;
  const data = new Float32Array(m * planes.length);
  planes.forEach((p, ch) => data.set(p, ch * m));
  return data;
};

/**
 * Decodes the sound and encodes it again (AAC, else Opus). With several parts (a merge) the sound
 * is one continuous stream from 0: each part is resampled to the first one's rate and mixed to
 * `layout.channels`, starts where its picture starts (silence fills gaps, overlaps are cut), and
 * the stream is filled with silence to `layout.totalUs`.
 */
export async function encodeAudio(parts: AudioPart[], want: "aac" | "opus", speed: number, progress: (n: number) => void, layout?: { channels: number; totalUs: number }): Promise<Track> {
  const merging = !!layout;
  if (merging && speed !== 1) throw new RemuxError("not_supported", "speed");
  type Item = { k: number; a: AudioData } | { k: number; done: true };
  const queue: Item[] = [];
  let ended = false;
  let wake: (() => void) | null = null;
  let failure: unknown = null;
  const poke = () => {
    wake?.();
    wake = null;
  };

  const chunks: Encoded[] = [];
  let description: Uint8Array | undefined;
  let encoder: AudioEncoder | null = null;
  let config: AudioEncoderConfig | null = null;
  let codec: "aac" | "opus" = want;
  /** Where the sound fed to the encoder ends (µs): the encoder pads past it. */
  let inputEnd = 0;
  let stretcher: TimeStretcher | null = null;
  /** Output time of the stretcher's first sample (µs) and samples out so far. */
  let stretchStart = 0;
  let stretched = 0;
  /** Merging: samples fed so far, samples of the next part to drop, and its resampler. */
  let written = 0;
  let skip = 0;
  let resampler: Resampler | null = null;
  let current = -1;

  const open = async (rate: number, outCh: number) => {
    const bitrate = outCh > 1 ? (codec === "aac" ? 160_000 : 128_000) : codec === "aac" ? 96_000 : 64_000;
    const aac: AudioEncoderConfig = { codec: "mp4a.40.2", sampleRate: rate, numberOfChannels: outCh, bitrate };
    if (codec === "aac" && !(await AudioEncoder.isConfigSupported(aac).catch(() => ({ supported: false }))).supported) codec = "opus";
    config = codec === "aac" ? aac : { codec: "opus", sampleRate: rate, numberOfChannels: outCh, bitrate };
    encoder = new AudioEncoder({
      output: (c, m) => {
        if (m?.decoderConfig?.description && !description) description = bytesOf(m.decoderConfig.description);
        const data = new Uint8Array(c.byteLength);
        c.copyTo(data);
        chunks.push({ ts: c.timestamp, dur: c.duration ?? 0, key: true, data });
      },
      error: (e) => (failure ??= e),
    });
    encoder.configure(config);
  };
  const feed = async (input: AudioData) => {
    const rate = input.sampleRate;
    while (!failure && encoder!.encodeQueueSize > QUEUE) await settle(encoder!);
    inputEnd = Math.max(inputEnd, input.timestamp + Math.round((input.numberOfFrames * 1e6) / rate));
    encoder!.encode(input);
    input.close();
  };
  const feedStretched = async (planes: Float32Array[], rate: number) => {
    const m = planes[0]?.length ?? 0;
    if (!m) return;
    await feed(new AudioData({ format: "f32-planar", sampleRate: rate, numberOfFrames: m, numberOfChannels: planes.length, timestamp: stretchStart + Math.round((stretched * 1e6) / rate), data: planarData(planes) }));
    stretched += m;
  };
  /** Merging: appends planes to the continuous stream, after dropping what overlaps. */
  const feedStream = async (planes: Float32Array[]) => {
    let m = planes[0]?.length ?? 0;
    if (skip > 0 && m > 0) {
      const cut = Math.min(skip, m);
      planes = planes.map((p) => p.subarray(cut));
      skip -= cut;
      m -= cut;
    }
    if (!m || failure) return;
    const rate = config!.sampleRate;
    await feed(new AudioData({ format: "f32-planar", sampleRate: rate, numberOfFrames: m, numberOfChannels: planes.length, timestamp: Math.round((written * 1e6) / rate), data: planarData(planes) }));
    written += m;
  };
  const silence = async (n: number) => {
    const block = 48000;
    for (let left = n; left > 0 && !failure; left -= block) {
      const m = Math.min(block, left);
      await feedStream(Array.from({ length: config!.numberOfChannels }, () => new Float32Array(m)));
    }
  };
  const endPart = async () => {
    if (resampler) await feedStream(resampler.finish());
    resampler = null;
  };

  const produce = async () => {
    for (const [k, part] of parts.entries()) {
      const t = part.t;
      if (!t || failure) continue;
      const d = t.decode!;
      // Chromium's Opus decoder drops the pre-skip itself and starts its output at the chunk's time:
      // give it the time its first kept sample is shown, i.e. the Matroska block time.
      const preSkip = d.codec === "opus" && d.description ? C.opusPreSkip(d.description) / 48000 : 0;
      const decoder = new AudioDecoder({
        output: (a) => {
          queue.push({ k, a });
          poke();
        },
        error: (e) => {
          failure ??= e;
          poke();
        },
      });
      decoder.configure({ codec: d.codec, description: d.description, sampleRate: t.rate || 48000, numberOfChannels: t.channels || 2 });
      for await (const [i, data] of frameBytes(part.read, t.frames)) {
        while (!failure && (decoder.decodeQueueSize > QUEUE || queue.length > 32)) await settle(decoder);
        if (failure) break;
        const f = t.frames[i];
        decoder.decode(new EncodedAudioChunk({ type: "key", timestamp: Math.round((f.pts + preSkip) * 1e6), duration: f.dur ? Math.round(f.dur * 1e6) : undefined, data }));
        progress(1);
      }
      if (!failure) await decoder.flush().catch((e) => (failure ??= e));
      if (decoder.state !== "closed") decoder.close();
      queue.push({ k, done: true });
      poke();
    }
    ended = true;
    poke();
  };
  const consume = async () => {
    for (;;) {
      if (!queue.length) {
        if (ended || failure) break;
        await new Promise<void>((r) => (wake = r));
        continue;
      }
      const item = queue.shift()!;
      if ("done" in item) {
        if (merging && !failure && encoder) await endPart();
        continue;
      }
      const a = item.a;
      if (failure) {
        a.close();
        continue;
      }
      const part = parts[item.k];
      const rate = a.sampleRate;
      const n = a.numberOfFrames;
      const from = Math.max(0, Math.ceil(((0 - a.timestamp) * rate) / 1e6));
      const to = Math.min(n, Math.floor(((part.endUs - a.timestamp) * rate) / 1e6));
      if (to <= from) {
        a.close();
        continue;
      }
      const inCh = a.numberOfChannels;
      const outCh = layout ? layout.channels : Math.min(2, inCh);
      if (!encoder) await open(rate, outCh);
      const cfg = config!;
      if (merging) {
        const planes = mixTo(planesOf(a, from, to), outCh);
        const startUs = part.offsetUs + a.timestamp + Math.round((from * 1e6) / rate);
        a.close();
        if (item.k !== current) {
          current = item.k;
          resampler = rate !== cfg.sampleRate ? new Resampler(rate, cfg.sampleRate, outCh) : null;
          const target = Math.round((startUs * cfg.sampleRate) / 1e6);
          const tolerance = Math.round(cfg.sampleRate / 1000);
          skip = 0;
          if (target > written + tolerance) await silence(target - written);
          else if (target < written - tolerance) skip = written - target;
        }
        await feedStream(resampler ? resampler.push(planes) : planes);
        continue;
      }
      let input = a;
      if (from > 0 || to < n || inCh !== outCh) {
        const planes = mixTo(planesOf(a, from, to), outCh);
        input = new AudioData({ format: "f32-planar", sampleRate: rate, numberOfFrames: to - from, numberOfChannels: outCh, timestamp: a.timestamp + Math.round((from * 1e6) / rate), data: planarData(planes) });
        a.close();
      }
      if (speed === 1) {
        await feed(input);
        continue;
      }
      if (!stretcher) {
        stretcher = new TimeStretcher(speed, rate, outCh);
        stretchStart = Math.round(input.timestamp / speed);
      }
      const planes = planesOf(input, 0, input.numberOfFrames);
      input.close();
      await feedStretched(stretcher.push(planes), rate);
    }
    if (stretcher && config && !failure) await feedStretched((stretcher as TimeStretcher).finish(), (config as AudioEncoderConfig).sampleRate);
    if (merging && config && !failure) {
      await endPart();
      const total = Math.round((layout!.totalUs * (config as AudioEncoderConfig).sampleRate) / 1e6);
      if (total > written) await silence(total - written);
    }
    if (encoder && !failure) await (encoder as AudioEncoder).flush().catch((e) => (failure ??= e));
  };
  await Promise.all([produce(), consume()]);
  const e = encoder as AudioEncoder | null;
  if (e && e.state !== "closed") e.close();
  if (failure) throw new RemuxError("damaged", failure instanceof Error ? failure.message : String(failure));
  if (!chunks.length || !config) throw new RemuxError("damaged", "no sound");
  const cfg = config as AudioEncoderConfig;
  const channels = cfg.numberOfChannels;
  const first = parts.find((p) => p.t)!;
  const own = first.t!;
  const end = Math.min(merging ? layout!.totalUs / 1e6 : own.presentEnd !== undefined ? own.presentEnd / speed : Infinity, inputEnd / 1e6);
  const base = { kind: "audio" as const, precision: 0, presentEnd: end, language: own.language, width: 0, height: 0, displayWidth: 0, displayHeight: 0, channels, bits: 0 };
  if (codec === "opus") {
    const head = description && description.length >= 19 ? description : null;
    if (!head) throw new RemuxError("damaged", "no OpusHead");
    const skip = C.opusPreSkip(head);
    const dops = C.dopsFromOpusHead(head);
    return {
      ...base,
      name: "Opus",
      frames: framesFrom(chunks, skip / 48000),
      timescale: 48000,
      rate: 48000,
      mp4: dops ? { entry: C.audioEntry("Opus", channels, 16, 48000, [dops]), format: "Opus" } : null,
      mkv: { codec: "A_OPUS", codecPrivate: head, codecDelay: Math.round((skip / 48000) * 1e9), seekPreRoll: 80_000_000 },
    };
  }
  const rate = cfg.sampleRate;
  const dsi = description ?? C.aacConfig(2, rate, channels);
  const priming = await aacPriming(cfg);
  return {
    ...base,
    name: "AAC",
    frames: framesFrom(chunks, priming / rate),
    timescale: rate,
    rate,
    mp4: { entry: C.audioEntry("mp4a", channels, 16, rate, [C.esdsBox(0x40, dsi)]), format: "mp4a" },
    mkv: { codec: "A_AAC", codecPrivate: dsi },
  };
}

/** Draws over a frame already in the output canvas; `t` is the source time in seconds. */
export type Paint = (ctx: OffscreenCanvasRenderingContext2D, t: number) => void;

async function painter(o: TranscodeOptions, g: Geometry): Promise<Paint | null> {
  const mark = o.watermark ?? null;
  const subs = o.subtitles?.cues.length ? o.subtitles : null;
  if (!mark && !subs) return null;
  let picture: ImageBitmap | null = null;
  if (mark?.kind === "image") {
    try {
      picture = await createImageBitmap(mark.image);
    } catch {
      throw new RemuxError("not_supported", "image");
    }
  }
  return (ctx, t) => {
    if (subs) drawCue(ctx, g.width, g.height, cueText(subs.cues, t), subs.style);
    if (mark) drawMark(ctx, g.width, g.height, mark, picture);
  };
}

/** Reads a file's tracks. */
export async function openSource(file: Blob): Promise<{ read: ReadAt; src: Source; rotation: number; tags: Uint8Array[]; container: "mp4" | "mov" | "webm" | "mkv" }> {
  const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  const container = detectVideoContainer(head);
  const read = blobReader(file);
  if (container === "mp4" || container === "mov") {
    const m = await demuxIso(read, file.size);
    const r = await readIso(read, m);
    return { read, src: r, rotation: r.rotation, tags: m.tags, container };
  }
  if (container === "webm" || container === "mkv") return { read, src: await readMkv(read, await demuxMkv(read, file.size)), rotation: 0, tags: [], container };
  throw new RemuxError("not_supported", container ?? "unknown");
}

export async function transcode(file: Blob, o: TranscodeOptions, progress?: Progress): Promise<TranscodeResult> {
  if (!webCodecsAvailable()) throw new RemuxError("not_supported", "webcodecs");
  const { read, src, rotation, tags } = await openSource(file);

  const left: Left[] = [];
  const tracks = src.items.filter((x): x is Track => !("reason" in x));
  src.items.forEach((x) => "reason" in x && left.push(x));
  const video = tracks.find((t) => t.kind === "video");
  if (!video) throw new RemuxError("no_video");
  tracks.filter((t) => t.kind === "video" && t !== video).forEach((t) => left.push({ kind: "video", codec: nameOf(t), reason: "codec" }));

  // The picture.
  const shownWidth = video.displayWidth || video.width;
  const shownHeight = video.displayHeight || video.height;
  let fit = o.fit;
  if (o.shortSide && !fit) {
    const full = geometry({ shownWidth, shownHeight, rotation, crop: o.crop });
    const scale = Math.min(1, o.shortSide / Math.min(full.crop.width, full.crop.height));
    fit = { width: full.crop.width * scale, height: full.crop.height * scale };
  }
  const g = geometry({ shownWidth, shownHeight, rotation, crop: o.crop, flipH: o.flipH, flipV: o.flipV, fit, exact: o.exact, pad: o.pad });
  const shown = video.frames.map((f) => f.pts).sort((a, b) => a - b);
  const span = shown.length > 1 ? shown[shown.length - 1] - shown[0] : 0;
  const step = median(shown.slice(1).map((v, i) => v - shown[i]).filter((d) => d > 0));
  const fps = Math.min(240, Math.max(1, Math.round((video.frameDuration ? 1 / video.frameDuration : step ? 1 / step : 30) * 1000) / 1000));
  const speed = Math.min(4, Math.max(0.25, o.speed ?? 1));
  // Faster playback keeps the source's frame rate (frames are dropped) unless one is asked for.
  const outFps = o.frameRate ?? (speed > 1 ? fps : null);
  const shownFps = Math.min(240, outFps ?? fps * speed);
  const retimed = speed !== 1 || !!o.frameRate;
  const bytes = video.frames.reduce((n, f) => n + ((f.data as [number, number])[1] - (f.data as [number, number])[0]), 0);
  // Bits per output second at the same bits per frame and per pixel.
  const sourceRate = span > 0 ? ((bytes * 8) / (span + (step || 1 / fps))) * ((g.width * g.height) / Math.max(1, shownWidth * shownHeight)) * (shownFps / fps) : 0;
  const codecHead = video.decode?.codec.split(".")[0] ?? "";
  const holds = o.target === "mp4" ? !!video.mp4 : o.target === "webm" ? !!video.mkv && WEBM_VIDEO.includes(video.mkv.codec) : !!video.mkv;
  const paint = await painter(o, g);
  const asIs = o.quality === "keep" && holds && untouched(g, video.width, video.height) && rotation === 0 && !retimed && !paint;
  let enc: Awaited<ReturnType<typeof pickEncoder>> = null;
  let copyVideo = asIs && !!o.copyVideo?.includes(codecHead);
  if (!copyVideo) {
    enc = await pickEncoder(o.video, g.width, g.height, shownFps, (family) => videoBitrate(family, o.quality, g.width, g.height, shownFps, sourceRate));
    // Without the preferred encoder, a codec the target holds is better copied than encoded again.
    if (asIs && enc?.family !== o.video[0] && o.copyIfNoEncoder?.includes(codecHead)) copyVideo = true;
  }

  // The sound: copy what the target holds, encode the rest again where the browser can.
  const audio: AudioPlan[] = [];
  for (const t of tracks.filter((x) => x.kind === "audio" && !o.mute)) {
    const holdsAudio = speed === 1 && (o.target === "mp4" ? !!t.mp4 : o.target === "webm" ? !!t.mkv && WEBM_AUDIO.includes(t.mkv.codec) : !!t.mkv);
    const wantAac = o.target === "mp4" && !!o.compatibleAudio && t.mp4?.format !== "mp4a";
    if (holdsAudio && !wantAac) {
      audio.push({ track: t, encode: null });
      continue;
    }
    let decodable = false;
    if (t.decode && audioCodecsAvailable()) {
      try {
        decodable = (await AudioDecoder.isConfigSupported({ codec: t.decode.codec, description: t.decode.description, sampleRate: t.rate || 48000, numberOfChannels: t.channels || 2 })).supported ?? false;
      } catch {
        decodable = false;
      }
    }
    const aac = decodable && o.target !== "webm" && (await aacEncodes(t.rate || 48000, t.channels || 2));
    // Opus encoded again as Opus gains nothing: copy it when AAC cannot be made here.
    if (aac) audio.push({ track: t, encode: "aac" });
    else if (holdsAudio) audio.push({ track: t, encode: null });
    else if (decodable) audio.push({ track: t, encode: "opus" });
    else left.push({ kind: "audio", codec: nameOf(t), reason: "codec" });
  }

  let outVideo: Track;
  let videoCodec: string;
  const showCount = video.frames.filter((f) => f.pts > -5e-7 && (video.presentEnd === undefined || f.pts < video.presentEnd - 5e-7)).length;
  const audioFrames = audio.filter((a) => a.encode).reduce((n, a) => n + a.track.frames.length, 0);
  const total = (copyVideo ? 0 : showCount) + audioFrames;
  let done = 0;
  const tick = (n: number) => {
    done += n;
    progress?.(Math.min(done, total), total);
  };
  if (copyVideo) {
    outVideo = video;
    videoCodec = nameOf(video);
  } else {
    const decoderConfig = await videoDecoderConfig(video);
    if (!decoderConfig) throw new RemuxError("codec", nameOf(video));
    if (!enc) throw new RemuxError("not_supported", "encoder");
    outVideo = await encodeVideo([{ read, t: video, decoderConfig, g, paint }], enc, { speed, fps: outFps }, () => tick(1));
    videoCodec = FAMILY_NAME[enc.family];
  }
  const outAudio: Track[] = [];
  const audioInfo: TranscodeResult["audio"] = [];
  for (const a of audio) {
    if (!a.encode) {
      outAudio.push(a.track);
      audioInfo.push({ codec: nameOf(a.track), copied: true });
      continue;
    }
    const t = await encodeAudio([{ read, t: a.track, offsetUs: 0, endUs: a.track.presentEnd !== undefined ? Math.round(a.track.presentEnd * 1e6) : Infinity }], a.encode, speed, tick);
    outAudio.push(t);
    audioInfo.push({ codec: t.name, copied: false });
  }

  const created = o.keepTags ? src.created : 0;
  const all = [outVideo, ...outAudio];
  const blob = o.target === "mp4" ? writeMp4(file, all, { created, keepTags: o.keepTags, tags }) : writeMkv(file, all, { doc: o.target === "webm" ? "webm" : "matroska", created, keepTags: o.keepTags });
  const muted = !!o.mute && tracks.some((t) => t.kind === "audio");
  return { blob, video: { codec: videoCodec, width: copyVideo ? video.width : g.width, height: copyVideo ? video.height : g.height, copied: copyVideo, frameRate: o.frameRate ?? undefined }, audio: audioInfo, left, turned: copyVideo ? 0 : rotation, muted };
}
