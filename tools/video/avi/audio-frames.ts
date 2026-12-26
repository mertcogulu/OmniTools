/**
 * Splits an AVI sound stream into the codec's own frames: MPEG audio (MP3, MP2), AC-3 and ADTS
 * AAC. AVI chunks may cut frames anywhere, so the chunks are read as one stream and each frame
 * becomes the byte ranges of the file it covers.
 */
import type { ReadAt } from "../container";
import type { AviChunk } from "./avi-read";

export type FramedCodec = "mpeg" | "ac3" | "adts";

export interface CodedFrame {
  /** File ranges of the frame's bytes (the ADTS header left out). */
  parts: [number, number][];
  size: number;
  samples: number;
}

export interface Framed {
  frames: CodedFrame[];
  rate: number;
  channels: number;
  /** The first frame's bytes, header included (for AC-3 and ADTS configuration). */
  first: Uint8Array | null;
  /** MPEG audio layer (1–3) of the first frame. */
  layer: number;
}

const MPEG_RATES = [
  [11025, 12000, 8000],
  [0, 0, 0],
  [22050, 24000, 16000],
  [44100, 48000, 32000],
];
const BITRATES: Record<string, number[]> = {
  "1-1": [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  "1-2": [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  "1-3": [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  "2-1": [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  "2-2": [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
BITRATES["2-3"] = BITRATES["2-2"]!;
const AC3_RATES = [48000, 44100, 32000];
const AC3_WORDS = [
  [64, 64, 80, 80, 96, 96, 112, 112, 128, 128, 160, 160, 192, 192, 224, 224, 256, 256, 320, 320, 384, 384, 448, 448, 512, 512, 640, 640, 768, 768, 896, 896, 1024, 1024, 1152, 1152, 1280, 1280],
  [69, 70, 87, 88, 104, 105, 121, 122, 139, 140, 174, 175, 208, 209, 243, 244, 278, 279, 348, 349, 417, 418, 487, 488, 557, 558, 696, 697, 835, 836, 975, 976, 1114, 1115, 1253, 1254, 1393, 1394],
  [96, 96, 120, 120, 144, 144, 168, 168, 192, 192, 240, 240, 288, 288, 336, 336, 384, 384, 480, 480, 576, 576, 672, 672, 768, 768, 960, 960, 1152, 1152, 1344, 1344, 1536, 1536, 1728, 1728, 1920, 1920],
];
const ADTS_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

interface Header {
  length: number;
  skip: number;
  samples: number;
  rate: number;
  channels: number;
  layer: number;
}

/** A frame header at `i`, or null. */
export function frameHeader(b: Uint8Array, i: number, codec: FramedCodec): Header | null {
  if (i + 7 > b.length) return null;
  if (codec === "mpeg") {
    if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return null;
    const version = (b[i + 1] >> 3) & 3;
    const layerBits = (b[i + 1] >> 1) & 3;
    const brIndex = b[i + 2] >> 4;
    const srIndex = (b[i + 2] >> 2) & 3;
    if (version === 1 || layerBits === 0 || brIndex === 0 || brIndex === 15 || srIndex === 3) return null;
    const layer = 4 - layerBits;
    const rate = MPEG_RATES[version]![srIndex]!;
    const kbps = BITRATES[`${version === 3 ? 1 : 2}-${layer}`]![brIndex]!;
    const pad = (b[i + 2] >> 1) & 1;
    const length = layer === 1 ? (Math.floor((12000 * kbps) / rate) + pad) * 4 : Math.floor(((layer === 3 && version !== 3 ? 72000 : 144000) * kbps) / rate) + pad;
    const samples = layer === 1 ? 384 : layer === 3 && version !== 3 ? 576 : 1152;
    return { length, skip: 0, samples, rate, channels: (b[i + 3] >> 6) === 3 ? 1 : 2, layer };
  }
  if (codec === "ac3") {
    if (b[i] !== 0x0b || b[i + 1] !== 0x77) return null;
    const fscod = b[i + 4] >> 6;
    const frmsizecod = b[i + 4] & 0x3f;
    if ((b[i + 5] >> 3) > 10 || fscod === 3 || frmsizecod >= 38) return null;
    const acmod = b[i + 6] >> 5;
    const channels = [2, 1, 2, 3, 3, 4, 4, 5][acmod]!;
    return { length: AC3_WORDS[fscod]![frmsizecod]! * 2, skip: 0, samples: 1536, rate: AC3_RATES[fscod]!, channels, layer: 0 };
  }
  if (b[i] !== 0xff || (b[i + 1] & 0xf6) !== 0xf0) return null;
  const srIndex = (b[i + 2] >> 2) & 0xf;
  const length = ((b[i + 3] & 3) << 11) | (b[i + 4] << 3) | (b[i + 5] >> 5);
  const skip = b[i + 1] & 1 ? 7 : 9;
  if (srIndex >= ADTS_RATES.length || length <= skip) return null;
  return { length, skip, samples: 1024, rate: ADTS_RATES[srIndex]!, channels: ((b[i + 2] & 1) << 2) | (b[i + 3] >> 6), layer: 0 };
}

/** AAC configuration (AudioSpecificConfig) from an ADTS header. */
export function adtsConfig(h: Uint8Array): Uint8Array {
  const objectType = (h[2] >> 6) + 1;
  const srIndex = (h[2] >> 2) & 0xf;
  const channels = ((h[2] & 1) << 2) | (h[3] >> 6);
  return Uint8Array.of((objectType << 3) | (srIndex >> 1), ((srIndex & 1) << 7) | (channels << 3));
}

/** Reads the chunks as one stream and cuts it into frames. */
export async function splitFrames(read: ReadAt, chunks: AviChunk[], codec: FramedCodec): Promise<Framed> {
  // Where each chunk sits in the joined stream.
  const segV: number[] = [];
  const segSrc: number[] = [];
  let total = 0;
  for (const c of chunks) {
    if (!c.size) continue;
    segV.push(total);
    segSrc.push(c.offset);
    total += c.size;
  }
  segV.push(total);
  const rangesOf = (v0: number, v1: number): [number, number][] => {
    const out: [number, number][] = [];
    let lo = 0;
    let hi = segSrc.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (segV[mid]! <= v0) lo = mid;
      else hi = mid - 1;
    }
    for (let k = lo; k < segSrc.length && segV[k]! < v1; k++) {
      const a = Math.max(v0, segV[k]!);
      const b = Math.min(v1, segV[k + 1]!);
      if (b > a) out.push([segSrc[k]! + a - segV[k]!, segSrc[k]! + b - segV[k]!]);
    }
    return out;
  };

  const frames: CodedFrame[] = [];
  let first: Uint8Array | null = null;
  let rate = 0;
  let channels = 0;
  let layer = 0;
  // A window of the joined stream: bytes from virtual offset `bufV`.
  let buf: Uint8Array = new Uint8Array(0);
  let bufV = 0;
  let next = 0;
  let pos = 0;
  const WINDOW = 4 * 1024 * 1024;
  const fill = async (upTo: number) => {
    while (bufV + buf.length < Math.min(upTo, total) && next < segSrc.length) {
      const parts: Uint8Array[] = [];
      let got = 0;
      const k0 = next;
      // At least one chunk, however large; then more while they lie close together in the file.
      while (next < segSrc.length && (next === k0 || (got < WINDOW && segSrc[next]! + (segV[next + 1]! - segV[next]!) - segSrc[k0]! <= WINDOW * 2))) {
        got += segV[next + 1]! - segV[next]!;
        next++;
      }
      // Contiguous chunks read in one go, then cut back to the chunk data.
      const from = segSrc[k0]!;
      const to = segSrc[next - 1]! + segV[next]! - segV[next - 1]!;
      const raw = await read(from, to - from);
      for (let k = k0; k < next; k++) parts.push(raw.subarray(segSrc[k]! - from, segSrc[k]! - from + segV[k + 1]! - segV[k]!));
      const keep = buf.subarray(Math.max(0, pos - bufV));
      const joined = new Uint8Array(keep.length + got);
      joined.set(keep, 0);
      let at = keep.length;
      for (const p of parts) {
        joined.set(p, at);
        at += p.length;
      }
      bufV = Math.max(bufV, pos);
      buf = joined;
    }
  };
  while (pos < total) {
    await fill(pos + 16 * 1024);
    const i = pos - bufV;
    if (i + 7 > buf.length) break;
    const h = frameHeader(buf, i, codec);
    if (!h || pos + h.length > total) {
      pos++;
      continue;
    }
    await fill(pos + h.length + 8);
    const j = pos - bufV;
    // A real frame is followed by another one (or by the end of the stream).
    const after = pos + h.length;
    if (after + 7 <= total && after - bufV + 7 <= buf.length && !frameHeader(buf, after - bufV, codec) && frames.length < 2) {
      pos++;
      continue;
    }
    if (!first) {
      first = buf.slice(j, j + h.length);
      rate = h.rate;
      channels = h.channels;
      layer = h.layer;
    }
    const parts = rangesOf(pos + h.skip, pos + h.length);
    frames.push({ parts, size: h.length - h.skip, samples: h.samples });
    pos += h.length;
  }
  return { frames, rate, channels, first, layer };
}
