/**
 * Moving tracks between Matroska / WebM and MP4 without re-encoding: the coded frames are copied
 * from the source as they are; the codec configuration is translated between Matroska's CodecID /
 * CodecPrivate and MP4 sample entries, and the timing between Matroska's presentation timestamps
 * and MP4's decode times, composition offsets and edit lists.
 */
import type { ReadAt } from "../container";
import { Writer, type Pieces } from "./bytes";
import * as C from "./codecs";
import { presentation, RemuxError, type IsoMovie, type IsoTrack, type Samples, type TrackKind } from "./iso-demux";
import { muxIso, type MuxTrack } from "./iso-mux";
import { isoFtyp, matrixRotation } from "./iso-ops";
import { children, concat, el, floatEl, ID, sizeBytes, strEl, uintEl, uintOf, vint, writeSegment, type MkvBlock, type MkvFile, type MkvTrack, type SegmentCluster } from "./mkv";

export interface Left {
  kind: TrackKind;
  codec: string;
  reason: "codec" | "data";
}
export interface CrossResult {
  blob: Blob;
  left: Left[];
  /** A rotation setting the target cannot carry (MP4 to MKV). */
  rotation?: number;
}

const TE = {
  TrackUID: 0x73c5,
  FlagLacing: 0x9c,
  Language: 0x22b59c,
  CodecPrivate: 0x63a2,
  CodecDelay: 0x56aa,
  SeekPreRoll: 0x56bb,
  ContentEncodings: 0x6d80,
  Video: 0xe0,
  PixelWidth: 0xb0,
  PixelHeight: 0xba,
  DisplayWidth: 0x54b0,
  DisplayHeight: 0x54ba,
  DisplayUnit: 0x54b2,
  Audio: 0xe1,
  SamplingFrequency: 0xb5,
  OutputSamplingFrequency: 0x78b5,
  Channels: 0x9f,
  BitDepth: 0x6264,
};
/** Seconds between 1904-01-01 (MP4) and 2001-01-01 (Matroska DateUTC). */
const EPOCH_GAP = 2082844800 + 978307200;

// ---------- Matroska to MP4 ----------

const CODEC_NAMES: Record<string, string> = {
  V_VP8: "VP8",
  V_VP9: "VP9",
  V_AV1: "AV1",
  V_THEORA: "Theora",
  V_MPEG1: "MPEG-1",
  V_MPEG2: "MPEG-2",
  V_PRORES: "ProRes",
  "V_MPEG4/ISO/AVC": "H.264",
  "V_MPEGH/ISO/HEVC": "HEVC",
  "V_MS/VFW/FOURCC": "Video for Windows",
  A_VORBIS: "Vorbis",
  A_DTS: "DTS",
  A_TRUEHD: "TrueHD",
  A_OPUS: "Opus",
  A_FLAC: "FLAC",
  A_AAC: "AAC",
  A_AC3: "AC-3",
  A_EAC3: "E-AC-3",
  "A_MPEG/L3": "MP3",
  "A_MPEG/L2": "MP2",
  "S_TEXT/UTF8": "SRT",
  "S_TEXT/ASS": "ASS",
  "S_TEXT/SSA": "SSA",
  "S_TEXT/WEBVTT": "WebVTT",
  "S_HDMV/PGS": "PGS",
  S_VOBSUB: "VobSub",
};
/** A readable name for a Matroska CodecID, for messages. */
export function codecName(id: string): string {
  if (CODEC_NAMES[id]) return CODEC_NAMES[id];
  if (id.startsWith("A_PCM/")) return "PCM";
  if (id.startsWith("V_REAL/")) return "RealVideo";
  if (id.startsWith("A_REAL/")) return "RealAudio";
  if (id.startsWith("A_AAC/")) return "AAC";
  return id.replace(/^[VAS]_/, "");
}

interface Fields {
  codecPrivate?: Uint8Array;
  width: number;
  height: number;
  displayWidth: number;
  displayHeight: number;
  rate: number;
  channels: number;
  bits: number;
  language: string;
  encoded: boolean;
  codecDelay: number;
  defaultDuration: number;
}

const floatOf = (b: Uint8Array, from: number, to: number) => {
  const v = new DataView(b.buffer, b.byteOffset + from, to - from);
  return to - from === 4 ? v.getFloat32(0) : to - from === 8 ? v.getFloat64(0) : 0;
};
const text = (b: Uint8Array, from: number, to: number) => new TextDecoder().decode(b.subarray(from, to)).replace(/\0+$/, "");

function fieldsOf(t: MkvTrack): Fields {
  const f: Fields = { width: 0, height: 0, displayWidth: 0, displayHeight: 0, rate: 8000, channels: 1, bits: 0, language: "eng", encoded: false, codecDelay: 0, defaultDuration: 0 };
  const raw = t.raw;
  const head = vint(raw, 0, true);
  const size = head && vint(raw, head[1], false);
  if (!head || !size) return f;
  let outRate = 0;
  let displayUnit = 0;
  for (const c of children(raw, head[1] + size[1], raw.length)) {
    if (c.id === TE.CodecPrivate) f.codecPrivate = raw.slice(c.data, c.end);
    else if (c.id === TE.Language) f.language = text(raw, c.data, c.end);
    else if (c.id === TE.ContentEncodings) f.encoded = true;
    else if (c.id === TE.CodecDelay) f.codecDelay = uintOf(raw, c.data, c.end);
    else if (c.id === ID.DefaultDuration) f.defaultDuration = uintOf(raw, c.data, c.end);
    else if (c.id === TE.Video) {
      for (const v of children(raw, c.data, c.end)) {
        const n = uintOf(raw, v.data, v.end);
        if (v.id === TE.PixelWidth) f.width = n;
        else if (v.id === TE.PixelHeight) f.height = n;
        else if (v.id === TE.DisplayWidth) f.displayWidth = n;
        else if (v.id === TE.DisplayHeight) f.displayHeight = n;
        else if (v.id === TE.DisplayUnit) displayUnit = n;
      }
    } else if (c.id === TE.Audio) {
      for (const a of children(raw, c.data, c.end)) {
        if (a.id === TE.SamplingFrequency) f.rate = Math.round(floatOf(raw, a.data, a.end));
        else if (a.id === TE.OutputSamplingFrequency) outRate = Math.round(floatOf(raw, a.data, a.end));
        else if (a.id === TE.Channels) f.channels = uintOf(raw, a.data, a.end);
        else if (a.id === TE.BitDepth) f.bits = uintOf(raw, a.data, a.end);
      }
    }
  }
  if (outRate) f.rate = outRate;
  // Display sizes in other units (centimetres, aspect ratio) only give the shape.
  if (displayUnit !== 0 && f.displayWidth && f.displayHeight) {
    f.displayWidth = Math.round((f.height * f.displayWidth) / f.displayHeight);
    f.displayHeight = f.height;
  }
  return f;
}

interface Frame {
  offset: number;
  size: number;
  /** Presentation time in TimecodeScale units (laced frames: filled in after reading). */
  time: number;
  key: boolean;
  /** Block duration share in units, when stated. */
  duration?: number;
}

function framesOf(f: MkvFile, track: number): Frame[] {
  const out: Frame[] = [];
  const blocks = f.blocks.filter((b) => b.track === track);
  blocks.forEach((b: MkvBlock, i) => {
    const data = b.data ?? b.start;
    const end = b.dataEnd ?? b.end;
    if (!b.lace) {
      out.push({ offset: data, size: end - data, time: b.time, key: b.key, duration: b.duration });
      return;
    }
    // Laced frames share the block time; spread them over the block's duration.
    const n = b.lace.length;
    const span = b.duration ?? (i + 1 < blocks.length ? blocks[i + 1].time - b.time : 0);
    let at = data;
    b.lace.forEach((size, k) => {
      out.push({ offset: at, size, time: b.time + (span * k) / n, key: true, duration: span ? span / n : undefined });
      at += size;
    });
  });
  return out;
}

const median = (v: number[]) => {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  return s[s.length >> 1];
};

interface Timed {
  timescale: number;
  ticks: number[];
  lastDuration: number;
}

/** Presentation times in a track timescale; video snaps to its frame grid when the stream has one. */
function timeTrack(kind: TrackKind, seconds: number[], fields: Fields, frames: Frame[], unit: number, end: number): Timed {
  const sorted = [...seconds].sort((a, b) => a - b);
  // How long the last frame shows: its BlockDuration, else up to the segment's Duration.
  let lastIdx = 0;
  seconds.forEach((v, k) => v >= seconds[lastIdx] && (lastIdx = k));
  const stated = frames[lastIdx]?.duration;
  const tail = stated !== undefined ? stated * unit : end > 0 && end - sorted[sorted.length - 1] > 0 && end - sorted[sorted.length - 1] <= 1 ? end - sorted[sorted.length - 1] : 0;
  const steps = sorted.slice(1).map((v, i) => v - sorted[i]).filter((d) => d > 0);
  if (kind === "video") {
    const dd = fields.defaultDuration ? fields.defaultDuration / 1e9 : median(steps);
    if (dd > 0 && seconds.every((s) => Math.abs(s - Math.round(s / dd) * dd) <= unit * 1.01)) {
      for (const ts of [90000, 24000, 30000, 60000, 48000, 120000]) {
        const tick = dd * ts;
        if (Math.abs(tick - Math.round(tick)) < 0.02) {
          const frame = Math.round(tick);
          return { timescale: ts, ticks: seconds.map((s) => Math.round(s / dd) * frame), lastDuration: tail > dd / 2 ? Math.round(tail * ts) : frame };
        }
      }
    }
    const ts = 90000;
    const frame = dd || 1 / 30;
    return { timescale: ts, ticks: seconds.map((s) => Math.round(s * ts)), lastDuration: Math.round((tail > frame / 2 ? tail : frame) * ts) };
  }
  const ts = fields.rate > 0 ? fields.rate : 48000;
  let ticks = seconds.map((s) => Math.round(s * ts));
  // Audio frames usually hold a fixed number of samples (1024 for AAC, 960 for Opus): use it
  // when the millisecond timestamps agree with it everywhere, so the durations are exact.
  const m = median(ticks.slice(1).map((v, i) => v - ticks[i]));
  if (m > 0 && ticks.every((v, k) => Math.abs(ticks[0] + k * m - v) <= Math.ceil(ts * unit) + 1)) ticks = ticks.map((_, k) => ticks[0] + k * m);
  return { timescale: ts, ticks, lastDuration: stated !== undefined ? Math.round(stated * unit * ts) : m || Math.round(ts * 0.02) };
}

// H.264 the way Chrome records it in WebM and MKV: start codes (Annex B) instead of NAL lengths,
// and the parameter sets inside the stream instead of in CodecPrivate.
interface AnnexB {
  avcC: Uint8Array;
  format: "avc1" | "avc3";
  /** Sample sizes once every NAL unit carries a 4-byte length instead of a start code. */
  sizes: number[];
  write: (i: number, out: Pieces) => void;
}

const startsAnnexB = (b: Uint8Array) => b.length >= 4 && b[0] === 0 && b[1] === 0 && (b[2] === 1 || (b[2] === 0 && b[3] === 1));

/** chroma_format_idc and bit depths from an H.264 SPS, for the avcC of High profiles. */
function spsFormat(sps: Uint8Array): { chroma: number; luma: number; chromaDepth: number } | null {
  const rbsp: number[] = [];
  for (let i = 0; i < sps.length; i++) {
    if (i >= 2 && sps[i] === 3 && sps[i - 1] === 0 && sps[i - 2] === 0) continue;
    rbsp.push(sps[i]);
  }
  let bit = 32;
  const u1 = () => {
    const v = (rbsp[bit >> 3] >> (7 - (bit & 7))) & 1;
    bit++;
    return v;
  };
  const ue = () => {
    let zeros = 0;
    while (bit < rbsp.length * 8 && !u1()) zeros++;
    let v = 0;
    for (let i = 0; i < zeros; i++) v = (v << 1) | u1();
    return (1 << zeros) - 1 + v;
  };
  ue(); // seq_parameter_set_id
  const chroma = ue();
  if (chroma === 3) u1();
  const luma = ue();
  const chromaDepth = ue();
  return bit <= rbsp.length * 8 && chroma <= 3 && luma <= 6 && chromaDepth <= 6 ? { chroma, luma, chromaDepth } : null;
}

function avcConfig(sps: Uint8Array[], pps: Uint8Array[]): Uint8Array {
  const w = new Writer();
  const s0 = sps[0];
  w.u8(1).u8(s0[1]).u8(s0[2]).u8(s0[3]).u8(0xff).u8(0xe0 | sps.length);
  sps.forEach((x) => w.u16(x.length).bytes(x));
  w.u8(pps.length);
  pps.forEach((x) => w.u16(x.length).bytes(x));
  if ([100, 110, 122, 144].includes(s0[1])) {
    const f = spsFormat(s0);
    if (f) w.u8(0xfc | f.chroma).u8(0xf8 | f.luma).u8(0xf8 | f.chromaDepth).u8(0);
  }
  return w.done();
}

async function scanAnnexB(read: ReadAt, frames: Frame[]): Promise<AnnexB | null> {
  const nalStart: number[] = [];
  const nalEnd: number[] = [];
  const nalType: number[] = [];
  const first = new Int32Array(frames.length + 1);
  const sps = new Map<string, Uint8Array>();
  const pps = new Map<string, Uint8Array>();
  const WINDOW = 8 * 1024 * 1024;
  for (let i = 0; i < frames.length; ) {
    const from = frames[i].offset;
    let j = i;
    let to = from;
    while (j < frames.length && (j === i || frames[j].offset + frames[j].size - from <= WINDOW) && frames[j].offset >= from) {
      to = Math.max(to, frames[j].offset + frames[j].size);
      j++;
    }
    const buf = await read(from, to - from);
    const push = (s: number, e: number) => {
      while (e > s && buf[e - 1] === 0) e--;
      if (e <= s) return;
      const type = buf[s] & 0x1f;
      nalStart.push(from + s);
      nalEnd.push(from + e);
      nalType.push(type);
      if (type === 7 || type === 8) {
        const unit = buf.slice(s, e);
        (type === 7 ? sps : pps).set(unit.join(","), unit);
      }
    };
    for (let k = i; k < j; k++) {
      first[k] = nalStart.length;
      const a = frames[k].offset - from;
      const b = a + frames[k].size;
      if (!startsAnnexB(buf.subarray(a, b))) return null;
      let p = a;
      let start = -1;
      for (;;) {
        const q = buf.indexOf(1, p + 2);
        if (q < 0 || q >= b) break;
        if (buf[q - 1] === 0 && buf[q - 2] === 0) {
          if (start >= 0) push(start, q - 2);
          start = q + 1;
          p = q + 1;
        } else p = q - 1;
      }
      if (start >= 0) push(start, b);
    }
    i = j;
  }
  first[frames.length] = nalStart.length;
  if (!sps.size || !pps.size) return null;
  // Parameter sets that never change go into the sample entry only (avc1); otherwise they stay in
  // the stream too (avc3), so a mid-recording change of size still decodes.
  const fixed = sps.size === 1 && pps.size === 1;
  const keep = (n: number) => !fixed || (nalType[n] !== 7 && nalType[n] !== 8 && nalType[n] !== 9);
  const sizes = frames.map((_, k) => {
    let size = 0;
    for (let n = first[k]; n < first[k + 1]; n++) if (keep(n)) size += 4 + nalEnd[n] - nalStart[n];
    return size;
  });
  const write = (i: number, out: Pieces) => {
    for (let n = first[i]; n < first[i + 1]; n++) {
      if (!keep(n)) continue;
      const len = nalEnd[n] - nalStart[n];
      out.bytes(Uint8Array.of(len >>> 24, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff));
      out.range(nalStart[n], nalEnd[n]);
    }
  };
  return { avcC: avcConfig([...sps.values()].slice(0, 31), [...pps.values()]), format: fixed ? "avc1" : "avc3", sizes, write };
}

/** MP4 sample description for a Matroska track, or null when MP4 cannot carry the codec. */
async function mp4Entry(t: MkvTrack, f: Fields, first: () => Promise<Uint8Array>, avc: "avc1" | "avc3" = "avc1"): Promise<{ entry: Uint8Array; format: string } | null> {
  const cp = f.codecPrivate;
  const id = t.codec;
  if (t.kind === "video") {
    const w = f.width;
    const h = f.height;
    if (!w || !h) return null;
    const pasp = C.paspFor(w, h, f.displayWidth, f.displayHeight);
    const kids = (k: Uint8Array) => (pasp ? [k, pasp] : [k]);
    if (id === "V_MPEG4/ISO/AVC" && cp) return { entry: C.visualEntry(avc, w, h, kids(C.box("avcC", cp))), format: avc };
    if (id === "V_MPEGH/ISO/HEVC" && cp) return { entry: C.visualEntry("hvc1", w, h, kids(C.box("hvcC", cp))), format: "hvc1" };
    if (id === "V_AV1" && cp) return { entry: C.visualEntry("av01", w, h, kids(C.box("av1C", cp))), format: "av01" };
    if (id === "V_VP9") return { entry: C.visualEntry("vp09", w, h, kids(C.vpccFromFrame(await first(), w, h))), format: "vp09" };
    if (id.startsWith("V_MPEG4/ISO/") && cp) return { entry: C.visualEntry("mp4v", w, h, kids(C.esdsBox(0x20, cp))), format: "mp4v" };
    return null;
  }
  if (t.kind !== "audio") return null;
  if (id === "A_AAC" || id.startsWith("A_AAC/")) {
    const profile = id.endsWith("/MAIN") ? 1 : id.endsWith("/SSR") ? 3 : id.endsWith("/LTP") ? 4 : 2;
    const dsi = cp?.length ? cp : C.aacConfig(profile, f.rate, f.channels);
    return { entry: C.audioEntry("mp4a", f.channels, 16, f.rate, [C.esdsBox(0x40, dsi)]), format: "mp4a" };
  }
  if (id === "A_MPEG/L3" || id === "A_MPEG/L2") return { entry: C.audioEntry("mp4a", f.channels, 16, f.rate, [C.esdsBox(0x6b, undefined)]), format: "mp4a" };
  if (id === "A_OPUS" && cp) {
    const dops = C.dopsFromOpusHead(cp);
    return dops ? { entry: C.audioEntry("Opus", cp[9], 16, 48000, [dops]), format: "Opus" } : null;
  }
  if (id === "A_FLAC" && cp) {
    const si = C.flacStreamInfo(cp);
    if (!si) return null;
    const w = C.box("dfLa", concat([0, 0, 0, 0], si.block));
    return { entry: C.audioEntry("fLaC", si.channels, si.bits, si.rate, [w]), format: "fLaC" };
  }
  if (id === "A_AC3" || id === "A_EAC3") {
    const conf = id === "A_AC3" ? C.dac3FromFrame(await first()) : C.dec3FromFrame(await first());
    if (!conf) return null;
    return { entry: C.audioEntry(id === "A_AC3" ? "ac-3" : "ec-3", 2, 16, conf.rate, [conf.box]), format: id === "A_AC3" ? "ac-3" : "ec-3" };
  }
  if (id === "A_ALAC" && cp) return { entry: C.audioEntry("alac", f.channels, f.bits || 16, f.rate, [C.box("alac", concat([0, 0, 0, 0], cp))]), format: "alac" };
  return null;
}

export async function mkvToMp4(file: Blob, read: ReadAt, f: MkvFile, keepTags: boolean): Promise<CrossResult> {
  const unit = f.scale / 1e9;
  const left: Left[] = [];
  const prepared: { t: MkvTrack; fields: Fields; frames: Frame[]; entry: Uint8Array; format: string; annex: AnnexB | null }[] = [];
  for (const t of f.tracks) {
    if (t.kind === "other") {
      left.push({ kind: t.kind, codec: codecName(t.codec), reason: "data" });
      continue;
    }
    const fields = fieldsOf(t);
    const frames = framesOf(f, t.number);
    let annex: AnnexB | null = null;
    if (t.codec === "V_MPEG4/ISO/AVC" && !fields.codecPrivate && frames.length && !fields.encoded) {
      annex = await scanAnnexB(read, frames);
      if (annex) fields.codecPrivate = annex.avcC;
    }
    // Compressed or encrypted tracks (ContentEncodings) do not hold plain frames.
    const entry = fields.encoded || !frames.length ? null : await mp4Entry(t, fields, async () => (await read(frames[0].offset, Math.min(frames[0].size, 4096))).slice(), annex?.format);
    if (!entry) {
      left.push({ kind: t.kind, codec: codecName(t.codec), reason: "codec" });
      continue;
    }
    prepared.push({ t, fields, frames, ...entry, annex });
  }
  if (!prepared.some((p) => p.t.kind === "video")) {
    const v = f.tracks.find((t) => t.kind === "video");
    throw new RemuxError(v ? "codec" : "no_video", v && codecName(v.codec));
  }

  // One time origin for every track: the earliest timestamp in the file.
  const origin = Math.min(...prepared.map((p) => Math.min(...p.frames.map((fr) => fr.time)))) * unit;
  let segmentEnd = 0;
  {
    const head = vint(f.info, 0, true);
    const size = head && vint(f.info, head[1], false);
    if (head && size) for (const c of children(f.info, head[1] + size[1], f.info.length)) if (c.id === ID.Duration) segmentEnd = floatOf(f.info, c.data, c.end) * unit - origin;
  }
  const tracks: MuxTrack[] = prepared.map((p, n) => {
    const delay = p.format === "Opus" ? p.fields.codecDelay / 1e9 : 0;
    const seconds = p.frames.map((fr) => fr.time * unit - origin - delay);
    const timed = timeTrack(p.t.kind, seconds, p.fields, p.frames, unit, p.t.kind === "video" ? segmentEnd : 0);
    const P = timed.ticks;
    // Decode times are the presentation times in order; B-frames get composition offsets.
    const D = [...P].sort((a, b) => a - b);
    let offset = 0;
    for (let k = 0; k < P.length; k++) offset = Math.max(offset, D[k] - P[k]);
    const count = P.length;
    const samples: Samples = {
      count,
      offset: new Float64Array(count),
      size: new Uint32Array(count),
      dts: new Float64Array(count),
      cto: new Int32Array(count),
      duration: new Uint32Array(count),
      key: new Uint8Array(count),
    };
    let total = 0;
    for (let k = 0; k < count; k++) {
      samples.offset[k] = p.frames[k].offset;
      samples.size[k] = p.annex ? p.annex.sizes[k] : p.frames[k].size;
      samples.dts[k] = D[k] - D[0];
      samples.cto[k] = P[k] - D[k] + offset;
      samples.duration[k] = k + 1 < count ? D[k + 1] - D[k] : timed.lastDuration;
      samples.key[k] = p.t.kind === "audio" || p.frames[k].key ? 1 : 0;
      total += samples.duration[k];
    }
    const ts = timed.timescale;
    const start = D[0] / ts;
    const empty = Math.max(0, start);
    const mediaTime = offset + (start < 0 ? -D[0] : 0);
    const video = p.t.kind === "video";
    const dw = p.fields.displayWidth || p.fields.width;
    const dh = p.fields.displayHeight || p.fields.height;
    const track: IsoTrack = {
      id: n + 1,
      handler: video ? "vide" : "soun",
      kind: p.t.kind,
      timescale: ts,
      language: C.packLanguage(p.fields.language),
      stsd: C.stsdBox(p.entry),
      format: p.format,
      tkhd: { flags: 3, layer: 0, alternateGroup: video ? 0 : 1, volume: video ? 0 : 0x100, matrix: C.identityMatrix(), width: video ? dw * 0x10000 : 0, height: video ? dh * 0x10000 : 0 },
      matrixOffset: 0,
      mediaStart: 0,
      emptyStart: 0,
      samples,
    };
    return { track, samples, stsd: track.stsd, empty, mediaTime, duration: (offset + total - mediaTime) / ts, pieces: p.annex?.write };
  });

  let created = 0;
  if (keepTags) {
    const head = vint(f.info, 0, true);
    const size = head && vint(f.info, head[1], false);
    if (head && size) {
      for (const c of children(f.info, head[1] + size[1], f.info.length)) {
        if (c.id !== ID.DateUTC || c.end - c.data !== 8) continue;
        const dv = new DataView(f.info.buffer, f.info.byteOffset + c.data, 8);
        const ns = dv.getInt32(0) * 2 ** 32 + dv.getUint32(4);
        created = Math.max(0, Math.round(ns / 1e9 + EPOCH_GAP));
      }
    }
  }
  const movie: IsoMovie = { brand: "isom", timescale: 1000, created, modified: created, tracks: tracks.map((t) => t.track), tags: [], fragmented: false };
  return { blob: muxIso(file, tracks, { movie, ftyp: isoFtyp(movie.tracks), keepTags, type: "video/mp4" }), left };
}

// ---------- MP4 to Matroska ----------

interface MkvEntry {
  codec: string;
  codecPrivate?: Uint8Array;
  /** Nanoseconds the decoder drops at the start (Opus pre-skip). */
  codecDelay?: number;
  seekPreRoll?: number;
  width?: number;
  height?: number;
  displayWidth?: number;
  displayHeight?: number;
  rate?: number;
  channels?: number;
  bits?: number;
}

async function mkvEntry(t: IsoTrack, first: () => Promise<Uint8Array>): Promise<MkvEntry | null> {
  const e = C.readEntry(t.stsd, t.kind);
  const k = e.children;
  if (t.kind === "video") {
    const base: MkvEntry = { codec: "", width: e.width, height: e.height };
    const pasp = k.get("pasp");
    if (pasp && pasp.length >= 8) {
      const hs = (pasp[0] << 24) | (pasp[1] << 16) | (pasp[2] << 8) | pasp[3];
      const vs = (pasp[4] << 24) | (pasp[5] << 16) | (pasp[6] << 8) | pasp[7];
      if (hs > 0 && vs > 0 && hs !== vs) {
        base.displayWidth = Math.round((e.width * hs) / vs);
        base.displayHeight = e.height;
      }
    }
    if ((e.format === "avc1" || e.format === "avc3") && k.has("avcC")) return { ...base, codec: "V_MPEG4/ISO/AVC", codecPrivate: k.get("avcC") };
    if ((e.format === "hvc1" || e.format === "hev1") && k.has("hvcC")) return { ...base, codec: "V_MPEGH/ISO/HEVC", codecPrivate: k.get("hvcC") };
    if (e.format === "av01" && k.has("av1C")) return { ...base, codec: "V_AV1", codecPrivate: k.get("av1C") };
    if (e.format === "vp09") return { ...base, codec: "V_VP9" };
    if (e.format === "vp08") return { ...base, codec: "V_VP8" };
    if (e.format === "mp4v" && k.has("esds")) {
      const { oti, dsi } = C.readEsds(k.get("esds")!);
      if (oti === 0x20 && dsi) return { ...base, codec: "V_MPEG4/ISO/ASP", codecPrivate: dsi };
    }
    return null;
  }
  if (t.kind !== "audio") return null;
  const base: MkvEntry = { codec: "", rate: e.rate || t.timescale, channels: e.channels || 2 };
  if (e.format === "mp4a" && k.has("esds")) {
    const { oti, dsi } = C.readEsds(k.get("esds")!);
    if ((oti === 0x40 || oti === 0x66 || oti === 0x67 || oti === 0x68) && dsi) return { ...base, codec: "A_AAC", codecPrivate: dsi };
    if (oti === 0x6b || oti === 0x69) {
      const f = await first();
      const layer = f.length > 1 && f[0] === 0xff ? (f[1] >> 1) & 3 : 1;
      return { ...base, codec: layer === 2 ? "A_MPEG/L2" : layer === 3 ? "A_MPEG/L1" : "A_MPEG/L3" };
    }
    return null;
  }
  if (e.format === "Opus" && k.has("dOps")) {
    const head = C.opusHeadFromDops(k.get("dOps")!);
    return { ...base, codec: "A_OPUS", codecPrivate: head, rate: 48000, channels: head[9], codecDelay: Math.round((C.opusPreSkip(head) / 48000) * 1e9), seekPreRoll: 80_000_000 };
  }
  if (e.format === "fLaC" && k.has("dfLa")) return { ...base, codec: "A_FLAC", codecPrivate: concat([0x66, 0x4c, 0x61, 0x43], k.get("dfLa")!.subarray(4)), bits: e.bits };
  if (e.format === "ac-3") return { ...base, codec: "A_AC3" };
  if (e.format === "ec-3") return { ...base, codec: "A_EAC3" };
  if (e.format === "alac" && k.has("alac")) return { ...base, codec: "A_ALAC", codecPrivate: k.get("alac")!.subarray(4), bits: e.bits };
  return null;
}

function trackEntry(n: number, t: IsoTrack, m: MkvEntry, defaultDuration: number): Uint8Array {
  const parts: Uint8Array[] = [uintEl(ID.TrackNumber, n), uintEl(TE.TrackUID, n), uintEl(ID.TrackType, t.kind === "video" ? 1 : 2), uintEl(TE.FlagLacing, 0), strEl(TE.Language, C.unpackLanguage(t.language)), strEl(ID.CodecID, m.codec)];
  if (m.codecPrivate) parts.push(el(TE.CodecPrivate, m.codecPrivate));
  if (defaultDuration) parts.push(uintEl(ID.DefaultDuration, defaultDuration));
  if (m.codecDelay) parts.push(uintEl(TE.CodecDelay, m.codecDelay));
  if (m.seekPreRoll) parts.push(uintEl(TE.SeekPreRoll, m.seekPreRoll));
  if (t.kind === "video") {
    const v = [uintEl(TE.PixelWidth, m.width!), uintEl(TE.PixelHeight, m.height!)];
    if (m.displayWidth) v.push(uintEl(TE.DisplayWidth, m.displayWidth), uintEl(TE.DisplayHeight, m.displayHeight!));
    parts.push(el(TE.Video, concat(...v)));
  } else {
    const a = [floatEl(TE.SamplingFrequency, m.rate!), uintEl(TE.Channels, m.channels!)];
    if (m.bits) a.push(uintEl(TE.BitDepth, m.bits));
    parts.push(el(TE.Audio, concat(...a)));
  }
  return el(ID.TrackEntry, concat(...parts));
}

const EBML_HEAD = el(ID.EBML, concat(uintEl(0x4286, 1), uintEl(0x42f7, 1), uintEl(0x42f2, 4), uintEl(0x42f3, 8), strEl(0x4282, "matroska"), uintEl(0x4287, 4), uintEl(0x4285, 2)));
const CLUSTER_SPAN = 2; // seconds: clusters start at a keyframe once this long
const CLUSTER_BYTES = 8 * 1024 * 1024;

export async function mp4ToMkv(file: Blob, read: ReadAt, m: IsoMovie, keepTags: boolean): Promise<CrossResult> {
  const left: Left[] = [];
  const kept: { t: IsoTrack; entry: MkvEntry; n: number }[] = [];
  for (const t of m.tracks) {
    if (t.kind === "other") {
      left.push({ kind: t.kind, codec: t.format, reason: "data" });
      continue;
    }
    const s = t.samples;
    const entry = s.count ? await mkvEntry(t, async () => (await read(s.offset[0], Math.min(s.size[0], 64))).slice()) : null;
    if (!entry) {
      left.push({ kind: t.kind, codec: t.format, reason: "codec" });
      continue;
    }
    kept.push({ t, entry, n: kept.length + 1 });
  }
  const video = kept.find((k) => k.t.kind === "video");
  if (!video) {
    const v = m.tracks.find((t) => t.kind === "video");
    throw new RemuxError(v ? "codec" : "no_video", v?.format);
  }

  // Presentation times (Opus: plus the pre-skip, which Matroska takes out with CodecDelay).
  const pts = kept.map(({ t, entry }) => {
    const out = new Float64Array(t.samples.count);
    const delay = (entry.codecDelay ?? 0) / 1e9;
    for (let i = 0; i < t.samples.count; i++) out[i] = presentation(t, i) + delay;
    return out;
  });
  // Matroska has no edit lists: start at the last video keyframe at or before the edit start,
  // drop sound that ends before it and what an edit hides at the end (encoder padding).
  const vt = video.t;
  const vp = pts[kept.indexOf(video)];
  let firstKey = 0;
  for (let i = 0; i < vt.samples.count; i++) if (vt.samples.key[i] && vp[i] <= 1e-9) firstKey = i;
  const cut = Math.min(0, vp[firstKey]);
  const keep = kept.map(({ t }, k) => {
    const s = t.samples;
    const on = new Uint8Array(s.count);
    const end = t.presentEnd;
    for (let i = 0; i < s.count; i++) {
      const p = pts[k][i];
      if (end !== undefined && p >= end - 1e-9) continue;
      if (t === vt) on[i] = i >= firstKey && p >= cut - 1e-9 ? 1 : 0;
      else on[i] = p + s.duration[i] / t.timescale > cut + 1e-9 ? 1 : 0;
    }
    return on;
  });
  let base = 0;
  kept.forEach((_, k) => keep[k].forEach((on, i) => on && (base = Math.min(base, pts[k][i]))));
  const ms = (s: number) => Math.round((s - base) * 1000);

  // Blocks in decode order per track, merged across tracks by decode time.
  type Out = { k: number; i: number; time: number; dts: number; key: boolean };
  const queues = kept.map(({ t }, k) => {
    const list: Out[] = [];
    const s = t.samples;
    for (let i = 0; i < s.count; i++) {
      if (!keep[k][i]) continue;
      const dts = (s.dts[i] - t.mediaStart) / t.timescale + t.emptyStart;
      list.push({ k, i, time: ms(pts[k][i]), dts, key: t.kind !== "video" || !!s.key[i] });
    }
    return list;
  });
  const order: Out[] = [];
  const at = queues.map(() => 0);
  for (;;) {
    let pick = -1;
    for (let k = 0; k < queues.length; k++) if (at[k] < queues[k].length && (pick < 0 || queues[k][at[k]].dts < queues[pick][at[pick]].dts)) pick = k;
    if (pick < 0) break;
    order.push(queues[pick][at[pick]++]);
  }

  // Clusters: a new one at a video keyframe once the current one is long enough.
  const groups: Out[][] = [];
  let cur: Out[] = [];
  let curBytes = 0;
  let curStart = 0;
  let lo = 0;
  let hi = 0;
  const vIndex = kept.indexOf(video);
  for (const b of order) {
    const size = kept[b.k].t.samples.size[b.i];
    const isVideoKey = b.k === vIndex && b.key;
    const tooFar = cur.length && (Math.max(hi, b.time) - Math.min(lo, b.time) > 30000);
    if (!cur.length || tooFar || curBytes + size > CLUSTER_BYTES || (isVideoKey && b.dts - curStart >= CLUSTER_SPAN)) {
      if (cur.length) groups.push(cur);
      cur = [];
      curBytes = 0;
      curStart = b.dts;
      lo = hi = b.time;
    }
    cur.push(b);
    curBytes += size;
    lo = Math.min(lo, b.time);
    hi = Math.max(hi, b.time);
  }
  if (cur.length) groups.push(cur);

  // Each track's last frame (by time) says how long it lasts, since nothing follows it.
  const lastOf = kept.map(() => -1);
  for (const b of order) if (lastOf[b.k] < 0 || b.time >= order[lastOf[b.k]].time) lastOf[b.k] = order.indexOf(b);
  const lastSet = new Set(lastOf.filter((i) => i >= 0).map((i) => order[i]));
  const prevVideo = new Map<Out, number>();
  {
    let prev: number | null = null;
    for (const b of order) {
      if (b.k !== vIndex) continue;
      if (prev !== null) prevVideo.set(b, prev);
      prev = b.time;
    }
  }
  let duration = 0;
  const clusters: SegmentCluster[] = groups.map((g) => {
    const time = Math.min(...g.map((b) => b.time));
    const body: (Blob | Uint8Array)[] = [];
    let size = 0;
    for (const b of g) {
      const t = kept[b.k].t;
      const offset = t.samples.offset[b.i];
      const n = t.samples.size[b.i];
      const rel = b.time - time;
      const dur = (t.samples.duration[b.i] / t.timescale) * 1000;
      let head: Uint8Array;
      if (lastSet.has(b)) {
        const blockHead = [0x80 | kept[b.k].n, (rel >> 8) & 0xff, rel & 0xff, 0];
        const extra = [uintEl(ID.BlockDuration, Math.max(1, Math.round(dur)))];
        if (!b.key) {
          const ref = Math.max(-32768, Math.min(-1, (prevVideo.get(b) ?? b.time - 1) - b.time));
          extra.push(el(ID.ReferenceBlock, Uint8Array.of((ref >> 8) & 0xff, ref & 0xff)));
        }
        const after = concat(...extra);
        const blockSize = 4 + n;
        const blockHeader = concat([0xa1], sizeBytes(blockSize), blockHead);
        head = concat([0xa0], sizeBytes(blockHeader.length + n + after.length), blockHeader);
        body.push(head, file.slice(offset, offset + n), after);
        size += head.length + n + after.length;
      } else {
        head = concat([0xa3], sizeBytes(4 + n), [0x80 | kept[b.k].n, (rel >> 8) & 0xff, rel & 0xff, b.key ? 0x80 : 0]);
        body.push(head, file.slice(offset, offset + n));
        size += head.length + n;
      }
      duration = Math.max(duration, b.time + dur);
    }
    const cueAt = g[0].k === vIndex && g[0].key ? g[0] : null;
    return { time, body, size, cue: cueAt ? { time: cueAt.time, track: video.n } : null };
  });

  const tracks = el(
    ID.Tracks,
    concat(
      ...kept.map(({ t, entry, n }) => {
        const d = t.samples.duration;
        const constant = t.samples.count > 1 && d.every((x) => x === d[0]) ? Math.round((d[0] / t.timescale) * 1e9) : 0;
        return trackEntry(n, t, entry, constant);
      }),
    ),
  );
  const info: Uint8Array[] = [uintEl(ID.TimecodeScale, 1_000_000), floatEl(ID.Duration, duration)];
  if (keepTags && m.created > EPOCH_GAP) {
    let v = (m.created - EPOCH_GAP) * 1e9;
    const b = new Uint8Array(8);
    for (let i = 7; i >= 0; i--) {
      b[i] = v % 256;
      v = Math.floor(v / 256);
    }
    info.push(el(ID.DateUTC, b));
  }
  info.push(strEl(ID.MuxingApp, "Tulyra"), strEl(ID.WritingApp, "Tulyra"));
  const rotation = matrixRotation(vt.tkhd.matrix);
  const blob = writeSegment({ ebml: EBML_HEAD, info: el(ID.Info, concat(...info)), tracks, extra: [], clusters, type: "video/x-matroska" });
  return { blob, left, rotation: rotation || undefined };
}
