/**
 * TIFF reader (own code, TIFF 6.0 and BigTIFF): pages, strips and tiles, chunky and planar data,
 * 1–16-bit integer and 32-bit float samples, with no compression, PackBits, LZW, Deflate, CCITT
 * Group 3 and Group 4 (fax) or JPEG (decoded by the browser), and the horizontal predictor.
 * Pixels come out as 8-bit RGBA, upright (the Orientation tag applied).
 */
import { unzlibSync } from "fflate";

export class TiffError extends Error {
  constructor(
    readonly code: "not_tiff" | "corrupt" | "unsupported",
    readonly detail = "",
  ) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "TiffError";
  }
}

export interface TiffPage {
  width: number;
  height: number;
  /** Bits per sample and samples per pixel, for the page list. */
  bits: number;
  samples: number;
  compression: number;
  photometric: number;
  /** Pixels per inch, where the file says. */
  dpi: number | null;
  /** A reduced-size copy of another page (a thumbnail or preview). */
  reduced: boolean;
  /** Raw tag values. */
  tags: Map<number, number[]>;
}

export interface TiffFile {
  littleEndian: boolean;
  big: boolean;
  pages: TiffPage[];
}

export interface Rgba {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** Decodes one JPEG (a strip, a tile or a whole page) to RGBA; the browser does this in the tool. */
export type JpegDecoder = (jpeg: Uint8Array) => Promise<Rgba>;

const T = {
  NewSubfileType: 254,
  ImageWidth: 256,
  ImageLength: 257,
  BitsPerSample: 258,
  Compression: 259,
  Photometric: 262,
  FillOrder: 266,
  StripOffsets: 273,
  Orientation: 274,
  SamplesPerPixel: 277,
  RowsPerStrip: 278,
  StripByteCounts: 279,
  XResolution: 282,
  PlanarConfiguration: 284,
  ResolutionUnit: 296,
  T4Options: 292,
  Predictor: 317,
  ColorMap: 320,
  TileWidth: 322,
  TileLength: 323,
  TileOffsets: 324,
  TileByteCounts: 325,
  ExtraSamples: 338,
  SampleFormat: 339,
  JPEGTables: 347,
} as const;

/** Compression schemes read. */
export const COMPRESSIONS: Record<number, string> = { 1: "none", 2: "CCITT RLE", 3: "CCITT Group 3", 4: "CCITT Group 4", 5: "LZW", 7: "JPEG", 8: "Deflate", 32946: "Deflate", 32773: "PackBits" };

const MAX_PIXELS = 100_000_000;

// ---------------------------------------------------------------- structure

export function readTiff(b: Uint8Array): TiffFile {
  if (b.length < 8) throw new TiffError("not_tiff");
  const le = b[0] === 0x49 && b[1] === 0x49;
  if (!le && !(b[0] === 0x4d && b[1] === 0x4d)) throw new TiffError("not_tiff");
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u16 = (o: number) => dv.getUint16(o, le);
  const u32 = (o: number) => dv.getUint32(o, le);
  const u64 = (o: number) => Number(dv.getBigUint64(o, le));
  const magic = u16(2);
  const big = magic === 43;
  if (magic !== 42 && !big) throw new TiffError("not_tiff");
  if (big && (u16(4) !== 8 || b.length < 16)) throw new TiffError("corrupt", "bigtiff header");
  let ifd = big ? u64(8) : u32(4);
  const pages: TiffPage[] = [];
  const seen = new Set<number>();
  const SIZES: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8, 17: 8, 18: 8 };
  while (ifd && pages.length < 10_000) {
    if (seen.has(ifd) || ifd + (big ? 8 : 2) > b.length) throw new TiffError("corrupt", "ifd offset");
    seen.add(ifd);
    const count = big ? u64(ifd) : u16(ifd);
    const entry = big ? 20 : 12;
    const start = ifd + (big ? 8 : 2);
    if (start + count * entry + (big ? 8 : 4) > b.length) throw new TiffError("corrupt", "ifd size");
    const tags = new Map<number, number[]>();
    for (let k = 0; k < count; k++) {
      const e = start + k * entry;
      const tag = u16(e);
      const type = u16(e + 2);
      const n = big ? u64(e + 4) : u32(e + 4);
      const size = SIZES[type];
      if (!size || n > 1e8) continue;
      const inline = big ? 8 : 4;
      const at = size * n <= inline ? e + (big ? 12 : 8) : big ? u64(e + 12) : u32(e + 8);
      if (at + size * n > b.length) continue;
      const vals: number[] = [];
      for (let m = 0; m < n; m++) {
        const o = at + m * size;
        switch (type) {
          case 1: case 2: case 7: vals.push(b[o]!); break;
          case 6: vals.push(dv.getInt8(o)); break;
          case 3: vals.push(u16(o)); break;
          case 8: vals.push(dv.getInt16(o, le)); break;
          case 4: case 13: vals.push(u32(o)); break;
          case 9: vals.push(dv.getInt32(o, le)); break;
          case 5: vals.push(u32(o) / (u32(o + 4) || 1)); break;
          case 10: vals.push(dv.getInt32(o, le) / (dv.getInt32(o + 4, le) || 1)); break;
          case 11: vals.push(dv.getFloat32(o, le)); break;
          case 12: vals.push(dv.getFloat64(o, le)); break;
          case 16: case 18: vals.push(u64(o)); break;
          case 17: vals.push(Number(dv.getBigInt64(o, le))); break;
        }
      }
      tags.set(tag, vals);
    }
    const one = (t: number, d: number) => tags.get(t)?.[0] ?? d;
    const bitsArr = tags.get(T.BitsPerSample) ?? [1];
    const res = one(T.XResolution, 0);
    const unit = one(T.ResolutionUnit, 2);
    pages.push({
      width: one(T.ImageWidth, 0),
      height: one(T.ImageLength, 0),
      bits: bitsArr[0]!,
      samples: one(T.SamplesPerPixel, 1),
      compression: one(T.Compression, 1),
      photometric: one(T.Photometric, bitsArr[0] === 1 ? 0 : 1),
      dpi: res > 0 && unit === 2 ? res : res > 0 && unit === 3 ? res * 2.54 : null,
      reduced: (one(T.NewSubfileType, 0) & 1) === 1,
      tags,
    });
    const next = start + count * entry;
    ifd = big ? u64(next) : u32(next);
  }
  if (!pages.length) throw new TiffError("corrupt", "no pages");
  return { littleEndian: le, big, pages };
}

// ---------------------------------------------------------------- decompression

function packBits(src: Uint8Array, expected: number): Uint8Array {
  const out = new Uint8Array(expected);
  let i = 0;
  let o = 0;
  while (i < src.length && o < expected) {
    const n = (src[i++]! << 24) >> 24;
    if (n >= 0) {
      const len = Math.min(n + 1, expected - o, src.length - i);
      out.set(src.subarray(i, i + len), o);
      i += n + 1;
      o += len;
    } else if (n !== -128) {
      const v = src[i++]!;
      const len = Math.min(1 - n, expected - o);
      out.fill(v, o, o + len);
      o += len;
    }
  }
  return out;
}

function lzw(src: Uint8Array, expected: number): Uint8Array {
  if (src[0] === 0 && (src[1]! & 1) === 1) throw new TiffError("unsupported", "old-style LZW");
  const out = new Uint8Array(expected);
  let o = 0;
  // Dictionary as prefix links: entry = previous code + last byte; lengths for copying.
  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const first = new Uint8Array(4096);
  const length = new Uint16Array(4096);
  for (let k = 0; k < 256; k++) {
    prefix[k] = -1;
    suffix[k] = k;
    first[k] = k;
    length[k] = 1;
  }
  let next = 258;
  let width = 9;
  let old = -1;
  let bitPos = 0;
  const total = src.length * 8;
  const write = (code: number) => {
    const len = length[code]!;
    let p = o + len - 1;
    let c = code;
    while (c >= 0) {
      if (p < expected) out[p] = suffix[c]!;
      p--;
      c = prefix[c]!;
    }
    o += len;
  };
  while (bitPos + width <= total && o < expected) {
    // Codes are MSB-first.
    let code = 0;
    for (let k = 0; k < width; k++, bitPos++) code = (code << 1) | ((src[bitPos >> 3]! >> (7 - (bitPos & 7))) & 1);
    if (code === 257) break;
    if (code === 256) {
      next = 258;
      width = 9;
      old = -1;
      continue;
    }
    if (old < 0) {
      if (code > 255) throw new TiffError("corrupt", "lzw");
      write(code);
      old = code;
      continue;
    }
    if (code < next) {
      write(code);
      if (next < 4096) {
        prefix[next] = old;
        suffix[next] = first[code]!;
        first[next] = first[old]!;
        length[next] = length[old]! + 1;
        next++;
      }
    } else if (code === next && next < 4096) {
      prefix[next] = old;
      suffix[next] = first[old]!;
      first[next] = first[old]!;
      length[next] = length[old]! + 1;
      next++;
      write(code);
    } else throw new TiffError("corrupt", "lzw code");
    old = code;
    // TIFF switches width one code early.
    if (next + 1 >= 1 << width && width < 12) width++;
  }
  return out;
}

// ---------------------------------------------------------------- CCITT

/** [code bits as string, run length] for white and black runs (ITU-T T.4 tables 2 and 3). */
// prettier-ignore
const WHITE: [string, number][] = [
  ["00110101",0],["000111",1],["0111",2],["1000",3],["1011",4],["1100",5],["1110",6],["1111",7],["10011",8],["10100",9],["00111",10],["01000",11],["001000",12],["000011",13],["110100",14],["110101",15],
  ["101010",16],["101011",17],["0100111",18],["0001100",19],["0001000",20],["0010111",21],["0000011",22],["0000100",23],["0101000",24],["0101011",25],["0010011",26],["0100100",27],["0011000",28],["00000010",29],["00000011",30],["00011010",31],
  ["00011011",32],["00010010",33],["00010011",34],["00010100",35],["00010101",36],["00010110",37],["00010111",38],["00101000",39],["00101001",40],["00101010",41],["00101011",42],["00101100",43],["00101101",44],["00000100",45],["00000101",46],["00001010",47],
  ["00001011",48],["01010010",49],["01010011",50],["01010100",51],["01010101",52],["00100100",53],["00100101",54],["01011000",55],["01011001",56],["01011010",57],["01011011",58],["01001010",59],["01001011",60],["00110010",61],["00110011",62],["00110100",63],
  ["11011",64],["10010",128],["010111",192],["0110111",256],["00110110",320],["00110111",384],["01100100",448],["01100101",512],["01101000",576],["01100111",640],["011001100",704],["011001101",768],["011010010",832],["011010011",896],["011010100",960],["011010101",1024],
  ["011010110",1088],["011010111",1152],["011011000",1216],["011011001",1280],["011011010",1344],["011011011",1408],["010011000",1472],["010011001",1536],["010011010",1600],["011000",1664],["010011011",1728],
];
// prettier-ignore
const BLACK: [string, number][] = [
  ["0000110111",0],["010",1],["11",2],["10",3],["011",4],["0011",5],["0010",6],["00011",7],["000101",8],["000100",9],["0000100",10],["0000101",11],["0000111",12],["00000100",13],["00000111",14],["000011000",15],
  ["0000010111",16],["0000011000",17],["0000001000",18],["00001100111",19],["00001101000",20],["00001101100",21],["00000110111",22],["00000101000",23],["00000010111",24],["00000011000",25],["000011001010",26],["000011001011",27],["000011001100",28],["000011001101",29],["000001101000",30],["000001101001",31],
  ["000001101010",32],["000001101011",33],["000011010010",34],["000011010011",35],["000011010100",36],["000011010101",37],["000011010110",38],["000011010111",39],["000001101100",40],["000001101101",41],["000011011010",42],["000011011011",43],["000001010100",44],["000001010101",45],["000001010110",46],["000001010111",47],
  ["000001100100",48],["000001100101",49],["000001010010",50],["000001010011",51],["000000100100",52],["000000110111",53],["000000111000",54],["000000100111",55],["000000101000",56],["000001011000",57],["000001011001",58],["000000101011",59],["000000101100",60],["000001011010",61],["000001100110",62],["000001100111",63],
  ["0000001111",64],["000011001000",128],["000011001001",192],["000001011011",256],["000000110011",320],["000000110100",384],["000000110101",448],["0000001101100",512],["0000001101101",576],["0000001001010",640],["0000001001011",704],["0000001001100",768],["0000001001101",832],["0000001110010",896],["0000001110011",960],["0000001110100",1024],
  ["0000001110101",1088],["0000001110110",1152],["0000001110111",1216],["0000001010010",1280],["0000001010011",1344],["0000001010100",1408],["0000001010101",1472],["0000001011010",1536],["0000001011011",1600],["0000001100100",1664],["0000001100101",1728],
];
/** Makeup codes for long runs, the same for both colours. */
// prettier-ignore
const EXTENDED: [string, number][] = [["00000001000",1792],["00000001100",1856],["00000001101",1920],["000000010010",1984],["000000010011",2048],["000000010100",2112],["000000010101",2176],["000000010110",2240],["000000010111",2304],["000000011100",2368],["000000011101",2432],["000000011110",2496],["000000011111",2560]];

/** Lookup by (length << 16 | code) for each colour. */
const runTable = (codes: [string, number][]) => {
  const m = new Map<number, number>();
  for (const [c, run] of [...codes, ...EXTENDED]) m.set((c.length << 16) | parseInt(c, 2), run);
  return m;
};
const WHITE_RUNS = runTable(WHITE);
const BLACK_RUNS = runTable(BLACK);

class BitReader {
  pos = 0;
  constructor(
    private readonly b: Uint8Array,
    private readonly reversed: boolean,
  ) {}
  get left() {
    return this.b.length * 8 - this.pos;
  }
  bit(): number {
    if (this.pos >= this.b.length * 8) throw new TiffError("corrupt", "ccitt end");
    const byte = this.b[this.pos >> 3]!;
    const k = this.pos & 7;
    this.pos++;
    return this.reversed ? (byte >> k) & 1 : (byte >> (7 - k)) & 1;
  }
  peek(n: number): number {
    let v = 0;
    for (let k = 0; k < n; k++) {
      const p = this.pos + k;
      if (p >= this.b.length * 8) return v << (n - k);
      const byte = this.b[p >> 3]!;
      v = (v << 1) | (this.reversed ? (byte >> (p & 7)) & 1 : (byte >> (7 - (p & 7))) & 1);
    }
    return v;
  }
  align() {
    this.pos = (this.pos + 7) & ~7;
  }
}

/** One run length of the given colour: makeup codes then a terminating code. */
function readRun(r: BitReader, black: boolean): number {
  const table = black ? BLACK_RUNS : WHITE_RUNS;
  let total = 0;
  for (;;) {
    let code = 0;
    let len = 0;
    let run = -1;
    while (len < 13) {
      code = (code << 1) | r.bit();
      len++;
      const got = table.get((len << 16) | code);
      if (got !== undefined) {
        run = got;
        break;
      }
    }
    if (run < 0) throw new TiffError("corrupt", "ccitt run");
    total += run;
    if (run < 64) return total;
  }
}

/** Consumes an end-of-line code (eleven or more zeros, then a one) if one is next. */
function skipEol(r: BitReader): boolean {
  if (r.peek(12) !== 1) {
    // Fill bits: any number of zeros before the EOL's one.
    let zeros = 0;
    while (zeros < r.left && r.peek(zeros + 1) === 0) zeros++;
    if (zeros < 11 || zeros >= r.left) return false;
    r.pos += zeros + 1;
    return true;
  }
  r.pos += 12;
  return true;
}

/** Changes of colour in a row (positions where white→black or black→white), from one-dimensional runs. */
function rowMH(r: BitReader, width: number): number[] {
  const changes: number[] = [];
  let x = 0;
  let black = false;
  while (x < width) {
    x += readRun(r, black);
    changes.push(Math.min(x, width));
    black = !black;
  }
  return changes;
}

/** Two-dimensional coding against the reference row (T.4 4.2, T.6). */
function row2D(r: BitReader, width: number, ref: number[]): number[] {
  const changes: number[] = [];
  let a0 = -1;
  let black = false;
  // Reference changes end with two copies of the width, so b1 and b2 always exist.
  const refs = [...ref, width, width];
  let i = 0;
  const findB1 = () => {
    // First change on the reference row right of a0 whose colour after it is opposite to a0's.
    while (i > 0 && refs[i - 1]! > a0) i--;
    while (refs[i]! <= a0 || (i & 1) !== (black ? 1 : 0)) i++;
    return i;
  };
  while (a0 < width) {
    const b1i = findB1();
    const b1 = refs[b1i]!;
    const b2 = refs[b1i + 1]!;
    if (r.bit() === 1) {
      // V0
      a0 = b1;
      changes.push(a0);
      black = !black;
      continue;
    }
    const b2bit = r.bit();
    if (b2bit === 1) {
      const b3 = r.bit();
      // 011 VR1, 010 VL1
      a0 = b1 + (b3 ? 1 : -1);
      changes.push(a0);
      black = !black;
      continue;
    }
    const b3 = r.bit();
    if (b3 === 1) {
      // 001 horizontal
      const start = Math.max(a0, 0);
      const a1 = start + readRun(r, black);
      const a2 = a1 + readRun(r, !black);
      changes.push(Math.min(a1, width), Math.min(a2, width));
      a0 = a2;
      continue;
    }
    if (r.bit() === 1) {
      // 0001 pass
      a0 = b2;
      continue;
    }
    // 00001x VR2/VL2, 000001x VR3/VL3, 0000001xxx extensions
    if (r.bit() === 1) {
      a0 = b1 + (r.bit() ? 2 : -2);
      changes.push(a0);
      black = !black;
      continue;
    }
    if (r.bit() === 1) {
      a0 = b1 + (r.bit() ? 3 : -3);
      changes.push(a0);
      black = !black;
      continue;
    }
    // 0000001xxx: an extension (uncompressed mode); anything else is damaged data.
    if (r.bit() === 1) throw new TiffError("unsupported", "ccitt extension");
    throw new TiffError("corrupt", "ccitt code");
  }
  return changes;
}

/** Fills a row of 8-bit grey (0 black, 255 white) from colour changes. */
function paintRow(out: Uint8Array, at: number, width: number, changes: number[]) {
  let x = 0;
  let black = false;
  for (const c of changes) {
    const end = Math.min(Math.max(c, x), width);
    if (black) out.fill(0, at + x, at + end);
    else out.fill(255, at + x, at + end);
    x = end;
    black = !black;
  }
  out.fill(black ? 0 : 255, at + x, at + width);
}

/** CCITT-coded rows to 8-bit grey. */
function ccitt(src: Uint8Array, width: number, rows: number, compression: number, t4: number, reversed: boolean): Uint8Array {
  const out = new Uint8Array(width * rows);
  const r = new BitReader(src, reversed);
  let ref: number[] = [];
  const twoD = compression === 3 && (t4 & 1) === 1;
  for (let y = 0; y < rows; y++) {
    let changes: number[];
    try {
      if (compression === 2) {
        changes = rowMH(r, width);
        r.align();
      } else if (compression === 4) {
        changes = row2D(r, width, ref);
      } else {
        skipEol(r);
        if (twoD) changes = r.bit() === 1 ? rowMH(r, width) : row2D(r, width, ref);
        else changes = rowMH(r, width);
      }
    } catch (e) {
      // A damaged or short page keeps the rows read so far, the rest white.
      if (y === 0) throw e;
      out.fill(255, y * width);
      break;
    }
    paintRow(out, y * width, width, changes);
    ref = changes;
  }
  return out;
}

// ---------------------------------------------------------------- pixels

const BIT_REVERSE = Uint8Array.from({ length: 256 }, (_, v) => {
  let r = 0;
  for (let k = 0; k < 8; k++) r |= ((v >> k) & 1) << (7 - k);
  return r;
});

/** Decodes a page to RGBA. JPEG pages need `jpeg`, a decoder the browser provides. */
export async function decodePage(b: Uint8Array, file: TiffFile, page: TiffPage, jpeg?: JpegDecoder): Promise<Rgba> {
  const { width, height, tags } = page;
  if (!width || !height) throw new TiffError("corrupt", "size");
  if (width * height > MAX_PIXELS) throw new TiffError("unsupported", "too_large");
  const comp = page.compression;
  if (!COMPRESSIONS[comp]) throw new TiffError("unsupported", `compression ${comp}`);
  const one = (t: number, d: number) => tags.get(t)?.[0] ?? d;
  const spp = page.samples;
  const bitsArr = tags.get(T.BitsPerSample) ?? [page.bits];
  const bits = bitsArr[0]!;
  if (bitsArr.some((v) => v !== bits)) throw new TiffError("unsupported", "mixed bits");
  const format = one(T.SampleFormat, 1);
  if (![1, 2, 4, 8, 16, 32].includes(bits) || (bits === 32 && format !== 3 && format !== 1)) throw new TiffError("unsupported", `bits ${bits}`);
  const planar = one(T.PlanarConfiguration, 1) === 2 && spp > 1;
  const predictor = one(T.Predictor, 1);
  if (predictor !== 1 && predictor !== 2) throw new TiffError("unsupported", `predictor ${predictor}`);
  const reversed = one(T.FillOrder, 1) === 2;
  const tiled = tags.has(T.TileOffsets);
  const tw = tiled ? one(T.TileWidth, 0) : width;
  const th = tiled ? one(T.TileLength, 0) : Math.min(height, one(T.RowsPerStrip, height) || height);
  if (!tw || !th) throw new TiffError("corrupt", "tile size");
  const offsets = tags.get(tiled ? T.TileOffsets : T.StripOffsets) ?? [];
  const counts = tags.get(tiled ? T.TileByteCounts : T.StripByteCounts) ?? [];
  const across = Math.ceil(width / tw);
  const down = Math.ceil(height / th);
  const perPlane = across * down;
  const planes = planar ? spp : 1;
  if (offsets.length < perPlane * planes) throw new TiffError("corrupt", "offsets");

  // JPEG: each strip or tile is a JPEG (with shared tables); the browser decodes it to RGB.
  if (comp === 7) {
    if (!jpeg) throw new TiffError("unsupported", "jpeg");
    const tables = tags.get(T.JPEGTables);
    const out = new Uint8ClampedArray(width * height * 4);
    for (let t = 0; t < perPlane; t++) {
      let chunk = b.subarray(offsets[t]!, offsets[t]! + (counts[t] ?? 0));
      if (tables && tables.length > 4) {
        // Tables (without their end marker) go in front of the strip (without its start marker).
        const tb = Uint8Array.from(tables);
        const joined = new Uint8Array(tb.length - 2 + chunk.length - 2);
        joined.set(tb.subarray(0, tb.length - 2));
        joined.set(chunk.subarray(2), tb.length - 2);
        chunk = joined;
      }
      const img = await jpeg(chunk);
      const ox = (t % across) * tw;
      const oy = Math.floor(t / across) * th;
      for (let y = 0; y < Math.min(img.height, height - oy); y++)
        for (let x = 0; x < Math.min(img.width, width - ox); x++) {
          const s = (y * img.width + x) * 4;
          const d = ((oy + y) * width + ox + x) * 4;
          out[d] = img.data[s]!;
          out[d + 1] = img.data[s + 1]!;
          out[d + 2] = img.data[s + 2]!;
          out[d + 3] = 255;
        }
    }
    return orient({ width, height, data: out }, one(T.Orientation, 1));
  }

  // Samples per chunk row (chunky: all samples; planar: one).
  const chunkSpp = planar ? 1 : spp;
  const rowBytes = Math.ceil((tw * chunkSpp * bits) / 8);
  // Samples scaled to 0–65535: enough for 16-bit sources, half the memory of floats.
  const samples = new Uint16Array(width * height * spp);
  const le = file.littleEndian;
  const maxVal = bits >= 32 ? 1 : (1 << bits) - 1;
  for (let plane = 0; plane < planes; plane++)
    for (let t = 0; t < perPlane; t++) {
      const idx = plane * perPlane + t;
      const raw0 = b.subarray(offsets[idx]!, offsets[idx]! + (counts[idx] ?? b.length - offsets[idx]!));
      const ox = (t % across) * tw;
      const oy = Math.floor(t / across) * th;
      const rowsHere = tiled ? th : Math.min(th, height - oy);
      const expected = rowBytes * rowsHere;
      let data: Uint8Array;
      if (comp === 2 || comp === 3 || comp === 4) {
        const grey = ccitt(raw0, tw, rowsHere, comp, one(T.T4Options, 0), reversed);
        for (let y = 0; y < rowsHere && oy + y < height; y++)
          for (let x = 0; x < tw && ox + x < width; x++) samples[((oy + y) * width + ox + x) * spp] = grey[y * tw + x]! * 257;
        continue;
      }
      const raw = reversed ? raw0.map((v) => BIT_REVERSE[v]!) : raw0;
      if (comp === 1) data = raw;
      else if (comp === 32773) data = packBits(raw, expected);
      else if (comp === 5) data = lzw(raw, expected);
      else {
        try {
          data = unzlibSync(raw);
        } catch {
          throw new TiffError("corrupt", "deflate");
        }
      }
      if (data.length < expected) {
        const padded = new Uint8Array(expected);
        padded.set(data);
        data = padded;
      }
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      for (let y = 0; y < rowsHere; y++) {
        const rowAt = y * rowBytes;
        // Horizontal differencing: each sample adds the one a pixel to its left.
        if (predictor === 2) {
          if (bits === 8) for (let k = chunkSpp; k < tw * chunkSpp; k++) data[rowAt + k] = (data[rowAt + k]! + data[rowAt + k - chunkSpp]!) & 0xff;
          else if (bits === 16)
            for (let k = chunkSpp; k < tw * chunkSpp; k++) dv.setUint16(rowAt + 2 * k, (dv.getUint16(rowAt + 2 * k, le) + dv.getUint16(rowAt + 2 * (k - chunkSpp), le)) & 0xffff, le);
          else if (bits === 32 && format === 1)
            for (let k = chunkSpp; k < tw * chunkSpp; k++) dv.setUint32(rowAt + 4 * k, (dv.getUint32(rowAt + 4 * k, le) + dv.getUint32(rowAt + 4 * (k - chunkSpp), le)) >>> 0, le);
        }
        const iy = oy + y;
        if (iy >= height) continue;
        for (let x = 0; x < tw; x++) {
          const ix = ox + x;
          if (ix >= width) break;
          for (let s = 0; s < chunkSpp; s++) {
            const k = x * chunkSpp + s;
            let v: number;
            if (bits === 8) v = data[rowAt + k]! / 255;
            else if (bits === 16) v = dv.getUint16(rowAt + 2 * k, le) / 65535;
            else if (bits === 32) v = format === 3 ? dv.getFloat32(rowAt + 4 * k, le) : dv.getUint32(rowAt + 4 * k, le) / 4294967295;
            else {
              const bitAt = k * bits;
              const byte = data[rowAt + (bitAt >> 3)]!;
              v = ((byte >> (8 - bits - (bitAt & 7))) & maxVal) / maxVal;
            }
            samples[(iy * width + ix) * spp + (planar ? plane : s)] = Math.round((v > 1 ? 1 : v > 0 ? v : 0) * 65535);
          }
        }
      }
    }
  return orient(toRgba(samples, width, height, spp, page, comp), one(T.Orientation, 1));
}

/** Samples (0–65535) to 8-bit RGBA by photometric interpretation. */
function toRgba(u: Uint16Array, width: number, height: number, spp: number, page: TiffPage, comp: number): Rgba {
  const out = new Uint8ClampedArray(width * height * 4);
  const tags = page.tags;
  const ccittPage = comp === 2 || comp === 3 || comp === 4;
  const pm = ccittPage ? 1 : page.photometric;
  const colour = pm === 2 ? 3 : pm === 5 ? 4 : pm === 6 ? 3 : 1;
  if (pm === 3 && !tags.has(T.ColorMap)) throw new TiffError("corrupt", "colour map");
  if (![0, 1, 2, 3, 5, 6].includes(pm)) throw new TiffError("unsupported", `photometric ${pm}`);
  if (pm === 6 && comp !== 7 && (tags.get(530)?.[0] ?? 2) !== 1) throw new TiffError("unsupported", "subsampled YCbCr");
  const extra = tags.get(T.ExtraSamples) ?? [];
  const alphaAt = spp > colour && (extra[0] === 1 || extra[0] === 2 || (extra.length === 0 && (spp === 2 || spp === 4) && pm !== 5)) ? colour : -1;
  const premultiplied = extra[0] === 1;
  const map = tags.get(T.ColorMap) ?? [];
  const n = 1 << page.bits;
  const to8 = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
  const s = (i: number) => u[i]! / 65535;
  for (let p = 0; p < width * height; p++) {
    const at = p * spp;
    let r: number;
    let g: number;
    let bl: number;
    if (pm === 0 || pm === 1) {
      const v = pm === 0 ? 1 - s(at) : s(at);
      r = g = bl = v;
    } else if (pm === 3) {
      const k = Math.round(s(at) * (n - 1));
      r = (map[k] ?? 0) / 65535;
      g = (map[n + k] ?? 0) / 65535;
      bl = (map[2 * n + k] ?? 0) / 65535;
    } else if (pm === 5) {
      const k = s(at + 3);
      r = (1 - s(at)) * (1 - k);
      g = (1 - s(at + 1)) * (1 - k);
      bl = (1 - s(at + 2)) * (1 - k);
    } else if (pm === 6) {
      const y = s(at) * 255;
      const cb = s(at + 1) * 255 - 128;
      const cr = s(at + 2) * 255 - 128;
      r = (y + 1.402 * cr) / 255;
      g = (y - 0.344136 * cb - 0.714136 * cr) / 255;
      bl = (y + 1.772 * cb) / 255;
    } else {
      r = s(at);
      g = s(at + 1);
      bl = s(at + 2);
    }
    let a = alphaAt >= 0 ? s(at + alphaAt) : 1;
    if (premultiplied && a > 0) {
      r /= a;
      g /= a;
      bl /= a;
    }
    a = Math.min(1, Math.max(0, a));
    out[p * 4] = to8(r);
    out[p * 4 + 1] = to8(g);
    out[p * 4 + 2] = to8(bl);
    out[p * 4 + 3] = to8(a);
  }
  return { width, height, data: out };
}

/** Applies the Orientation tag (1–8) so the picture is upright. */
export function orient(img: Rgba, o: number): Rgba {
  if (o <= 1 || o > 8) return img;
  const { width: w, height: h, data } = img;
  const swap = o >= 5;
  const W = swap ? h : w;
  const H = swap ? w : h;
  const out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      // Where stored pixel (x, y) goes when shown upright.
      let X: number;
      let Y: number;
      switch (o) {
        case 2: [X, Y] = [w - 1 - x, y]; break;
        case 3: [X, Y] = [w - 1 - x, h - 1 - y]; break;
        case 4: [X, Y] = [x, h - 1 - y]; break;
        case 5: [X, Y] = [y, x]; break;
        case 6: [X, Y] = [h - 1 - y, x]; break;
        case 7: [X, Y] = [h - 1 - y, w - 1 - x]; break;
        default: [X, Y] = [y, w - 1 - x]; break;
      }
      out.set(data.subarray((y * w + x) * 4, (y * w + x) * 4 + 4), (Y * W + X) * 4);
    }
  return { width: W, height: H, data: out };
}
