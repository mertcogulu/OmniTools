/**
 * Read QR codes from images with our own code, following ISO/IEC 18004:
 * - binarize the picture and find the three finder patterns (and the alignment pattern);
 * - sample the grid through a perspective transform;
 * - read the format and version information and undo the mask;
 * - correct errors with Reed–Solomon and parse the data segments.
 * Mirrored and light-on-dark codes are read too. Micro QR and rMQR are not.
 * "QR Code" is a registered trademark of DENSO WAVE INCORPORATED.
 */

export type EcLevel = "L" | "M" | "Q" | "H";

export interface QrDecoded {
  text: string;
  version: number;
  ecLevel: EcLevel;
  /** Codewords corrected by error correction, over all blocks. */
  corrected: number;
  /** ECI and other modes met, for information. */
  eci: number | null;
  /** Part of a structured-append series: [position, total], 1-based. */
  sequence: [number, number] | null;
}

export interface QrFound extends QrDecoded {
  /** Image coordinates of the four corners: top-left, top-right, bottom-right, bottom-left. */
  corners: { x: number; y: number }[];
}

// ---------------------------------------------------------------- Galois field and Reed–Solomon

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]!;
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a]! + LOG[b]!]! : 0);
const div = (a: number, b: number) => (a ? EXP[LOG[a]! + 255 - LOG[b]!]! : 0);
/** α to the power e (any integer). */
const alpha = (e: number) => EXP[((e % 255) + 255) % 255]!;

/**
 * Corrects one block in place (data then error-correction codewords, highest degree first).
 * Returns how many codewords were wrong, or −1 when there are more errors than it can correct.
 */
export function rsCorrect(cw: Uint8Array, ecLen: number): number {
  const n = cw.length;
  const syndromes = (): Uint8Array => {
    const s = new Uint8Array(ecLen);
    for (let j = 0; j < ecLen; j++) {
      let v = 0;
      const a = EXP[j]!;
      for (let k = 0; k < n; k++) v = mul(v, a) ^ cw[k]!;
      s[j] = v;
    }
    return s;
  };
  const S = syndromes();
  if (S.every((v) => v === 0)) return 0;
  // Berlekamp–Massey: the error locator Λ, lowest degree first.
  let C = [1];
  let B = [1];
  let L = 0;
  let m = 1;
  let b = 1;
  for (let i = 0; i < ecLen; i++) {
    let d = S[i]!;
    for (let k = 1; k <= L; k++) d ^= mul(C[k] ?? 0, S[i - k]!);
    if (d === 0) {
      m++;
      continue;
    }
    const coef = div(d, b);
    const next = C.slice();
    while (next.length < B.length + m) next.push(0);
    for (let k = 0; k < B.length; k++) next[k + m]! ^= mul(coef, B[k]!);
    if (2 * L <= i) {
      B = C;
      L = i + 1 - L;
      b = d;
      m = 1;
    } else m++;
    C = next;
  }
  if (2 * L > ecLen) return -1;
  // Chien search: position k holds the coefficient of x^(n−1−k); an error there is a root at α^−(n−1−k).
  const positions: number[] = [];
  for (let k = 0; k < n; k++) {
    const xinv = alpha(-(n - 1 - k));
    let v = 0;
    for (let i = C.length - 1; i >= 0; i--) v = mul(v, xinv) ^ C[i]!;
    if (v === 0) positions.push(k);
  }
  if (positions.length !== L) return -1;
  // Forney (first root α^0): e = X·Ω(X⁻¹) / Λ'(X⁻¹), with Ω = S·Λ mod x^ecLen.
  const omega = new Array<number>(ecLen).fill(0);
  for (let i = 0; i < ecLen; i++) for (let k = 0; k < C.length && k <= i; k++) omega[i]! ^= mul(C[k]!, S[i - k]!);
  for (const k of positions) {
    const p = n - 1 - k;
    const xinv = alpha(-p);
    let om = 0;
    for (let i = ecLen - 1; i >= 0; i--) om = mul(om, xinv) ^ omega[i]!;
    let dl = 0;
    for (let i = 1; i < C.length; i += 2) dl ^= mul(C[i]!, alpha(LOG[xinv]! * (i - 1)));
    if (!dl) return -1;
    cw[k]! ^= mul(alpha(p), div(om, dl));
  }
  return syndromes().every((v) => v === 0) ? L : -1;
}

// ---------------------------------------------------------------- code structure

/** BCH remainder of `value` shifted left by `degree`, modulo `poly`. */
function bchRemainder(value: number, poly: number, degree: number): number {
  let r = value << degree;
  for (let i = 31 - Math.clz32(r); i >= degree; i--) if ((r >>> i) & 1) r ^= poly << (i - degree);
  return r;
}
/** The 32 format words (5 data bits: level and mask), masked as they appear in symbols. */
export const FORMAT_WORDS = Array.from({ length: 32 }, (_, d) => ((d << 10) | bchRemainder(d, 0x537, 10)) ^ 0x5412);
/** Version words for versions 7–40 (index version − 7). */
export const VERSION_WORDS = Array.from({ length: 34 }, (_, i) => ((i + 7) << 12) | bchRemainder(i + 7, 0x1f25, 12));
/** Level from the format's two level bits. */
const LEVEL_BITS: EcLevel[] = ["M", "L", "H", "Q"];

/** Centres of the alignment patterns along each axis. */
export function alignmentPositions(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const size = 17 + 4 * version;
  const step = version === 32 ? 26 : Math.floor((version * 4 + count * 2 + 1) / (count * 2 - 2)) * 2;
  const out = new Array<number>(count);
  out[0] = 6;
  for (let i = count - 1, pos = size - 7; i >= 1; i--, pos -= step) out[i] = pos;
  return out;
}

/**
 * Error-correction blocks per version (1–40) and level (L, M, Q, H): codewords of error correction
 * per block, then the count and data codewords of the first group and of the second group.
 */
// prettier-ignore
const EC_BLOCKS: number[][] = [
  [7,1,19,0,0, 10,1,16,0,0, 13,1,13,0,0, 17,1,9,0,0],
  [10,1,34,0,0, 16,1,28,0,0, 22,1,22,0,0, 28,1,16,0,0],
  [15,1,55,0,0, 26,1,44,0,0, 18,2,17,0,0, 22,2,13,0,0],
  [20,1,80,0,0, 18,2,32,0,0, 26,2,24,0,0, 16,4,9,0,0],
  [26,1,108,0,0, 24,2,43,0,0, 18,2,15,2,16, 22,2,11,2,12],
  [18,2,68,0,0, 16,4,27,0,0, 24,4,19,0,0, 28,4,15,0,0],
  [20,2,78,0,0, 18,4,31,0,0, 18,2,14,4,15, 26,4,13,1,14],
  [24,2,97,0,0, 22,2,38,2,39, 22,4,18,2,19, 26,4,14,2,15],
  [30,2,116,0,0, 22,3,36,2,37, 20,4,16,4,17, 24,4,12,4,13],
  [18,2,68,2,69, 26,4,43,1,44, 24,6,19,2,20, 28,6,15,2,16],
  [20,4,81,0,0, 30,1,50,4,51, 28,4,22,4,23, 24,3,12,8,13],
  [24,2,92,2,93, 22,6,36,2,37, 26,4,20,6,21, 28,7,14,4,15],
  [26,4,107,0,0, 22,8,37,1,38, 24,8,20,4,21, 22,12,11,4,12],
  [30,3,115,1,116, 24,4,40,5,41, 20,11,16,5,17, 24,11,12,5,13],
  [22,5,87,1,88, 24,5,41,5,42, 30,5,24,7,25, 24,11,12,7,13],
  [24,5,98,1,99, 28,7,45,3,46, 24,15,19,2,20, 30,3,15,13,16],
  [28,1,107,5,108, 28,10,46,1,47, 28,1,22,15,23, 28,2,14,17,15],
  [30,5,120,1,121, 26,9,43,4,44, 28,17,22,1,23, 28,2,14,19,15],
  [28,3,113,4,114, 26,3,44,11,45, 26,17,21,4,22, 26,9,13,16,14],
  [28,3,107,5,108, 26,3,41,13,42, 30,15,24,5,25, 28,15,15,10,16],
  [28,4,116,4,117, 26,17,42,0,0, 28,17,22,6,23, 30,19,16,6,17],
  [28,2,111,7,112, 28,17,46,0,0, 30,7,24,16,25, 24,34,13,0,0],
  [30,4,121,5,122, 28,4,47,14,48, 30,11,24,14,25, 30,16,15,14,16],
  [30,6,117,4,118, 28,6,45,14,46, 30,11,24,16,25, 30,30,16,2,17],
  [26,8,106,4,107, 28,8,47,13,48, 30,7,24,22,25, 30,22,15,13,16],
  [28,10,114,2,115, 28,19,46,4,47, 28,28,22,6,23, 30,33,16,4,17],
  [30,8,122,4,123, 28,22,45,3,46, 30,8,23,26,24, 30,12,15,28,16],
  [30,3,117,10,118, 28,3,45,23,46, 30,4,24,31,25, 30,11,15,31,16],
  [30,7,116,7,117, 28,21,45,7,46, 30,1,23,37,24, 30,19,15,26,16],
  [30,5,115,10,116, 28,19,47,10,48, 30,15,24,25,25, 30,23,15,25,16],
  [30,13,115,3,116, 28,2,46,29,47, 30,42,24,1,25, 30,23,15,28,16],
  [30,17,115,0,0, 28,10,46,23,47, 30,10,24,35,25, 30,19,15,35,16],
  [30,17,115,1,116, 28,14,46,21,47, 30,29,24,19,25, 30,11,15,46,16],
  [30,13,115,6,116, 28,14,46,23,47, 30,44,24,7,25, 30,59,16,1,17],
  [30,12,121,7,122, 28,12,47,26,48, 30,39,24,14,25, 30,22,15,41,16],
  [30,6,121,14,122, 28,6,47,34,48, 30,46,24,10,25, 30,2,15,64,16],
  [30,17,122,4,123, 28,29,46,14,47, 30,49,24,10,25, 30,24,15,46,16],
  [30,4,122,18,123, 28,13,46,32,47, 30,48,24,14,25, 30,42,15,32,16],
  [30,20,117,4,118, 28,40,47,7,48, 30,43,24,22,25, 30,10,15,67,16],
  [30,19,118,6,119, 28,18,47,31,48, 30,34,24,34,25, 30,20,15,61,16],
];
const LEVEL_INDEX: Record<EcLevel, number> = { L: 0, M: 1, Q: 2, H: 3 };

export function ecBlocks(version: number, level: EcLevel) {
  const row = EC_BLOCKS[version - 1]!;
  const at = LEVEL_INDEX[level] * 5;
  const [ec, n1, d1, n2, d2] = row.slice(at, at + 5) as [number, number, number, number, number];
  return { ec, groups: [...Array<number>(n1).fill(d1), ...Array<number>(n2).fill(d2)] };
}

/** Modules that are not data: finders, separators, format and version areas, timing, alignment. */
export function functionModules(version: number): Uint8Array {
  const size = 17 + 4 * version;
  const f = new Uint8Array(size * size);
  const rect = (x: number, y: number, w: number, h: number) => {
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) f[yy * size + xx] = 1;
  };
  rect(0, 0, 9, 9);
  rect(size - 8, 0, 8, 9);
  rect(0, size - 8, 9, 8);
  rect(6, 9, 1, size - 17);
  rect(9, 6, size - 17, 1);
  const pos = alignmentPositions(version);
  for (let i = 0; i < pos.length; i++)
    for (let j = 0; j < pos.length; j++) {
      if ((i === 0 && (j === 0 || j === pos.length - 1)) || (i === pos.length - 1 && j === 0)) continue;
      rect(pos[i]! - 2, pos[j]! - 2, 5, 5);
    }
  if (version >= 7) {
    rect(size - 11, 0, 3, 6);
    rect(0, size - 11, 6, 3);
  }
  return f;
}

/** Codewords a version holds (data and error correction together). */
export function totalCodewords(version: number): number {
  const f = functionModules(version);
  let data = 0;
  for (const v of f) if (!v) data++;
  return Math.floor(data / 8);
}

const MASKS: ((row: number, col: number) => boolean)[] = [
  (i, j) => (i + j) % 2 === 0,
  (i) => i % 2 === 0,
  (_, j) => j % 3 === 0,
  (i, j) => (i + j) % 3 === 0,
  (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0,
  (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0,
  (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0,
  (i, j) => (((i + j) % 2) + ((i * j) % 3)) % 2 === 0,
];

const hamming = (a: number, b: number) => {
  let x = a ^ b;
  let n = 0;
  while (x) {
    x &= x - 1;
    n++;
  }
  return n;
};

/** A dark-module lookup: column x, row y. */
export type Grid = (x: number, y: number) => boolean;

function readFormat(get: Grid, size: number): { level: EcLevel; mask: number } | null {
  const bit = (x: number, y: number, v: number) => (v << 1) | (get(x, y) ? 1 : 0);
  let a = 0;
  for (let i = 0; i < 6; i++) a = bit(i, 8, a);
  a = bit(7, 8, a);
  a = bit(8, 8, a);
  a = bit(8, 7, a);
  for (let j = 5; j >= 0; j--) a = bit(8, j, a);
  let b = 0;
  for (let j = size - 1; j >= size - 7; j--) b = bit(8, j, b);
  for (let i = size - 8; i < size; i++) b = bit(i, 8, b);
  let best = -1;
  let bestDist = 4;
  FORMAT_WORDS.forEach((w, d) => {
    const dist = Math.min(hamming(a, w), hamming(b, w));
    if (dist < bestDist) {
      bestDist = dist;
      best = d;
    }
  });
  return best < 0 ? null : { level: LEVEL_BITS[(best >> 3) & 3]!, mask: best & 7 };
}

function readVersion(get: Grid, size: number): number | null {
  const bit = (x: number, y: number, v: number) => (v << 1) | (get(x, y) ? 1 : 0);
  let a = 0;
  for (let j = 5; j >= 0; j--) for (let i = size - 9; i >= size - 11; i--) a = bit(i, j, a);
  let b = 0;
  for (let i = 5; i >= 0; i--) for (let j = size - 9; j >= size - 11; j--) b = bit(i, j, b);
  let best = -1;
  let bestDist = 4;
  VERSION_WORDS.forEach((w, i) => {
    const dist = Math.min(hamming(a, w), hamming(b, w));
    if (dist < bestDist) {
      bestDist = dist;
      best = i + 7;
    }
  });
  return best < 0 ? null : best;
}

// ---------------------------------------------------------------- data

const ALNUM = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";
/** ECI assignment numbers to TextDecoder labels. */
const ECI_CHARSETS: Record<number, string> = {
  0: "ibm437", 1: "iso-8859-1", 2: "ibm437", 3: "iso-8859-1", 4: "iso-8859-2", 5: "iso-8859-3", 6: "iso-8859-4", 7: "iso-8859-5", 8: "iso-8859-6", 9: "iso-8859-7", 10: "iso-8859-8", 11: "windows-874",
  12: "iso-8859-10", 13: "windows-874", 15: "iso-8859-13", 16: "iso-8859-14", 17: "iso-8859-15", 18: "iso-8859-16", 20: "shift_jis", 21: "windows-1250", 22: "windows-1251", 23: "windows-1252", 24: "windows-1256",
  25: "utf-16be", 26: "utf-8", 27: "utf-8", 28: "big5", 29: "gb18030", 30: "euc-kr", 170: "utf-8",
};

function decodeBytes(bytes: Uint8Array, charset: string | null): string {
  if (charset) {
    try {
      return new TextDecoder(charset).decode(bytes);
    } catch {
      // An encoding the browser lacks: fall through to guessing.
    }
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("iso-8859-1").decode(bytes);
  }
}

class Bits {
  private at = 0;
  private readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }
  get left() {
    return this.bytes.length * 8 - this.at;
  }
  read(n: number): number {
    if (n > this.left) throw new Error("bits");
    let v = 0;
    for (let i = 0; i < n; i++, this.at++) v = (v << 1) | ((this.bytes[this.at >>> 3]! >>> (7 - (this.at & 7))) & 1);
    return v;
  }
}

/** Parses the data codewords into text: numeric, alphanumeric, byte and kanji segments, ECI. */
export function parseSegments(data: Uint8Array, version: number): Pick<QrDecoded, "text" | "eci" | "sequence"> {
  const bits = new Bits(data);
  const size = version <= 9 ? 0 : version <= 26 ? 1 : 2;
  const parts: string[] = [];
  let charset: string | null = null;
  let eci: number | null = null;
  let sequence: [number, number] | null = null;
  let fnc1 = false;
  while (bits.left >= 4) {
    const mode = bits.read(4);
    if (mode === 0) break;
    if (mode === 1) {
      let n = bits.read([10, 12, 14][size]!);
      let s = "";
      while (n >= 3) {
        const v = bits.read(10);
        if (v > 999) throw new Error("numeric");
        s += String(v).padStart(3, "0");
        n -= 3;
      }
      if (n === 2) {
        const v = bits.read(7);
        if (v > 99) throw new Error("numeric");
        s += String(v).padStart(2, "0");
      } else if (n === 1) {
        const v = bits.read(4);
        if (v > 9) throw new Error("numeric");
        s += String(v);
      }
      parts.push(s);
    } else if (mode === 2) {
      let n = bits.read([9, 11, 13][size]!);
      let s = "";
      while (n >= 2) {
        const v = bits.read(11);
        if (v >= 45 * 45) throw new Error("alphanumeric");
        s += ALNUM[Math.floor(v / 45)]! + ALNUM[v % 45]!;
        n -= 2;
      }
      if (n === 1) {
        const v = bits.read(6);
        if (v >= 45) throw new Error("alphanumeric");
        s += ALNUM[v]!;
      }
      // In GS1 mode, % stands for the group separator and %% for a percent sign.
      parts.push(fnc1 ? s.replace(/%%|%/g, (m) => (m === "%%" ? "%" : "\u001d")) : s);
    } else if (mode === 4) {
      const n = bits.read([8, 16, 16][size]!);
      const bytes = new Uint8Array(n);
      for (let i = 0; i < n; i++) bytes[i] = bits.read(8);
      parts.push(decodeBytes(bytes, charset));
    } else if (mode === 8) {
      const n = bits.read([8, 10, 12][size]!);
      const bytes = new Uint8Array(n * 2);
      for (let i = 0; i < n; i++) {
        const v = bits.read(13);
        let c = (Math.floor(v / 0xc0) << 8) | v % 0xc0;
        c += c < 0x1f00 ? 0x8140 : 0xc140;
        bytes[i * 2] = c >> 8;
        bytes[i * 2 + 1] = c & 0xff;
      }
      parts.push(new TextDecoder("shift_jis").decode(bytes));
    } else if (mode === 7) {
      const first = bits.read(8);
      const value = (first & 0x80) === 0 ? first : (first & 0xc0) === 0x80 ? ((first & 0x3f) << 8) | bits.read(8) : ((first & 0x1f) << 16) | bits.read(16);
      eci = value;
      charset = ECI_CHARSETS[value] ?? null;
    } else if (mode === 3) {
      const v = bits.read(16);
      sequence = [((v >> 12) & 15) + 1, ((v >> 8) & 15) + 1];
    } else if (mode === 5) {
      fnc1 = true;
    } else if (mode === 9) {
      bits.read(8);
      fnc1 = true;
    } else throw new Error(`mode ${mode}`);
  }
  return { text: parts.join(""), eci, sequence };
}

/** Decodes a sampled symbol. `get` reads module (x, y); returns null when it can't be read. */
export function decodeGrid(get: Grid, size: number): QrDecoded | null {
  const version = (size - 17) / 4;
  if (!Number.isInteger(version) || version < 1 || version > 40) return null;
  const format = readFormat(get, size);
  if (!format) return null;
  if (version >= 7) {
    const read = readVersion(get, size);
    if (read !== null && read !== version) return null;
  }
  const fm = functionModules(version);
  const mask = MASKS[format.mask]!;
  const total = totalCodewords(version);
  const raw = new Uint8Array(total);
  let count = 0;
  let bitsRead = 0;
  let byte = 0;
  let up = true;
  for (let x = size - 1; x > 0; x -= 2) {
    if (x === 6) x--;
    for (let k = 0; k < size; k++) {
      const y = up ? size - 1 - k : k;
      for (let c = 0; c < 2; c++) {
        const xx = x - c;
        if (fm[y * size + xx]) continue;
        byte = (byte << 1) | (get(xx, y) !== mask(y, xx) ? 1 : 0);
        if (++bitsRead === 8) {
          if (count < total) raw[count++] = byte;
          bitsRead = 0;
          byte = 0;
        }
      }
    }
    up = !up;
  }
  // Undo the interleaving, correct each block, join the data.
  const { ec, groups } = ecBlocks(version, format.level);
  const blocks = groups.map((d) => new Uint8Array(d + ec));
  let at = 0;
  const longest = Math.max(...groups);
  for (let i = 0; i < longest; i++) for (let k = 0; k < blocks.length; k++) if (i < groups[k]!) blocks[k]![i] = raw[at++]!;
  for (let i = 0; i < ec; i++) for (let k = 0; k < blocks.length; k++) blocks[k]![groups[k]! + i] = raw[at++]!;
  let corrected = 0;
  for (const b of blocks) {
    const n = rsCorrect(b, ec);
    if (n < 0) return null;
    corrected += n;
  }
  const data = new Uint8Array(groups.reduce((s, d) => s + d, 0));
  let p = 0;
  blocks.forEach((b, k) => {
    data.set(b.subarray(0, groups[k]), p);
    p += groups[k]!;
  });
  try {
    return { ...parseSegments(data, version), version, ecLevel: format.level, corrected };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- finding the symbol

export interface Luma {
  width: number;
  height: number;
  /** One byte per pixel, 0 black to 255 white. */
  data: Uint8Array;
}

/** RGBA pixels (composited on white) to luminance. */
export function toLuma(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): Luma {
  const data = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < data.length; i++, p += 4) {
    const a = rgba[p + 3]!;
    const l = (rgba[p]! * 77 + rgba[p + 1]! * 150 + rgba[p + 2]! * 29) >> 8;
    data[i] = a === 255 ? l : Math.round((l * a + 255 * (255 - a)) / 255);
  }
  return { width, height, data };
}

/** Local thresholds over 8×8 blocks, each from the 5×5 blocks around it (dark = 1). */
function binarizeLocal({ width: w, height: h, data }: Luma): Uint8Array {
  const out = new Uint8Array(w * h);
  const bw = Math.ceil(w / 8);
  const bh = Math.ceil(h / 8);
  const black = new Float64Array(bw * bh);
  for (let by = 0; by < bh; by++)
    for (let bx = 0; bx < bw; bx++) {
      let min = 255;
      let max = 0;
      let sum = 0;
      let n = 0;
      for (let y = by * 8; y < Math.min(h, by * 8 + 8); y++)
        for (let x = bx * 8; x < Math.min(w, bx * 8 + 8); x++) {
          const v = data[y * w + x]!;
          sum += v;
          n++;
          if (v < min) min = v;
          if (v > max) max = v;
        }
      let avg = sum / n;
      if (max - min <= 24) {
        // A flat block: call it light, unless its neighbours say the area is dark.
        avg = min / 2;
        if (by > 0 && bx > 0) {
          const near = (black[(by - 1) * bw + bx]! + 2 * black[by * bw + bx - 1]! + black[(by - 1) * bw + bx - 1]!) / 4;
          if (min < near) avg = near;
        }
      }
      black[by * bw + bx] = avg;
    }
  for (let by = 0; by < bh; by++)
    for (let bx = 0; bx < bw; bx++) {
      const cx = Math.min(Math.max(bx, 2), Math.max(2, bw - 3));
      const cy = Math.min(Math.max(by, 2), Math.max(2, bh - 3));
      let sum = 0;
      let n = 0;
      for (let y = cy - 2; y <= cy + 2; y++) for (let x = cx - 2; x <= cx + 2; x++) if (x >= 0 && y >= 0 && x < bw && y < bh) {
          sum += black[y * bw + x]!;
          n++;
        }
      const t = sum / n;
      for (let y = by * 8; y < Math.min(h, by * 8 + 8); y++) for (let x = bx * 8; x < Math.min(w, bx * 8 + 8); x++) out[y * w + x] = data[y * w + x]! <= t ? 1 : 0;
    }
  return out;
}

/** One threshold for the whole picture (Otsu), for clean, evenly lit codes. */
function binarizeGlobal({ data }: Luma): Uint8Array {
  const hist = new Float64Array(256);
  for (const v of data) hist[v]!++;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i]!;
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let t = 127;
  for (let i = 0; i < 256; i++) {
    wB += hist[i]!;
    if (!wB) continue;
    const wF = data.length - wB;
    if (!wF) break;
    sumB += i * hist[i]!;
    const between = wB * wF * (sumB / wB - (sum - sumB) / wF) ** 2;
    if (between > best) {
      best = between;
      t = i;
    }
  }
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) out[i] = data[i]! <= t ? 1 : 0;
  return out;
}

interface Finder {
  x: number;
  y: number;
  size: number;
  count: number;
}

function findFinders(bin: Uint8Array, w: number, h: number): Finder[] {
  const dark = (x: number, y: number) => bin[y * w + x] === 1;
  const centers: Finder[] = [];
  const cross = (s: number[], tolerance = 0.5) => {
    const total = s[0]! + s[1]! + s[2]! + s[3]! + s[4]!;
    if (total < 7 || s.some((v) => v === 0)) return false;
    const m = total / 7;
    const v = m * tolerance;
    return Math.abs(m - s[0]!) < v && Math.abs(m - s[1]!) < v && Math.abs(3 * m - s[2]!) < 3 * v && Math.abs(m - s[3]!) < v && Math.abs(m - s[4]!) < v;
  };
  /** Runs through (x, y) along (dx, dy): dark centre, light, dark on each side. */
  const along = (x: number, y: number, dx: number, dy: number, max: number): { center: number; total: number } | null => {
    const s = [0, 0, 0, 0, 0];
    const inside = (k: number) => x + dx * k >= 0 && y + dy * k >= 0 && x + dx * k < w && y + dy * k < h;
    const d = (k: number) => dark(x + dx * k, y + dy * k);
    let k = 0;
    while (inside(k) && d(k)) {
      s[2]!++;
      k--;
    }
    if (!inside(k)) return null;
    while (inside(k) && !d(k) && s[1]! <= max) {
      s[1]!++;
      k--;
    }
    if (!inside(k) || s[1]! > max) return null;
    while (inside(k) && d(k) && s[0]! <= max) {
      s[0]!++;
      k--;
    }
    if (s[0]! > max) return null;
    k = 1;
    while (inside(k) && d(k)) {
      s[2]!++;
      k++;
    }
    if (!inside(k)) return null;
    while (inside(k) && !d(k) && s[3]! <= max) {
      s[3]!++;
      k++;
    }
    if (!inside(k) || s[3]! > max) return null;
    while (inside(k) && d(k) && s[4]! <= max) {
      s[4]!++;
      k++;
    }
    if (s[4]! > max) return null;
    if (!cross(s, 0.75)) return null;
    return { center: k - s[4]! - s[3]! - s[2]! / 2, total: s.reduce((a, b) => a + b, 0) };
  };
  const consider = (s: number[], y: number, end: number) => {
    const total = s.reduce((a, b) => a + b, 0);
    const cx = Math.floor(end - s[4]! - s[3]! - s[2]! / 2);
    const vert = along(cx, y, 0, 1, s[2]! * 1.5);
    if (!vert) return false;
    // Centres are in continuous coordinates: pixel i covers [i, i + 1).
    const yc = y + vert.center;
    const cy = Math.floor(yc);
    if (5 * Math.abs(vert.total - total) >= 2 * total) return false;
    const hor = along(cx, cy, 1, 0, s[2]! * 1.5);
    if (!hor) return false;
    const x = cx + hor.center;
    const diag = along(Math.floor(x), cy, 1, 1, s[2]! * 2);
    if (!diag) return false;
    const size = (hor.total + vert.total) / 14;
    const yy = yc;
    const xx = x;
    for (const c of centers)
      if (Math.abs(yy - c.y) <= size && Math.abs(xx - c.x) <= size && (Math.abs(size - c.size) <= 1 || Math.abs(size - c.size) <= c.size)) {
        const n = c.count + 1;
        c.x = (c.x * c.count + xx) / n;
        c.y = (c.y * c.count + yy) / n;
        c.size = (c.size * c.count + size) / n;
        c.count = n;
        return true;
      }
    centers.push({ x: xx, y: yy, size, count: 1 });
    return true;
  };
  const skip = Math.max(1, Math.floor((3 * h) / (4 * 177)));
  for (let y = skip - 1; y < h; y += skip) {
    const s = [0, 0, 0, 0, 0];
    let state = 0;
    for (let x = 0; x < w; x++) {
      if (dark(x, y)) {
        if (state & 1) state++;
        s[state]!++;
      } else if (!(state & 1)) {
        if (state === 4) {
          if (cross(s) && consider(s, y, x)) {
            s.fill(0);
            state = 0;
          } else {
            s.splice(0, 5, s[2]!, s[3]!, s[4]!, 1, 0);
            state = 3;
          }
        } else s[++state]!++;
      } else s[state]!++;
    }
    if (state === 4 && cross(s)) consider(s, y, w);
  }
  return centers;
}

/** Candidate (top-left, top-right, bottom-left) triples, most plausible first. */
function triples(found: Finder[]): [Finder, Finder, Finder][] {
  const confirmed = found.filter((f) => f.count >= 2);
  const pool = (confirmed.length >= 3 ? confirmed : found).sort((a, b) => b.count - a.count).slice(0, 12);
  const out: { t: [Finder, Finder, Finder]; score: number }[] = [];
  const d = (a: Finder, b: Finder) => Math.hypot(a.x - b.x, a.y - b.y);
  for (let i = 0; i < pool.length; i++)
    for (let j = i + 1; j < pool.length; j++)
      for (let k = j + 1; k < pool.length; k++) {
        const p = [pool[i]!, pool[j]!, pool[k]!];
        const sizes = p.map((f) => f.size);
        if (Math.max(...sizes) > 1.6 * Math.min(...sizes)) continue;
        // The corner opposite the longest side is the top-left.
        const sides = [d(p[1]!, p[2]!), d(p[0]!, p[2]!), d(p[0]!, p[1]!)];
        const c = sides.indexOf(Math.max(...sides));
        const tl = p[c]!;
        let [tr, bl] = p.filter((_, n) => n !== c) as [Finder, Finder];
        if ((tr.x - tl.x) * (bl.y - tl.y) - (tr.y - tl.y) * (bl.x - tl.x) < 0) [tr, bl] = [bl, tr];
        const a = d(tl, tr);
        const b = d(tl, bl);
        const hyp = sides[c]!;
        const ms = (sizes[0]! + sizes[1]! + sizes[2]!) / 3;
        if (Math.min(a, b) / ms < 12) continue;
        const score = Math.abs(a - b) / Math.max(a, b) + Math.abs(hyp * hyp - a * a - b * b) / (hyp * hyp) + (Math.max(...sizes) - Math.min(...sizes)) / ms;
        out.push({ t: [tl, tr, bl], score });
      }
  return out.sort((x, y) => x.score - y.score).map((o) => o.t);
}

/**
 * Places that look like an alignment pattern (dark centre, light ring) around where it should be,
 * nearest first. Perspective moves it away from that guess, so several are worth trying.
 */
function findAlignments(bin: Uint8Array, w: number, h: number, ex: number, ey: number, ms: number, reach: number): { x: number; y: number }[] {
  const dark = (x: number, y: number) => bin[y * w + x] === 1;
  const r = Math.ceil(reach * ms);
  const x0 = Math.max(0, Math.floor(ex - r));
  const x1 = Math.min(w - 1, Math.ceil(ex + r));
  const y0 = Math.max(0, Math.floor(ey - r));
  const y1 = Math.min(h - 1, Math.ceil(ey + r));
  if (x1 - x0 < 3 * ms || y1 - y0 < 3 * ms) return [];
  const near = (v: number) => Math.abs(v - ms) < ms * 0.6;
  const found: { x: number; y: number; count: number }[] = [];
  for (let y = y0; y <= y1; y++) {
    const runs: { dark: boolean; start: number; len: number }[] = [];
    for (let x = x0; x <= x1; x++) {
      const v = dark(x, y);
      if (runs.length && runs[runs.length - 1]!.dark === v) runs[runs.length - 1]!.len++;
      else runs.push({ dark: v, start: x, len: 1 });
    }
    for (let i = 1; i + 1 < runs.length; i++) {
      const [a, b, c] = [runs[i - 1]!, runs[i]!, runs[i + 1]!];
      if (!b.dark || !near(a.len) || !near(b.len) || !near(c.len)) continue;
      const cx = Math.floor(b.start + b.len / 2);
      // Vertically: the same light, dark, light runs.
      let up = 0;
      let k = y;
      while (k >= 0 && dark(cx, k)) {
      up++;
      k--;
    }
      let lightUp = 0;
      while (k >= 0 && !dark(cx, k) && lightUp <= 2 * ms) {
      lightUp++;
      k--;
    }
      let down = 0;
      k = y + 1;
      while (k < h && dark(cx, k)) {
      down++;
      k++;
    }
      let lightDown = 0;
      while (k < h && !dark(cx, k) && lightDown <= 2 * ms) {
      lightDown++;
      k++;
    }
      if (!near(up + down) || !near(lightUp) || !near(lightDown)) continue;
      // The dark run covers pixels y − up + 1 … y + down.
      const cy = y + 1 + (down - up) / 2;
      const x = b.start + b.len / 2;
      const same = found.find((f) => Math.abs(f.x - x) <= ms && Math.abs(f.y - cy) <= ms);
      if (same) {
        same.x = (same.x * same.count + x) / (same.count + 1);
        same.y = (same.y * same.count + cy) / (same.count + 1);
        same.count++;
      } else found.push({ x, y: cy, count: 1 });
    }
  }
  const dist = (f: { x: number; y: number }) => Math.hypot(f.x - ex, f.y - ey);
  // Seen on two rows or more first; then single sightings.
  const confirmed = found.filter((f) => f.count >= 2).sort((a, b) => dist(a) - dist(b));
  const single = found.filter((f) => f.count < 2).sort((a, b) => dist(a) - dist(b));
  return [...confirmed, ...single];
}

/** The homography taking four source points to four destination points. */
function homography(src: number[][], dst: number[][]): (x: number, y: number) => [number, number] {
  const a: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i]!;
    const [X, Y] = dst[i]!;
    a.push([x!, y!, 1, 0, 0, 0, -x! * X!, -y! * X!, X!]);
    a.push([0, 0, 0, x!, y!, 1, -x! * Y!, -y! * Y!, Y!]);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(a[r]![c]!) > Math.abs(a[p]![c]!)) p = r;
    [a[c], a[p]] = [a[p]!, a[c]!];
    const pivot = a[c]![c]!;
    if (Math.abs(pivot) < 1e-12) return () => [NaN, NaN];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = a[r]![c]! / pivot;
      for (let k = c; k < 9; k++) a[r]![k]! -= f * a[c]![k]!;
    }
  }
  const h = a.map((row, i) => row[8]! / row[i]!);
  return (x, y) => {
    const z = h[6]! * x + h[7]! * y + 1;
    return [(h[0]! * x + h[1]! * y + h[2]!) / z, (h[3]! * x + h[4]! * y + h[5]!) / z];
  };
}

function tryFinders(bin: Uint8Array, w: number, h: number, [tl, tr, bl]: [Finder, Finder, Finder]): QrFound | null {
  const ms = (tl.size + tr.size + bl.size) / 3;
  const across = (Math.hypot(tr.x - tl.x, tr.y - tl.y) + Math.hypot(bl.x - tl.x, bl.y - tl.y)) / 2;
  let estimate = Math.round(across / ms) + 7;
  estimate += [1, 0, -1, 2][estimate & 3]!;
  const sizes = [estimate, estimate - 4, estimate + 4, estimate - 8, estimate + 8].filter((s) => s >= 21 && s <= 177);
  const tried = new Set<number>();
  while (sizes.length) {
    const size = sizes.shift()!;
    if (tried.has(size)) continue;
    tried.add(size);
    const version = (size - 17) / 4;
    const corner = { x: tr.x - tl.x + bl.x, y: tr.y - tl.y + bl.y };
    const options: ({ x: number; y: number } | null)[] = [null];
    if (version >= 2) {
      const f = 1 - 3 / (size - 7);
      const ex = tl.x + f * (corner.x - tl.x);
      const ey = tl.y + f * (corner.y - tl.y);
      options.unshift(...findAlignments(bin, w, h, ex, ey, across / (size - 7), 12).slice(0, 6));
    }
    let grid: Uint8Array | null = null;
    for (const a of options) {
      const sampled = sample(size, a ? a : corner, a ? size - 6.5 : size - 3.5);
      if (!sampled) continue;
      grid = sampled.grid;
      const read = (g: Grid) => decodeGrid(g, size);
      const result = read((x, y) => sampled.grid[y * size + x] === 1) ?? read((x, y) => sampled.grid[x * size + y] === 1);
      if (result) {
        const corners = [
          [0, 0],
          [size, 0],
          [size, size],
          [0, size],
        ].map(([x, y]) => {
          const [px, py] = sampled.map(x!, y!);
          return { x: px, y: py };
        });
        return { ...result, corners };
      }
    }
    // The version information names the size when the estimate was off.
    if (version >= 7 && grid) {
      const g = grid;
      const v = readVersion((x, y) => g[y * size + x] === 1, size) ?? readVersion((x, y) => g[x * size + y] === 1, size);
      if (v) sizes.unshift(17 + 4 * v);
    }
  }
  return null;

  /** The grid sampled through the perspective the finders and this bottom-right point give. */
  function sample(size: number, br: { x: number; y: number }, brModule: number) {
    const map = homography(
      [
        [3.5, 3.5],
        [size - 3.5, 3.5],
        [brModule, brModule],
        [3.5, size - 3.5],
      ],
      [
        [tl.x, tl.y],
        [tr.x, tr.y],
        [br.x, br.y],
        [bl.x, bl.y],
      ],
    );
    const grid = new Uint8Array(size * size);
    let outside = 0;
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const [px, py] = map(x + 0.5, y + 0.5);
        const ix = Math.floor(px);
        const iy = Math.floor(py);
        if (ix >= 0 && iy >= 0 && ix < w && iy < h) grid[y * size + x] = bin[iy * w + ix]!;
        else outside++;
      }
    // Much of the grid off the picture: this size doesn't fit these finders.
    return outside > size ? null : { grid, map };
  }
}

/** Finds and decodes one QR code in the picture; null when there is none it can read. */
export function decodeLuma(luma: Luma): QrFound | null {
  const { width: w, height: h } = luma;
  for (const binarize of [binarizeLocal, binarizeGlobal]) {
    const bin = binarize(luma);
    for (const invert of [false, true]) {
      if (invert) for (let i = 0; i < bin.length; i++) bin[i] = bin[i] ? 0 : 1;
      const candidates = triples(findFinders(bin, w, h)).slice(0, 8);
      for (const t of candidates) {
        const found = tryFinders(bin, w, h, t);
        if (found) return found;
      }
    }
  }
  return null;
}

/** Halves (or more) a large picture by averaging, so finding stays quick. */
export function shrink(luma: Luma, maxPixels: number): { luma: Luma; scale: number } {
  const k = Math.ceil(Math.sqrt((luma.width * luma.height) / maxPixels));
  if (k <= 1) return { luma, scale: 1 };
  const w = Math.floor(luma.width / k);
  const h = Math.floor(luma.height / k);
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let yy = 0; yy < k; yy++) for (let xx = 0; xx < k; xx++) s += luma.data[(y * k + yy) * luma.width + x * k + xx]!;
      data[y * w + x] = Math.round(s / (k * k));
    }
  return { luma: { width: w, height: h, data }, scale: k };
}

/** Reads the picture at full size when it is small enough, else shrunk, then at full size again. */
export function decodeQr(luma: Luma): QrFound | null {
  const big = luma.width * luma.height > 4_000_000;
  if (big) {
    const { luma: small, scale } = shrink(luma, 2_000_000);
    const found = decodeLuma(small);
    if (found) return { ...found, corners: found.corners.map((c) => ({ x: c.x * scale, y: c.y * scale })) };
  }
  return luma.width * luma.height <= 16_000_000 ? decodeLuma(luma) : null;
}
