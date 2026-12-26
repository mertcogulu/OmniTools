/**
 * Codec configuration between MP4 sample entries and Matroska CodecID / CodecPrivate.
 * Only the container changes: the coded frames stay byte for byte the same.
 */
import { ascii, u16, u32, Writer } from "./bytes";

export interface EntryInfo {
  format: string;
  /** Codec boxes of the sample entry (those inside QuickTime's `wave` included). */
  children: Map<string, Uint8Array>;
  width: number;
  height: number;
  channels: number;
  bits: number;
  rate: number;
}

/** The first sample entry of an `stsd` box. */
export function readEntry(stsd: Uint8Array, kind: string): EntryInfo {
  const e = 16; // stsd header (8) + version/flags (4) + entry count (4)
  const size = u32(stsd, e);
  const info: EntryInfo = { format: ascii(stsd, e + 4, 4), children: new Map(), width: 0, height: 0, channels: 0, bits: 0, rate: 0 };
  let at = e + 16;
  if (kind === "video") {
    info.width = u16(stsd, e + 32);
    info.height = u16(stsd, e + 34);
    at = e + 86;
  } else if (kind === "audio") {
    const version = u16(stsd, e + 16);
    info.channels = u16(stsd, e + 24);
    info.bits = u16(stsd, e + 26);
    info.rate = u32(stsd, e + 32) >>> 16;
    at = e + 36 + (version === 1 ? 16 : version === 2 ? 36 : 0);
    if (version === 2) {
      info.rate = Math.round(new DataView(stsd.buffer, stsd.byteOffset).getFloat64(e + 40));
      info.channels = u32(stsd, e + 48);
      info.bits = u32(stsd, e + 56);
    }
  }
  const walk = (from: number, to: number) => {
    for (let p = from; p + 8 <= to; ) {
      const n = u32(stsd, p);
      if (n < 8 || p + n > to) break;
      const type = ascii(stsd, p + 4, 4);
      if (type === "wave") walk(p + 8, p + n);
      else if (!info.children.has(type)) info.children.set(type, stsd.slice(p + 8, p + n));
      p += n;
    }
  };
  walk(at, e + size);
  return info;
}

export function box(type: string, payload: Uint8Array): Uint8Array {
  const w = new Writer();
  w.box(type, () => w.bytes(payload));
  return w.done();
}
const IDENTITY = new Uint8Array([0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x40, 0, 0, 0]);
export const identityMatrix = () => IDENTITY.slice();

export function stsdBox(entry: Uint8Array): Uint8Array {
  const w = new Writer();
  w.full("stsd", 0, 0, () => w.u32(1).bytes(entry));
  return w.done();
}

/** A VisualSampleEntry with its codec boxes. */
export function visualEntry(format: string, width: number, height: number, kids: Uint8Array[]): Uint8Array {
  const w = new Writer();
  w.box(format, () => {
    w.zeros(6).u16(1).zeros(16).u16(width).u16(height).u32(0x480000).u32(0x480000).u32(0).u16(1).zeros(32).u16(0x18).u16(0xffff);
    kids.forEach((k) => w.bytes(k));
  });
  return w.done();
}

/** An AudioSampleEntry (version 0) with its codec boxes. */
export function audioEntry(format: string, channels: number, bits: number, rate: number, kids: Uint8Array[]): Uint8Array {
  const w = new Writer();
  w.box(format, () => {
    w.zeros(6).u16(1).zeros(8).u16(channels).u16(bits || 16).u16(0).u16(0).u32(rate < 0x10000 ? rate * 0x10000 : 0);
    kids.forEach((k) => w.bytes(k));
  });
  return w.done();
}

/** Pixel aspect ratio box when the display size differs from the coded size. */
export function paspFor(width: number, height: number, displayWidth: number, displayHeight: number): Uint8Array | null {
  if (!displayWidth || !displayHeight) return null;
  let h = displayWidth * height;
  let v = displayHeight * width;
  if (h === v) return null;
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const g = gcd(h, v);
  h /= g;
  v /= g;
  const w = new Writer();
  w.box("pasp", () => w.u32(h).u32(v));
  return w.done();
}

/** ES descriptor: object type and decoder-specific info (e.g. the AAC AudioSpecificConfig). */
export function readEsds(body: Uint8Array): { oti: number; dsi?: Uint8Array } {
  let p = 4; // version/flags
  const len = () => {
    let n = 0;
    for (let i = 0; i < 4; i++) {
      const b = body[p++];
      n = (n << 7) | (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    return n;
  };
  let oti = 0;
  let dsi: Uint8Array | undefined;
  while (p < body.length) {
    const tag = body[p++];
    const n = len();
    if (tag === 0x03) {
      const flags = body[p + 2];
      p += 3;
      if (flags & 0x80) p += 2;
      if (flags & 0x40) p += 1 + body[p];
      if (flags & 0x20) p += 2;
      continue;
    }
    if (tag === 0x04) {
      oti = body[p];
      p += 13;
      continue;
    }
    if (tag === 0x05) {
      dsi = body.slice(p, p + n);
      break;
    }
    p += n;
  }
  return { oti, dsi };
}

const AUDIO_OTI = new Set([0x40, 0x66, 0x67, 0x68, 0x69, 0x6b]);

/** An esds box for an object type and its decoder-specific info. */
export function esdsBox(oti: number, dsi: Uint8Array | undefined): Uint8Array {
  const desc = (tag: number, payload: Uint8Array) => {
    const w = new Writer();
    const n = payload.length;
    w.u8(tag).u8(0x80 | ((n >> 21) & 0x7f)).u8(0x80 | ((n >> 14) & 0x7f)).u8(0x80 | ((n >> 7) & 0x7f)).u8(n & 0x7f);
    w.bytes(payload);
    return w.done();
  };
  const dcd = new Writer();
  dcd.u8(oti).u8(((AUDIO_OTI.has(oti) ? 0x05 : 0x04) << 2) | 1).u24(0).u32(0).u32(0);
  if (dsi) dcd.bytes(desc(0x05, dsi));
  const es = new Writer();
  es.u16(1).u8(0).bytes(desc(0x04, dcd.done())).bytes(desc(0x06, Uint8Array.of(2)));
  const w = new Writer();
  w.full("esds", 0, 0, () => w.bytes(desc(0x03, es.done())));
  return w.done();
}

/** Matroska's OpusHead (little-endian) from MP4's dOps (big-endian), and back. */
export function opusHeadFromDops(d: Uint8Array): Uint8Array {
  const channels = d[1];
  const preSkip = u16(d, 2);
  const rate = u32(d, 4);
  const gain = u16(d, 8);
  const family = d[10];
  const out = new Uint8Array(19 + (family ? 2 + channels : 0));
  out.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64, 1, channels, preSkip & 0xff, preSkip >> 8, rate & 0xff, (rate >> 8) & 0xff, (rate >> 16) & 0xff, rate >>> 24, gain & 0xff, gain >> 8, family]);
  if (family) out.set(d.subarray(11, 13 + channels), 19);
  return out;
}
export function dopsFromOpusHead(h: Uint8Array): Uint8Array | null {
  if (h.length < 19 || ascii(h, 0, 8) !== "OpusHead") return null;
  const channels = h[9];
  const family = h[18];
  if (family && h.length < 21 + channels) return null;
  const w = new Writer();
  w.box("dOps", () => {
    w.u8(0).u8(channels).u16(h[10] | (h[11] << 8)).u32((h[12] | (h[13] << 8) | (h[14] << 16) | (h[15] << 24)) >>> 0).u16(h[16] | (h[17] << 8)).u8(family);
    if (family) w.bytes(h.subarray(19, 21 + channels));
  });
  return w.done();
}
export const opusPreSkip = (h: Uint8Array) => h[10] | (h[11] << 8);

const AC3_RATES = [48000, 44100, 32000];

/** AC-3 `dac3` box and sample rate from the first frame's sync and bit stream info. */
export function dac3FromFrame(f: Uint8Array): { box: Uint8Array; rate: number; channels: number } | null {
  if (f.length < 8 || f[0] !== 0x0b || f[1] !== 0x77) return null;
  const fscod = f[4] >> 6;
  const frmsizecod = f[4] & 0x3f;
  const bsid = f[5] >> 3;
  const bsmod = f[5] & 7;
  const acmod = f[6] >> 5;
  if (fscod === 3 || bsid > 8) return null;
  let bit = 3;
  if (acmod & 1 && acmod !== 1) bit += 2;
  if (acmod & 4) bit += 2;
  if (acmod === 2) bit += 2;
  const pos = 6 * 8 + bit;
  const lfeon = (f[pos >> 3] >> (7 - (pos & 7))) & 1;
  const w = new Writer();
  w.box("dac3", () => w.u24((fscod << 22) | (bsid << 17) | (bsmod << 14) | (acmod << 11) | (lfeon << 10) | ((frmsizecod >> 1) << 5)));
  return { box: w.done(), rate: AC3_RATES[fscod], channels: [2, 1, 2, 3, 3, 4, 4, 5][acmod] + lfeon };
}

/** E-AC-3 `dec3` box for a stream with one independent substream, from its first frame. */
export function dec3FromFrame(f: Uint8Array): { box: Uint8Array; rate: number; channels: number } | null {
  if (f.length < 6 || f[0] !== 0x0b || f[1] !== 0x77) return null;
  const strmtyp = f[2] >> 6;
  const frmsiz = ((f[2] & 7) << 8) | f[3];
  const fscod = f[4] >> 6;
  const numblkscod = (f[4] >> 4) & 3;
  const acmod = (f[4] >> 1) & 7;
  const lfeon = f[4] & 1;
  const bsid = f[5] >> 3;
  if (strmtyp === 1 || fscod === 3 || bsid <= 10 || bsid > 16) return null;
  const rate = AC3_RATES[fscod];
  const blocks = [1, 2, 3, 6][numblkscod];
  const kbps = Math.round(((frmsiz + 1) * 2 * 8 * rate) / (blocks * 256) / 1000);
  const w = new Writer();
  w.box("dec3", () => {
    w.u16((Math.min(kbps, 8191) << 3) | 0);
    w.u24((fscod << 22) | (bsid << 17) | (acmod << 9) | (lfeon << 8));
  });
  return { box: w.done(), rate, channels: [2, 1, 2, 3, 3, 4, 4, 5][acmod] + lfeon };
}

/** VP9 `vpcC` from the first keyframe's uncompressed header: profile, bit depth and chroma format. */
/** A colour description the way WebCodecs takes it (VideoColorSpaceInit). */
export interface Colour {
  primaries?: string;
  transfer?: string;
  matrix?: string;
  fullRange?: boolean;
}
// ISO/IEC 23091-2 code points, as MP4, Matroska, H.264 and VP9 write them, to WebCodecs names.
const PRIMARIES: Record<number, string> = { 1: "bt709", 5: "bt470bg", 6: "smpte170m", 7: "smpte170m", 9: "bt2020", 12: "smpte432" };
const TRANSFER: Record<number, string> = { 1: "bt709", 6: "smpte170m", 7: "smpte170m", 8: "linear", 13: "iec61966-2-1", 14: "bt709", 15: "bt709", 16: "pq", 18: "hlg" };
const MATRIX: Record<number, string> = { 0: "rgb", 1: "bt709", 5: "bt470bg", 6: "smpte170m", 9: "bt2020-ncl" };

/** Known values only: what a code leaves unspecified stays out, so the decoder's own guess stands. */
export function colourOf(primaries: number, transfer: number, matrix: number, fullRange?: boolean): Colour | undefined {
  const c: Colour = {};
  if (PRIMARIES[primaries]) c.primaries = PRIMARIES[primaries];
  if (TRANSFER[transfer]) c.transfer = TRANSFER[transfer];
  if (MATRIX[matrix]) c.matrix = MATRIX[matrix];
  if (fullRange !== undefined) c.fullRange = fullRange;
  return Object.keys(c).length ? c : undefined;
}
/** From a colr box payload ("nclx" with the range flag, QuickTime's "nclc" without). */
export function colourFromColr(p: Uint8Array): Colour | undefined {
  const type = ascii(p, 0, 4);
  if ((type !== "nclx" && type !== "nclc") || p.length < 10) return undefined;
  return colourOf(u16(p, 4), u16(p, 6), u16(p, 8), type === "nclx" && p.length > 10 ? (p[10] & 0x80) !== 0 : undefined);
}
/** From a vpcC payload (full box: version and flags first). */
export function colourFromVpcc(p: Uint8Array): Colour | undefined {
  return p.length >= 10 ? colourOf(p[7], p[8], p[9], (p[6] & 1) === 1) : undefined;
}

export function vpccFromFrame(f: Uint8Array, width: number, height: number): Uint8Array {
  let bit = 0;
  const read = (n: number) => {
    let v = 0;
    for (let i = 0; i < n; i++) {
      v = (v << 1) | ((f[bit >> 3] >> (7 - (bit & 7))) & 1);
      bit++;
    }
    return v;
  };
  let profile = 0;
  let depth = 8;
  let chroma = 1; // 4:2:0
  let full = 0;
  if (read(2) === 2) {
    const low = read(1);
    profile = (read(1) << 1) | low;
    if (profile === 3) read(1);
    if (!read(1) && read(1) === 0) {
      read(2); // show_frame, error_resilient_mode
      if (read(24) === 0x498342) {
        if (profile >= 2) depth = read(1) ? 12 : 10;
        if (read(3) !== 7) {
          full = read(1);
          if (profile === 1 || profile === 3) {
            const sx = read(1);
            const sy = read(1);
            chroma = sx && !sy ? 2 : !sx && !sy ? 3 : 1;
          }
        } else {
          chroma = 3;
          full = 1;
        }
      }
    }
  }
  // Level from the picture size (VP9 levels table); the bit rate is not known here.
  const area = width * height;
  const level = [[36864, 10], [73728, 11], [122880, 20], [245760, 21], [552960, 30], [983040, 31], [2228224, 40], [8912896, 50], [35651584, 60]].find(([a]) => area <= a)?.[1] ?? 62;
  const w = new Writer();
  w.full("vpcC", 1, 0, () => w.u8(profile).u8(level).u8((depth << 4) | (chroma << 1) | full).u8(2).u8(2).u8(2).u16(0));
  return w.done();
}

/** AAC AudioSpecificConfig for the legacy Matroska AAC codec IDs, which carry none. */
export function aacConfig(objectType: number, rate: number, channels: number): Uint8Array {
  const rates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
  const idx = Math.max(0, rates.indexOf(rate));
  return Uint8Array.of((objectType << 3) | (idx >> 1), ((idx & 1) << 7) | (channels << 3));
}

/** FLAC STREAMINFO from a `fLaC` + metadata-blocks CodecPrivate, as the only (last) block. */
export function flacStreamInfo(cp: Uint8Array): { block: Uint8Array; rate: number; channels: number; bits: number } | null {
  if (cp.length < 42 || ascii(cp, 0, 4) !== "fLaC" || (cp[4] & 0x7f) !== 0) return null;
  const si = cp.subarray(8, 42);
  const rate = (si[10] << 12) | (si[11] << 4) | (si[12] >> 4);
  const channels = ((si[12] >> 1) & 7) + 1;
  const bits = (((si[12] & 1) << 4) | (si[13] >> 4)) + 1;
  const block = new Uint8Array(38);
  block.set([0x80, 0, 0, 34]);
  block.set(si, 4);
  return { block, rate, channels, bits };
}

/** ISO 639-2 code packed into an `mdhd` language field, and back. */
export function packLanguage(code: string): number {
  const c = /^[a-z]{3}$/.test(code) ? code : "und";
  return ((c.charCodeAt(0) - 0x60) << 10) | ((c.charCodeAt(1) - 0x60) << 5) | (c.charCodeAt(2) - 0x60);
}
export function unpackLanguage(v: number): string {
  const s = String.fromCharCode(((v >> 10) & 31) + 0x60, ((v >> 5) & 31) + 0x60, (v & 31) + 0x60);
  return /^[a-z]{3}$/.test(s) ? s : "und";
}
