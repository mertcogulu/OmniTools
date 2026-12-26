/**
 * AVI streams as tracks of the shared model (tools/video/remux/tracks.ts): what MP4 can hold is
 * described for copying (H.264, MPEG-4 Part 2, MP3, MP2, AAC, AC-3), what the browser can only
 * decode is described for encoding (Motion JPEG, PCM, ADPCM), and the rest is listed as left out.
 * Times come from the stream rates; frames AVI keeps in decode order get their display times.
 */
import type { ReadAt } from "../container";
import { aacCodec, avcCodec } from "../remux/codec-string";
import * as C from "../remux/codecs";
import { scanAnnexB, type Left, type Source } from "../remux/cross";
import type { Frame, Part, Track } from "../remux/tracks";
import { adtsConfig, splitFrames, type Framed } from "./audio-frames";
import { fourcc, s32le, u16le, u32le, type AviChunk, type AviFile, type AviStream } from "./avi-read";
import { assignTimes, h264DisplayOrder, mpeg4Config, mpeg4DisplayOrder, parseSlice, parseSps, readVop, timeIncrementBits, vopStarts, type Slice, type Sps } from "./order";

const H264 = new Set(["H264", "X264", "AVC1", "DAVC", "VSSH", "AVC "]);
const MPEG4 = new Set(["XVID", "XVIX", "DIVX", "DX50", "FMP4", "MP4V", "MP4S", "M4S2", "3IV2", "UMP4", "SEDG", "RMP4", "BLZ0", "DM4V", "WV1F", "DXGM"]);
const MJPEG = new Set(["MJPG", "AVRN", "AVDJ", "DMB1", "JPEG", "JPGL", "IJPG"]);
const VIDEO_NAMES: Record<string, string> = { HEVC: "HEVC", H265: "HEVC", MP42: "Microsoft MPEG-4 v2", MP43: "Microsoft MPEG-4 v3", DIV3: "Microsoft MPEG-4 v3", DIV4: "Microsoft MPEG-4 v3", WMV1: "Windows Media Video 7", WMV2: "Windows Media Video 8", WMV3: "Windows Media Video 9", DVSD: "DV", CVID: "Cinepak", IV50: "Indeo 5", IV41: "Indeo 4", IV32: "Indeo 3", MSVC: "Microsoft Video 1", VP80: "VP8", HFYU: "HuffYUV", FFV1: "FFV1" };
const AUDIO_NAMES: Record<number, string> = { 0x2001: "DTS", 0x161: "Windows Media Audio", 0x162: "Windows Media Audio Pro", 0x163: "Windows Media Audio Lossless", 0x6: "A-law", 0x7: "µ-law", 0x31: "GSM 6.10", 0x674f: "Vorbis" };
const ASC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

/** Chunk bytes, read in windows of the file. */
async function* chunkBytes(read: ReadAt, chunks: AviChunk[]): AsyncGenerator<[number, Uint8Array]> {
  const WINDOW = 4 * 1024 * 1024;
  for (let i = 0; i < chunks.length; ) {
    const from = chunks[i]!.offset;
    let to = from + chunks[i]!.size;
    let j = i + 1;
    while (j < chunks.length && chunks[j]!.offset >= from && chunks[j]!.offset + chunks[j]!.size - from <= WINDOW) {
      to = Math.max(to, chunks[j]!.offset + chunks[j]!.size);
      j++;
    }
    const buf = await read(from, to - from);
    for (let k = i; k < j; k++) yield [k, buf.subarray(chunks[k]!.offset - from, chunks[k]!.offset - from + chunks[k]!.size)];
    i = j;
  }
}

const base = (kind: "video" | "audio", name: string): Omit<Track, "frames" | "mp4" | "mkv"> => ({ kind, name, precision: 0, language: "und", width: 0, height: 0, displayWidth: 0, displayHeight: 0, rate: 0, channels: 0, bits: 0 });

/** dts = the presentation times in order, as MP4 decodes them. */
function withDts(frames: Omit<Frame, "dts">[]): Frame[] {
  const sorted = frames.map((f) => f.pts).sort((a, b) => a - b);
  return frames.map((f, k) => ({ ...f, dts: sorted[k]! }));
}

/** The first VCL NAL unit of an H.264 frame (start codes, or 4-byte lengths when `lengths`). */
function firstSlice(b: Uint8Array, lengths: number): Uint8Array | null {
  if (lengths) {
    for (let p = 0; p + lengths < b.length; ) {
      let n = 0;
      for (let k = 0; k < lengths; k++) n = n * 256 + b[p + k]!;
      const nal = b.subarray(p + lengths, p + lengths + n);
      const t = nal[0]! & 0x1f;
      if (t === 1 || t === 5) return nal;
      p += lengths + n;
    }
    return null;
  }
  for (let i = 0; i + 3 < b.length; i++) {
    if (b[i] === 0 && b[i + 1] === 0 && b[i + 2] === 1) {
      const t = b[i + 3]! & 0x1f;
      if (t === 1 || t === 5) return b.subarray(i + 3, i + 3 + 64);
      i += 2;
    }
  }
  return null;
}

/** The SPS in an avcC record. */
function spsOfAvcC(avcC: Uint8Array): Sps | null {
  if (avcC.length < 8 || !(avcC[5]! & 31)) return null;
  const len = (avcC[6]! << 8) | avcC[7]!;
  return parseSps(avcC.subarray(8, 8 + len));
}

async function h264Track(read: ReadAt, s: AviStream, frames: { chunk: AviChunk; time: number }[], w: number, h: number, extra: Uint8Array): Promise<Track | Left> {
  const chunks = frames.map((f) => f.chunk);
  const avcC = extra.length > 6 && extra[0] === 1 ? extra : null;
  const annex = await scanAnnexB(read, chunks);
  if (!annex && !avcC) return { kind: "video", codec: "H.264", reason: "data" };
  const config = annex ? annex.avcC : avcC!;
  const lengths = annex ? 0 : (config[4]! & 3) + 1;
  const sps = spsOfAvcC(config);
  const slices: (Slice | null)[] = [];
  for await (const [, data] of chunkBytes(read, chunks)) {
    const nal = firstSlice(data, lengths);
    slices.push(nal && sps ? parseSlice(nal, sps) : null);
  }
  const order = h264DisplayOrder(slices, sps);
  const pts = assignTimes(order, frames.map((f) => f.time));
  const idr = slices.some((x) => x?.idr);
  const out = withDts(
    frames.map((f, i) => ({ pts: pts[i]!, key: idr ? !!slices[i]?.idr : f.chunk.key, size: annex ? annex.sizes[i]! : f.chunk.size, data: [f.chunk.offset, f.chunk.offset + f.chunk.size] as [number, number] })),
  );
  const format = annex ? annex.format : "avc1";
  return {
    ...base("video", "H.264"),
    frames: out,
    timescale: s.rate,
    frameDuration: s.scale / s.rate,
    width: w,
    height: h,
    displayWidth: w,
    displayHeight: h,
    mp4: { entry: C.visualEntry(format, w, h, [C.box("avcC", config)]), format },
    mkv: null,
    ...(annex ? { pieces: annex.write } : {}),
    decode: { codec: avcCodec(config), ...(annex ? {} : { description: config }) },
  };
}

async function mpeg4Track(read: ReadAt, s: AviStream, frames: { chunk: AviChunk; time: number }[], w: number, h: number, extra: Uint8Array): Promise<Track | Left> {
  let config = mpeg4Config(extra);
  type Out = { pts: number; key: boolean; size: number; data: Part | Part[]; type: number };
  const out: Out[] = [];
  const times: number[] = [];
  let incBits = config ? timeIncrementBits(config) : 0;
  /** The B-VOP of a packed chunk, waiting for the placeholder chunk that follows to lend its time. */
  let waiting: Out | null = null;
  for await (const [k, data] of chunkBytes(read, frames.map((f) => f.chunk))) {
    const { chunk, time } = frames[k]!;
    if (!config) {
      config = mpeg4Config(data);
      if (config) incBits = timeIncrementBits(config);
    }
    const starts = vopStarts(data);
    if (!starts.length) continue;
    const vops = starts.map((at) => readVop(data, at, incBits));
    if (waiting) {
      // A lone uncoded VOP after a packed chunk only holds the place of the B-VOP.
      const placeholder = starts.length === 1 && (!vops[0]!.coded || data.length - starts[0]! <= 8);
      out.push(waiting);
      times.push(time);
      waiting = null;
      if (placeholder) continue;
    }
    const cut = starts.length > 1 ? starts[1]! : data.length;
    out.push({ pts: 0, key: vops[0]!.type === 0, size: cut, data: [chunk.offset, chunk.offset + cut], type: vops[0]!.type });
    times.push(time);
    if (starts.length > 1) waiting = { pts: 0, key: vops[1]!.type === 0, size: data.length - cut, data: [chunk.offset + cut, chunk.offset + data.length], type: vops[1]!.type };
  }
  if (waiting) {
    out.push(waiting);
    times.push((times[times.length - 1] ?? 0) + s.scale / s.rate);
  }
  if (!config || !out.length) return { kind: "video", codec: "MPEG-4 Part 2", reason: "data" };
  const pts = assignTimes(mpeg4DisplayOrder(out.map((f) => f.type)), times);
  return {
    ...base("video", "MPEG-4 Part 2"),
    frames: withDts(out.map((f, i) => ({ pts: pts[i]!, key: f.key, size: f.size, data: f.data }))),
    timescale: s.rate,
    frameDuration: s.scale / s.rate,
    width: w,
    height: h,
    displayWidth: w,
    displayHeight: h,
    mp4: { entry: C.visualEntry("mp4v", w, h, [C.esdsBox(0x20, config)]), format: "mp4v" },
    mkv: null,
  };
}

async function videoTrack(read: ReadAt, s: AviStream): Promise<Track | Left> {
  const f = s.format;
  if (f.length < 40) return { kind: "video", codec: s.handler || "?", reason: "data" };
  const w = Math.abs(s32le(f, 4));
  const h = Math.abs(s32le(f, 8));
  const compression = fourcc(f, 16).replace(/\0/g, " ").trim().toUpperCase();
  const handler = s.handler.toUpperCase();
  const id = H264.has(compression) || MPEG4.has(compression) || MJPEG.has(compression) ? compression : H264.has(handler) || MPEG4.has(handler) || MJPEG.has(handler) ? handler : compression;
  const extra = f.subarray(Math.min(f.length, u32le(f, 0) || 40));
  const fd = s.scale / s.rate;
  // Each chunk is one frame time; empty chunks are dropped frames that only take their time.
  const frames = s.chunks.map((chunk, i) => ({ chunk, time: (s.start + i) * fd })).filter((x) => x.chunk.size > 0);
  if (!frames.length) return { kind: "video", codec: id, reason: "data" };
  if (H264.has(id)) return h264Track(read, s, frames, w, h, extra);
  if (MPEG4.has(id)) return mpeg4Track(read, s, frames, w, h, extra);
  if (MJPEG.has(id))
    return {
      ...base("video", "Motion JPEG"),
      frames: withDts(frames.map((x) => ({ pts: x.time, key: true, size: x.chunk.size, data: [x.chunk.offset, x.chunk.offset + x.chunk.size] as [number, number] }))),
      timescale: s.rate,
      frameDuration: fd,
      width: w,
      height: h,
      displayWidth: w,
      displayHeight: h,
      mp4: null,
      mkv: null,
      decode: { codec: "x-mjpeg" },
    };
  return { kind: "video", codec: VIDEO_NAMES[id] ?? (id || "?"), reason: "codec" };
}

/** Sound frames that the codec's own framing gave, timed by their sample counts. */
function framedTrack(s: AviStream, name: string, framed: Framed, rate: number, mp4: Track["mp4"], decode: Track["decode"]): Track {
  let samples = 0;
  const start = (s.start * s.scale) / s.rate;
  const frames = framed.frames.map((f) => {
    const pts = start + samples / rate;
    samples += f.samples;
    return { pts, dts: pts, dur: f.samples / rate, key: true, size: f.size, data: (f.parts.length === 1 ? f.parts[0]! : f.parts) as Part | Part[] };
  });
  return { ...base("audio", name), frames, precision: 1 / rate, rate, channels: framed.channels, bits: 16, mp4, mkv: null, decode };
}

async function audioTrack(read: ReadAt, s: AviStream): Promise<Track | Left> {
  const f = s.format;
  if (f.length < 16) return { kind: "audio", codec: "?", reason: "data" };
  let tag = u16le(f, 0);
  const channels = u16le(f, 2) || 1;
  const rate = u32le(f, 4);
  const blockAlign = u16le(f, 12) || 1;
  const bits = u16le(f, 14);
  const extra = f.length >= 18 ? f.subarray(18, 18 + u16le(f, 16)) : new Uint8Array(0);
  if (tag === 0xfffe && extra.length >= 22) tag = u16le(extra, 6);
  const chunks = s.chunks.filter((c) => c.size > 0);
  if (!chunks.length || !rate) return { kind: "audio", codec: AUDIO_NAMES[tag] ?? `0x${tag.toString(16)}`, reason: "data" };
  const start = (s.start * s.scale) / s.rate;

  // PCM and ADPCM: the browser cannot take them as they are; they are decoded here and encoded.
  const pcm = tag === 1 ? ({ 8: "x-pcm-u8", 16: "x-pcm-s16", 24: "x-pcm-s24", 32: "x-pcm-s32" } as Record<number, string>)[bits] : tag === 3 ? ({ 32: "x-pcm-f32", 64: "x-pcm-f64" } as Record<number, string>)[bits] : undefined;
  if (pcm || tag === 0x11 || tag === 0x02) {
    const perBlock = tag === 0x11 ? ((blockAlign - 4 * channels) * 2) / channels + 1 : tag === 0x02 ? ((blockAlign - 7 * channels) * 2) / channels + 2 : 1;
    let samples = 0;
    const frames: Frame[] = chunks.map((c) => {
      const n = Math.floor(c.size / blockAlign) * perBlock;
      const pts = start + samples / rate;
      samples += n;
      return { pts, dts: pts, dur: n / rate, key: true, size: c.size, data: [c.offset, c.offset + c.size] };
    });
    const name = pcm ? "PCM" : tag === 0x11 ? "IMA ADPCM" : "Microsoft ADPCM";
    return { ...base("audio", name), frames, precision: 1 / rate, rate, channels, bits: bits || 16, mp4: null, mkv: null, decode: { codec: pcm ?? (tag === 0x11 ? "x-ima-adpcm" : "x-ms-adpcm"), description: f } };
  }
  if (tag === 0x55 || tag === 0x50) {
    const framed = await splitFrames(read, chunks, "mpeg");
    if (!framed.frames.length) return { kind: "audio", codec: "MP3", reason: "data" };
    const name = framed.layer === 3 ? "MP3" : "MPEG audio";
    return framedTrack(s, name, framed, framed.rate, { entry: C.audioEntry("mp4a", framed.channels, 16, framed.rate, [C.esdsBox(0x6b, undefined)]), format: "mp4a" }, framed.layer === 3 ? { codec: "mp3" } : undefined);
  }
  if (tag === 0x2000) {
    const framed = await splitFrames(read, chunks, "ac3");
    const conf = framed.first ? C.dac3FromFrame(framed.first) : null;
    if (!conf) return { kind: "audio", codec: "AC-3", reason: "data" };
    return framedTrack(s, "AC-3", framed, framed.rate, { entry: C.audioEntry("ac-3", 2, 16, conf.rate, [conf.box]), format: "ac-3" }, { codec: "ac-3" });
  }
  if (tag === 0xff || tag === 0x1600 || tag === 0x1601 || tag === 0x706d || tag === 0x4143) {
    const head = await read(chunks[0]!.offset, 2);
    if (head[0] === 0xff && (head[1]! & 0xf6) === 0xf0) {
      const framed = await splitFrames(read, chunks, "adts");
      if (!framed.first) return { kind: "audio", codec: "AAC", reason: "data" };
      const asc = adtsConfig(framed.first);
      return framedTrack(s, "AAC", framed, framed.rate, { entry: C.audioEntry("mp4a", framed.channels, 16, framed.rate, [C.esdsBox(0x40, asc)]), format: "mp4a" }, { codec: aacCodec(asc), description: asc });
    }
    if (extra.length < 2) return { kind: "audio", codec: "AAC", reason: "data" };
    const asc = extra.slice();
    const core = ASC_RATES[((asc[0]! & 7) << 1) | (asc[1]! >> 7)] ?? rate;
    const framed: Framed = { frames: chunks.map((c) => ({ parts: [[c.offset, c.offset + c.size]], size: c.size, samples: 1024 })), rate: core, channels, first: null, layer: 0 };
    return framedTrack(s, "AAC", framed, core, { entry: C.audioEntry("mp4a", channels, 16, core, [C.esdsBox(0x40, asc)]), format: "mp4a" }, { codec: aacCodec(asc), description: asc });
  }
  return { kind: "audio", codec: AUDIO_NAMES[tag] ?? `0x${tag.toString(16).padStart(4, "0")}`, reason: "codec" };
}

/** Every stream of the file as a track, or as what is left out and why. */
export async function aviSource(read: ReadAt, file: AviFile): Promise<Source> {
  const items: (Track | Left)[] = [];
  for (const s of file.streams) {
    if (s.type === "vids") items.push(await videoTrack(read, s));
    else if (s.type === "auds") items.push(await audioTrack(read, s));
    else items.push({ kind: s.type === "txts" ? "subtitle" : "other", codec: s.handler || s.type, reason: s.type === "txts" ? "codec" : "data" });
  }
  return { items, created: 0 };
}
