/**
 * Moving tracks between Matroska / WebM and MP4 without re-encoding: the coded frames are copied
 * from the source as they are; the codec configuration is translated between Matroska's CodecID /
 * CodecPrivate and MP4 sample entries, and the timing between Matroska's presentation timestamps
 * and MP4's decode times, composition offsets and edit lists.
 */
import type { ReadAt } from "../container";
import { u32, Writer, type Pieces } from "./bytes";
import { aacCodec, av1Codec, avcCodec, hevcCodec, vp9Codec } from "./codec-string";
import * as C from "./codecs";
import { presentation, RemuxError, type IsoMovie, type IsoTrack, type TrackKind } from "./iso-demux";
import { matrixRotation } from "./iso-ops";
import { children, concat, ID, uintOf, vint, type MkvBlock, type MkvFile, type MkvTrack } from "./mkv";
import { EPOCH_GAP, writeMkv, writeMp4, type Frame, type Track } from "./tracks";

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
  Colour: 0x55b0,
  MatrixCoefficients: 0x55b1,
  Range: 0x55b9,
  TransferCharacteristics: 0x55ba,
  Primaries: 0x55bb,
  Audio: 0xe1,
  SamplingFrequency: 0xb5,
  OutputSamplingFrequency: 0x78b5,
  Channels: 0x9f,
  BitDepth: 0x6264,
};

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
  colour?: C.Colour;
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
        else if (v.id === TE.Colour) {
          const code = { matrix: 2, range: 0, transfer: 2, primaries: 2 };
          for (const k of children(raw, v.data, v.end)) {
            const x = uintOf(raw, k.data, k.end);
            if (k.id === TE.MatrixCoefficients) code.matrix = x;
            else if (k.id === TE.Range) code.range = x;
            else if (k.id === TE.TransferCharacteristics) code.transfer = x;
            else if (k.id === TE.Primaries) code.primaries = x;
          }
          f.colour = C.colourOf(code.primaries, code.transfer, code.matrix, code.range === 1 ? false : code.range === 2 ? true : undefined);
        }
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

interface MkvFrame {
  offset: number;
  size: number;
  /** Presentation time in TimecodeScale units (laced frames: filled in after reading). */
  time: number;
  key: boolean;
  /** Block duration share in units, when stated. */
  duration?: number;
}

function framesOf(f: MkvFile, track: number): MkvFrame[] {
  const out: MkvFrame[] = [];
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

// H.264 the way Chrome records it in WebM and MKV: start codes (Annex B) instead of NAL lengths,
// and the parameter sets inside the stream instead of in CodecPrivate.
export interface AnnexB {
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

export async function scanAnnexB(read: ReadAt, frames: { offset: number; size: number }[]): Promise<AnnexB | null> {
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
/** Sound and picture tracks of a file, and the other tracks it has, in file order. */
export interface Source {
  items: (Track | Left)[];
  /** Recording date in MP4 seconds (since 1904), 0 when the file has none. */
  created: number;
}
const isLeft = (x: Track | Left): x is Left => "reason" in x;

// WebCodecs decoders do not see the container's colour description (a WebM's Colour element):
// without it Chromium takes full-range recordings for limited range and the colours come out wrong.
const withColour = (d: Track["decode"], colorSpace: C.Colour | undefined): Track["decode"] => (d && colorSpace ? { ...d, colorSpace } : d);

/** How WebCodecs decodes a Matroska track, when it can. */
function mkvDecode(id: string, cp: Uint8Array | undefined, annex: AnnexB | null, vpcc: Uint8Array | null): Track["decode"] {
  if (id === "V_MPEG4/ISO/AVC") return annex ? { codec: avcCodec(annex.avcC) } : cp ? { codec: avcCodec(cp), description: cp } : undefined;
  if (id === "V_MPEGH/ISO/HEVC" && cp) return { codec: hevcCodec(cp), description: cp };
  if (id === "V_AV1" && cp) return { codec: av1Codec(cp), description: cp };
  if (id === "V_VP9") return { codec: vpcc ? vp9Codec(vpcc.subarray(8)) : "vp09.00.10.08" };
  if (id === "V_VP8") return { codec: "vp8" };
  if (id === "A_OPUS" && cp) return { codec: "opus", description: cp };
  if (id === "A_VORBIS" && cp) return { codec: "vorbis", description: cp };
  if (id === "A_AAC" || id.startsWith("A_AAC/")) return { codec: aacCodec(cp), description: cp };
  if (id === "A_FLAC" && cp) return { codec: "flac", description: cp };
  if (id === "A_MPEG/L3") return { codec: "mp3" };
  if (id === "A_AC3") return { codec: "ac-3" };
  if (id === "A_EAC3") return { codec: "ec-3" };
  return undefined;
}

export async function readMkv(read: ReadAt, f: MkvFile): Promise<Source> {
  const unit = f.scale / 1e9;
  const rows: ({ t: MkvTrack; fields: Fields; frames: MkvFrame[] } | Left)[] = f.tracks.map((t) =>
    t.kind === "video" || t.kind === "audio" ? { t, fields: fieldsOf(t), frames: framesOf(f, t.number) } : { kind: t.kind, codec: codecName(t.codec), reason: t.kind === "other" ? "data" : "codec" },
  );
  const times = rows.flatMap((r) => ("reason" in r ? [] : r.frames.map((fr) => fr.time)));
  // One time origin for every track: the earliest timestamp in the file.
  const origin = times.length ? Math.min(...times) * unit : 0;
  let segmentEnd = 0;
  let created = 0;
  const head = vint(f.info, 0, true);
  const size = head && vint(f.info, head[1], false);
  if (head && size) {
    for (const c of children(f.info, head[1] + size[1], f.info.length)) {
      if (c.id === ID.Duration) segmentEnd = floatOf(f.info, c.data, c.end) * unit - origin;
      if (c.id === ID.DateUTC && c.end - c.data === 8) {
        const dv = new DataView(f.info.buffer, f.info.byteOffset + c.data, 8);
        const ns = dv.getInt32(0) * 2 ** 32 + dv.getUint32(4);
        created = Math.max(0, Math.round(ns / 1e9 + EPOCH_GAP));
      }
    }
  }
  const items: (Track | Left)[] = [];
  for (const r of rows) {
    if ("reason" in r) {
      items.push(r);
      continue;
    }
    const { t, fields, frames } = r;
    const kind = t.kind as "video" | "audio";
    // Compressed or encrypted tracks (ContentEncodings) do not hold plain frames.
    const usable = !fields.encoded && frames.length > 0;
    const own = fields.codecPrivate;
    let annex: AnnexB | null = null;
    if (usable && t.codec === "V_MPEG4/ISO/AVC" && !own) {
      annex = await scanAnnexB(read, frames);
      if (annex) fields.codecPrivate = annex.avcC;
    }
    const first = async () => (await read(frames[0].offset, Math.min(frames[0].size, 4096))).slice();
    const mp4 = usable ? await mp4Entry(t, fields, first, annex?.format) : null;
    const vpcc = usable && t.codec === "V_VP9" ? C.vpccFromFrame(await first(), fields.width, fields.height) : null;
    const delay = t.codec === "A_OPUS" ? fields.codecDelay / 1e9 : 0;
    const pts = frames.map((fr) => fr.time * unit - origin - delay);
    const order = [...pts].sort((a, b) => a - b);
    const out: Frame[] = frames.map((fr, k) => ({
      pts: pts[k],
      dts: order[k],
      dur: fr.duration !== undefined ? fr.duration * unit : undefined,
      key: fr.key,
      size: annex ? annex.sizes[k] : fr.size,
      data: [fr.offset, fr.offset + fr.size],
    }));
    items.push({
      kind,
      name: codecName(t.codec),
      frames: out,
      precision: unit,
      frameDuration: fields.defaultDuration ? fields.defaultDuration / 1e9 : undefined,
      end: segmentEnd,
      language: fields.language,
      width: fields.width,
      height: fields.height,
      displayWidth: fields.displayWidth,
      displayHeight: fields.displayHeight,
      rate: fields.rate,
      channels: fields.channels,
      bits: fields.bits,
      mp4,
      mkv: usable ? { codec: t.codec, codecPrivate: own, codecDelay: fields.codecDelay || undefined, seekPreRoll: t.codec === "A_OPUS" ? 80_000_000 : undefined } : null,
      pieces: annex?.write,
      decode: usable ? withColour(mkvDecode(t.codec, own, annex, vpcc), fields.colour ?? (vpcc ? C.colourFromVpcc(vpcc.subarray(8)) : undefined)) : undefined,
    });
  }
  return { items, created };
}

export async function mkvToMp4(file: Blob, read: ReadAt, f: MkvFile, keepTags: boolean): Promise<CrossResult> {
  const src = await readMkv(read, f);
  const left: Left[] = [];
  const kept: Track[] = [];
  for (const x of src.items) {
    if (isLeft(x)) left.push(x);
    else if (!x.mp4) left.push({ kind: x.kind, codec: x.name, reason: "codec" });
    else kept.push(x);
  }
  if (!kept.some((t) => t.kind === "video")) {
    const v = f.tracks.find((t) => t.kind === "video");
    throw new RemuxError(v ? "codec" : "no_video", v && codecName(v.codec));
  }
  return { blob: writeMp4(file, kept, { created: keepTags ? src.created : 0, keepTags }), left };
}

// ---------- MP4 to Matroska ----------

interface IsoMkv {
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

async function mkvEntry(t: IsoTrack, first: () => Promise<Uint8Array>): Promise<IsoMkv | null> {
  const e = C.readEntry(t.stsd, t.kind);
  const k = e.children;
  if (t.kind === "video") {
    const base: IsoMkv = { codec: "", width: e.width, height: e.height };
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
  const base: IsoMkv = { codec: "", rate: e.rate || t.timescale, channels: e.channels || 2 };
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

function isoColour(t: IsoTrack): C.Colour | undefined {
  if (t.kind !== "video") return undefined;
  const k = C.readEntry(t.stsd, t.kind).children;
  return (k.has("colr") ? C.colourFromColr(k.get("colr")!) : undefined) ?? (k.has("vpcC") ? C.colourFromVpcc(k.get("vpcC")!) : undefined);
}

/** How WebCodecs decodes an MP4 track, when it can. */
function isoDecode(t: IsoTrack): Track["decode"] {
  const e = C.readEntry(t.stsd, t.kind);
  const k = e.children;
  const f = e.format;
  if ((f === "avc1" || f === "avc3") && k.has("avcC")) return { codec: avcCodec(k.get("avcC")!), description: k.get("avcC") };
  if ((f === "hvc1" || f === "hev1") && k.has("hvcC")) return { codec: hevcCodec(k.get("hvcC")!, f), description: k.get("hvcC") };
  if (f === "av01" && k.has("av1C")) return { codec: av1Codec(k.get("av1C")!), description: k.get("av1C") };
  if (f === "vp09" && k.has("vpcC")) return { codec: vp9Codec(k.get("vpcC")!) };
  if (f === "vp08") return { codec: "vp8" };
  if (f === "mp4a" && k.has("esds")) {
    const { oti, dsi } = C.readEsds(k.get("esds")!);
    if ((oti === 0x40 || oti === 0x66 || oti === 0x67 || oti === 0x68) && dsi) return { codec: aacCodec(dsi), description: dsi };
    if (oti === 0x6b || oti === 0x69) return { codec: "mp3" };
    return undefined;
  }
  if (f === "Opus" && k.has("dOps")) return { codec: "opus", description: C.opusHeadFromDops(k.get("dOps")!) };
  if (f === "fLaC" && k.has("dfLa")) return { codec: "flac", description: concat([0x66, 0x4c, 0x61, 0x43], k.get("dfLa")!.subarray(4)) };
  if (f === "ac-3") return { codec: "ac-3" };
  if (f === "ec-3") return { codec: "ec-3" };
  if (f === "ulaw") return { codec: "ulaw" };
  if (f === "alaw") return { codec: "alaw" };
  return undefined;
}

export async function readIso(read: ReadAt, m: IsoMovie): Promise<Source & { rotation: number }> {
  const items: (Track | Left)[] = [];
  let rotation: number | null = null;
  for (const t of m.tracks) {
    if (t.kind !== "video" && t.kind !== "audio") {
      items.push({ kind: t.kind, codec: t.format, reason: t.kind === "other" ? "data" : "codec" });
      continue;
    }
    const s = t.samples;
    const mk = s.count ? await mkvEntry(t, async () => (await read(s.offset[0], Math.min(s.size[0], 64))).slice()) : null;
    const e = C.readEntry(t.stsd, t.kind);
    const frames: Frame[] = [];
    for (let i = 0; i < s.count; i++) {
      frames.push({ pts: presentation(t, i), dts: (s.dts[i] - t.mediaStart) / t.timescale + t.emptyStart, dur: s.duration[i] / t.timescale, key: !!s.key[i], size: s.size[i], data: [s.offset[i], s.offset[i] + s.size[i]] });
    }
    const width = mk?.width ?? e.width;
    const height = mk?.height ?? e.height;
    if (t.kind === "video" && rotation === null && mk) rotation = matrixRotation(t.tkhd.matrix);
    items.push({
      kind: t.kind,
      name: t.format,
      frames,
      timescale: t.timescale,
      precision: 0,
      presentEnd: t.presentEnd,
      language: C.unpackLanguage(t.language),
      width,
      height,
      displayWidth: mk?.displayWidth ?? width,
      displayHeight: mk?.displayHeight ?? height,
      rate: mk?.rate ?? (e.rate || t.timescale),
      channels: mk?.channels ?? (e.channels || 2),
      bits: mk?.bits ?? 0,
      mp4: s.count ? { entry: t.stsd.subarray(16, 16 + u32(t.stsd, 16)), format: t.format } : null,
      mkv: mk && { codec: mk.codec, codecPrivate: mk.codecPrivate, codecDelay: mk.codecDelay, seekPreRoll: mk.seekPreRoll },
      decode: s.count ? withColour(isoDecode(t), isoColour(t)) : undefined,
    });
  }
  return { items, created: m.created, rotation: rotation ?? 0 };
}

export async function mp4ToMkv(file: Blob, read: ReadAt, m: IsoMovie, keepTags: boolean): Promise<CrossResult> {
  const src = await readIso(read, m);
  const left: Left[] = [];
  const kept: Track[] = [];
  for (const x of src.items) {
    if (isLeft(x)) left.push(x);
    else if (!x.mkv) left.push({ kind: x.kind, codec: x.name, reason: "codec" });
    else kept.push(x);
  }
  if (!kept.some((t) => t.kind === "video")) {
    const v = m.tracks.find((t) => t.kind === "video");
    throw new RemuxError(v ? "codec" : "no_video", v?.format);
  }
  const blob = writeMkv(file, kept, { doc: "matroska", created: m.created, keepTags });
  return { blob, left, rotation: src.rotation || undefined };
}
