/**
 * Read linear (1D) barcodes from images with our own code: EAN-13, UPC-A, EAN-8 and UPC-E
 * (ISO/IEC 15420), Code 128 (ISO/IEC 15417), Code 39 (ISO/IEC 16388), Interleaved 2 of 5
 * (ISO/IEC 16390) and Codabar.
 * - Scan lines cross the picture at several angles. Each line's brightness is compared with the
 *   middle of its local range, and the crossings (found to a fraction of a pixel) give bar and
 *   space widths.
 * - Every decoder is tried at every bar, in both directions. A read needs quiet zones, its guard or
 *   start and stop patterns, and its check digit where the symbology has one, and two scan lines
 *   must read it the same way.
 */
import { CODE128_PATTERNS, gs1CheckDigit } from "./barcode";
import type { Luma } from "./qr-decode";

export type LinearFormat = "ean13" | "upca" | "ean8" | "upce" | "code128" | "code39" | "itf" | "codabar";

export interface LinearRead {
  format: LinearFormat;
  text: string;
  /** Code 128 that starts with FNC1 (GS1-128); group separators are shown as U+001D. */
  gs1?: boolean;
}

export interface LinearFound extends LinearRead {
  /** Scan lines that read it. */
  lines: number;
  /** One scan across the symbol, first bar to last bar, in image coordinates. */
  from: { x: number; y: number };
  to: { x: number; y: number };
}

interface Hit extends LinearRead {
  /** Index just past the last bar. */
  end: number;
}

/** Bar and space widths: index 0 is the light run before the first bar, so bars are at odd indices. */
interface Runs {
  w: Float64Array;
  /** Prefix sums: sum of w[a..b) is s[b] − s[a]. */
  s: Float64Array;
}

const runsOf = (w: number[] | Float64Array): Runs => {
  const ww = Float64Array.from(w);
  const s = new Float64Array(ww.length + 1);
  for (let k = 0; k < ww.length; k++) s[k + 1] = s[k]! + ww[k]!;
  return { w: ww, s };
};
const total = (r: Runs, i: number, n: number) => r.s[i + n]! - r.s[i]!;

/** How far w[i..i+n) is from `pattern` (in modules, `modules` in all), scaled alike: 0 is exact. */
function misfit(r: Runs, i: number, pattern: readonly number[], modules: number): number {
  const sum = total(r, i, pattern.length);
  const unit = sum / modules;
  let err = 0;
  for (let k = 0; k < pattern.length; k++) err += Math.abs(r.w[i + k]! - pattern[k]! * unit);
  return err / sum;
}

const MAX_MISFIT = 0.38;

// ---------------------------------------------------------------- EAN and UPC

/** Run widths of the L (odd) set, starting with a space; R is the same widths starting with a bar, G is L reversed. */
const EAN_L = ["3211", "2221", "2122", "1411", "1132", "1231", "1114", "1312", "1213", "3112"].map((p) => [...p].map(Number));
const EAN_G = EAN_L.map((p) => [...p].reverse());
/** Parity of the six left digits by first digit (EAN-13); L = odd, G = even. */
const EAN13_PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];
/** UPC-E parity by check digit for number system 0 (E = even, G); number system 1 is the opposite. */
const UPCE_PARITY = ["GGGLLL", "GGLGLL", "GGLLGL", "GGLLLG", "GLGGLL", "GLLGGL", "GLLLGG", "GLGLGL", "GLGLLG", "GLLGLG"];

function eanDigit(r: Runs, i: number, even: boolean, unit: number): { d: number; g: boolean } | null {
  // A digit is seven modules wide; much wider or narrower is not a digit of this symbol.
  const width = total(r, i, 4) / (7 * unit);
  if (width < 0.6 || width > 1.5) return null;
  let best = -1;
  let bestG = false;
  let bestFit = 0.3;
  for (let d = 0; d < 10; d++) {
    const f = misfit(r, i, EAN_L[d]!, 7);
    if (f < bestFit) [best, bestG, bestFit] = [d, false, f];
    if (even) {
      const g = misfit(r, i, EAN_G[d]!, 7);
      if (g < bestFit) [best, bestG, bestFit] = [d, true, g];
    }
  }
  return best < 0 ? null : { d: best, g: bestG };
}

/** Guard runs are one module each (allowing for blur). */
const guardsOk = (r: Runs, unit: number, idx: number[]) => idx.every((k) => r.w[k]! > 0.35 * unit && r.w[k]! < 2.2 * unit);
const quiet = (r: Runs, k: number, min: number) => k <= 0 || k >= r.w.length - 1 || r.w[k]! >= min;

function decodeEan(r: Runs, i: number): Hit | null {
  const n = r.w.length;
  // EAN-13 / UPC-A: guard, 6 digits, middle guard, 6 digits, guard = 59 runs, 95 modules.
  if (i + 59 < n) {
    const unit = total(r, i, 59) / 95;
    if (r.w[i - 1]! >= 3 * unit && r.w[i + 59]! >= 3 * unit && guardsOk(r, unit, [i, i + 1, i + 2, i + 27, i + 28, i + 29, i + 30, i + 31, i + 56, i + 57, i + 58])) {
      let digits = "";
      let parity = "";
      for (let k = 0; k < 6; k++) {
        const got = eanDigit(r, i + 3 + 4 * k, true, unit);
        if (!got) break;
        digits += got.d;
        parity += got.g ? "G" : "L";
      }
      for (let k = 0; k < 6 && digits.length >= 6 + k; k++) {
        const got = eanDigit(r, i + 32 + 4 * k, false, unit);
        if (!got) break;
        digits += got.d;
      }
      const first = EAN13_PARITY.indexOf(parity);
      if (digits.length === 12 && first >= 0) {
        const all = first + digits;
        if (gs1CheckDigit(all.slice(0, 12)) === Number(all[12])) return first === 0 ? { format: "upca", text: all.slice(1), end: i + 59 } : { format: "ean13", text: all, end: i + 59 };
      }
    }
  }
  // EAN-8: guard, 4 digits, middle guard, 4 digits, guard = 43 runs, 67 modules.
  if (i + 43 < n) {
    const unit = total(r, i, 43) / 67;
    if (r.w[i - 1]! >= 5 * unit && r.w[i + 43]! >= 5 * unit && guardsOk(r, unit, [i, i + 1, i + 2, i + 19, i + 20, i + 21, i + 22, i + 23, i + 40, i + 41, i + 42])) {
      let digits = "";
      for (let k = 0; k < 8; k++) {
        const got = eanDigit(r, i + (k < 4 ? 3 + 4 * k : 24 + 4 * (k - 4)), false, unit);
        if (!got || got.g) break;
        digits += got.d;
      }
      if (digits.length === 8 && gs1CheckDigit(digits.slice(0, 7)) === Number(digits[7])) return { format: "ean8", text: digits, end: i + 43 };
    }
  }
  // UPC-E: guard, 6 digits, end guard of six runs = 33 runs, 51 modules.
  if (i + 33 < n) {
    const unit = total(r, i, 33) / 51;
    if (r.w[i - 1]! >= 5 * unit && r.w[i + 33]! >= 5 * unit && guardsOk(r, unit, [i, i + 1, i + 2, i + 27, i + 28, i + 29, i + 30, i + 31, i + 32])) {
      let digits = "";
      let parity = "";
      for (let k = 0; k < 6; k++) {
        const got = eanDigit(r, i + 3 + 4 * k, true, unit);
        if (!got) break;
        digits += got.d;
        parity += got.g ? "G" : "L";
      }
      if (digits.length === 6) {
        const flipped = parity.replace(/./g, (c) => (c === "G" ? "L" : "G"));
        for (const system of [0, 1]) {
          const check = UPCE_PARITY.indexOf(system === 0 ? parity : flipped);
          if (check < 0) continue;
          const upcA = upcEToA(`${system}${digits}`);
          if (gs1CheckDigit(upcA) === check) return { format: "upce", text: `${system}${digits}${check}`, end: i + 33 };
        }
      }
    }
  }
  return null;
}

/** The 11 UPC-A digits (no check digit) a UPC-E number system and six digits stand for. */
export function upcEToA(sevenDigits: string): string {
  const [s, a, b, c, d, e, f] = [...sevenDigits];
  if (f === "0" || f === "1" || f === "2") return `${s}${a}${b}${f}0000${c}${d}${e}`;
  if (f === "3") return `${s}${a}${b}${c}00000${d}${e}`;
  if (f === "4") return `${s}${a}${b}${c}${d}00000${e}`;
  return `${s}${a}${b}${c}${d}${e}0000${f}`;
}

// ---------------------------------------------------------------- Code 128

const C128 = CODE128_PATTERNS.map((p) => [...p].map(Number));
const C128_STOP = C128[106]!;

function code128Symbol(r: Runs, j: number, from: number, to: number): number {
  let best = -1;
  let bestFit = MAX_MISFIT * 0.8;
  for (let v = from; v <= to; v++) {
    const f = misfit(r, j, C128[v]!, 11);
    if (f < bestFit) [best, bestFit] = [v, f];
  }
  return best;
}

/** Symbol values (start first, check and stop removed) to text. */
export function code128Text(values: number[]): { text: string; gs1: boolean } | null {
  let set = values[0] === 103 ? "A" : values[0] === 104 ? "B" : "C";
  let text = "";
  let gs1 = false;
  let shift = false;
  let high = false;
  for (let k = 1; k < values.length; k++) {
    const v = values[k]!;
    const cur = shift ? (set === "A" ? "B" : "A") : set;
    shift = false;
    if (v === 102) {
      if (k === 1) gs1 = true;
      else text += "\u001d";
      continue;
    }
    if (cur === "C") {
      if (v < 100) text += String(v).padStart(2, "0");
      else if (v === 100) set = "B";
      else if (v === 101) set = "A";
      else return null;
      continue;
    }
    if (v < 96) {
      const code = cur === "A" ? (v < 64 ? v + 32 : v - 64) : v + 32;
      text += String.fromCharCode(code + (high ? 128 : 0));
      high = false;
    } else if (v === 98) shift = true;
    else if (v === 99) set = "C";
    else if ((cur === "A" && v === 100) || (cur === "B" && v === 101)) set = cur === "A" ? "B" : "A";
    else if ((cur === "A" && v === 101) || (cur === "B" && v === 100)) high = true;
    // FNC2 and FNC3 (96, 97) carry no text.
  }
  return text ? { text, gs1 } : null;
}

function decodeCode128(r: Runs, i: number): Hit | null {
  const n = r.w.length;
  if (i + 6 + 7 + 6 > n) return null;
  const start = code128Symbol(r, i, 103, 105);
  if (start < 0) return null;
  const unit = total(r, i, 6) / 11;
  if (!quiet(r, i - 1, 5 * unit)) return null;
  const values = [start];
  let j = i + 6;
  for (;;) {
    if (j + 7 >= n) return null;
    if (misfit(r, j, C128_STOP, 13) < MAX_MISFIT * 0.8 && quiet(r, j + 7, (5 * total(r, j, 7)) / 13)) break;
    // Each symbol is eleven modules: about as wide as the one before it.
    const ratio = total(r, j, 6) / total(r, j - 6, 6);
    if (ratio < 0.7 || ratio > 1.43) return null;
    const v = code128Symbol(r, j, 0, 102);
    if (v < 0 || values.length > 120) return null;
    values.push(v);
    j += 6;
  }
  if (values.length < 3) return null;
  const check = values.pop()!;
  let sum = values[0]!;
  for (let k = 1; k < values.length; k++) sum += values[k]! * k;
  if (sum % 103 !== check) return null;
  const decoded = code128Text(values);
  return decoded && { format: "code128", text: decoded.text, ...(decoded.gs1 ? { gs1: true } : {}), end: j + 7 };
}

// ---------------------------------------------------------------- narrow/wide symbologies

/**
 * Wide elements of w[j..j+n): the `wide` widest, trying each allowed count and keeping the one
 * that separates best. Returns a bit pattern (first element highest) and the narrow width.
 */
function narrowWide(r: Runs, j: number, n: number, counts: readonly number[]): { bits: number; narrow: number; ratio: number } | null {
  const vals = Array.from(r.w.subarray(j, j + n));
  const sorted = [...vals].sort((a, b) => b - a);
  let best: { bits: number; narrow: number; ratio: number } | null = null;
  for (const c of counts) {
    const ratio = sorted[c - 1]! / sorted[c]!;
    if (ratio < 1.35 || (best && ratio <= best.ratio)) continue;
    const cut = (sorted[c - 1]! + sorted[c]!) / 2;
    let bits = 0;
    for (const v of vals) bits = (bits << 1) | (v > cut ? 1 : 0);
    const narrows = vals.filter((v) => v <= cut);
    best = { bits, narrow: narrows.reduce((a, b) => a + b, 0) / narrows.length, ratio };
  }
  return best;
}

const C39_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%";
// prettier-ignore
const C39_BITS = [
  0x034, 0x121, 0x061, 0x160, 0x031, 0x130, 0x070, 0x025, 0x124, 0x064, 0x109, 0x049, 0x148, 0x019, 0x118, 0x058, 0x00d, 0x10c, 0x04c, 0x01c,
  0x103, 0x043, 0x142, 0x013, 0x112, 0x052, 0x007, 0x106, 0x046, 0x016, 0x181, 0x0c1, 0x1c0, 0x091, 0x190, 0x0d0, 0x085, 0x184, 0x0c4, 0x0a8,
  0x0a2, 0x08a, 0x02a,
];
const C39_STAR = 0x094;

function decodeCode39(r: Runs, i: number): Hit | null {
  const n = r.w.length;
  const first = i + 9 < n ? narrowWide(r, i, 9, [3]) : null;
  if (!first || first.bits !== C39_STAR || !quiet(r, i - 1, 5 * first.narrow)) return null;
  let text = "";
  let j = i + 10;
  for (;;) {
    if (j + 9 >= n || r.w[j - 1]! > 5 * first.narrow) return null;
    const c = narrowWide(r, j, 9, [3]);
    if (!c) return null;
    if (c.bits === C39_STAR) {
      if (!text || !quiet(r, j + 9, 5 * c.narrow)) return null;
      return { format: "code39", text, end: j + 9 };
    }
    const k = C39_BITS.indexOf(c.bits);
    if (k < 0 || text.length > 80) return null;
    text += C39_CHARS[k];
    j += 10;
  }
}

/** Interleaved 2 of 5 digits: wide elements of five (first element highest bit). */
const ITF_BITS = [0b00110, 0b10001, 0b01001, 0b11000, 0b00101, 0b10100, 0b01100, 0b00011, 0b10010, 0b01010];

function decodeItf(r: Runs, i: number): Hit | null {
  const n = r.w.length;
  if (i + 4 + 10 + 3 >= n) return null;
  const startW = Array.from(r.w.subarray(i, i + 4));
  const narrow = startW.reduce((a, b) => a + b, 0) / 4;
  if (startW.some((v) => v > 1.6 * narrow || v < 0.5 * narrow) || !quiet(r, i - 1, 6 * narrow)) return null;
  let text = "";
  let j = i + 4;
  for (;;) {
    if (j + 3 >= n) return null;
    // Stop: wide bar, narrow space, narrow bar, then quiet.
    const [a, b, c] = [r.w[j]!, r.w[j + 1]!, r.w[j + 2]!];
    if (text.length >= 6 && a > 1.6 * Math.max(b, c) && quiet(r, j + 3, 6 * narrow) && Math.max(b, c) < 1.7 * narrow) return { format: "itf", text, end: j + 3 };
    if (j + 10 >= n || text.length > 80) return null;
    const bars = runsOf([r.w[j]!, r.w[j + 2]!, r.w[j + 4]!, r.w[j + 6]!, r.w[j + 8]!]);
    const spaces = runsOf([r.w[j + 1]!, r.w[j + 3]!, r.w[j + 5]!, r.w[j + 7]!, r.w[j + 9]!]);
    const x = narrowWide(bars, 0, 5, [2]);
    const y = narrowWide(spaces, 0, 5, [2]);
    if (!x || !y) return null;
    const d1 = ITF_BITS.indexOf(x.bits);
    const d2 = ITF_BITS.indexOf(y.bits);
    if (d1 < 0 || d2 < 0) return null;
    text += `${d1}${d2}`;
    j += 10;
  }
}

const CODABAR_CHARS = "0123456789-$:/.+ABCD";
// prettier-ignore
const CODABAR_BITS = [0x003, 0x006, 0x009, 0x060, 0x012, 0x042, 0x021, 0x024, 0x030, 0x048, 0x00c, 0x018, 0x045, 0x051, 0x054, 0x015, 0x01a, 0x029, 0x00b, 0x00e];

function codabarChar(r: Runs, j: number): { ch: string; narrow: number } | null {
  const c = narrowWide(r, j, 7, [2, 3]);
  if (!c) return null;
  const k = CODABAR_BITS.indexOf(c.bits);
  return k < 0 ? null : { ch: CODABAR_CHARS[k]!, narrow: c.narrow };
}

function decodeCodabar(r: Runs, i: number): Hit | null {
  const n = r.w.length;
  if (i + 8 * 3 >= n) return null;
  const start = codabarChar(r, i);
  if (!start || !"ABCD".includes(start.ch) || !quiet(r, i - 1, 5 * start.narrow)) return null;
  let text = "";
  let j = i + 8;
  for (;;) {
    if (j + 7 >= n || r.w[j - 1]! > 4 * start.narrow || text.length > 80) return null;
    const c = codabarChar(r, j);
    if (!c) return null;
    if ("ABCD".includes(c.ch)) {
      if (!text || !quiet(r, j + 7, 5 * c.narrow)) return null;
      return { format: "codabar", text, end: j + 7 };
    }
    text += c.ch;
    j += 8;
  }
}

const DECODERS = [decodeEan, decodeCode128, decodeCode39, decodeItf, decodeCodabar];
/**
 * Scan lines that must agree. A check digit catches most misreads, but across thousands of tries
 * on a noisy line one can slip through; a real symbol is crossed by many lines.
 */
const MIN_LINES = 2;

/** All symbols found along one row of widths (bars at odd indices), in this direction only. */
export function decodeRuns(widths: number[] | Float64Array): (Hit & { start: number })[] {
  const r = runsOf(widths);
  const out: (Hit & { start: number })[] = [];
  for (let i = 1; i < r.w.length - 1; i += 2) {
    for (const dec of DECODERS) {
      const hit = dec(r, i);
      if (hit) {
        out.push({ ...hit, start: i });
        i = hit.end - 1 + ((hit.end - 1) % 2 === 0 ? 0 : -1);
        break;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- scanning the picture

/** Brightness along a line, one sample per pixel (bilinear). */
function profile(l: Luma, x0: number, y0: number, dx: number, dy: number, n: number): Float32Array {
  const out = new Float32Array(n);
  const { width: w, height: h, data } = l;
  for (let k = 0; k < n; k++) {
    const x = Math.min(w - 1.001, Math.max(0, x0 + dx * k));
    const y = Math.min(h - 1.001, Math.max(0, y0 + dy * k));
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const p = iy * w + ix;
    const top = data[p]! * (1 - fx) + data[p + 1]! * fx;
    const bottom = data[p + w]! * (1 - fx) + data[p + w + 1]! * fx;
    out[k] = top * (1 - fy) + bottom * fy;
  }
  return out;
}

/** Widths of the light and dark runs along a profile, against the middle of the local range. */
function widthsOf(p: Float32Array): { widths: number[]; edges: number[] } {
  const n = p.length;
  const block = Math.max(4, Math.round(n / 64));
  const blocks = Math.ceil(n / block);
  const bmin = new Float32Array(blocks).fill(255);
  const bmax = new Float32Array(blocks);
  for (let k = 0; k < n; k++) {
    const b = Math.floor(k / block);
    if (p[k]! < bmin[b]!) bmin[b] = p[k]!;
    if (p[k]! > bmax[b]!) bmax[b] = p[k]!;
  }
  const t = new Float32Array(n);
  const flat = new Uint8Array(n);
  for (let b = 0; b < blocks; b++) {
    let lo = 255;
    let hi = 0;
    for (let c = Math.max(0, b - 3); c <= Math.min(blocks - 1, b + 3); c++) {
      if (bmin[c]! < lo) lo = bmin[c]!;
      if (bmax[c]! > hi) hi = bmax[c]!;
    }
    for (let k = b * block; k < Math.min(n, (b + 1) * block); k++) {
      t[k] = (lo + hi) / 2;
      flat[k] = hi - lo < 24 ? 1 : 0;
    }
  }
  const dark = (k: number) => !flat[k] && p[k]! < t[k]!;
  // Edges where the profile crosses its threshold, to a fraction of a sample.
  const edges: number[] = [0];
  let state = false;
  for (let k = 0; k < n; k++) {
    const d = dark(k);
    if (d === state) continue;
    const a = p[k - 1]! - t[k - 1]!;
    const b = p[k]! - t[k]!;
    const frac = k > 0 && a !== b && !flat[k] && !flat[k - 1] ? Math.min(1, Math.max(0, a / (a - b))) : 0.5;
    edges.push(k - 1 + frac + 0.5);
    state = d;
  }
  if (state) edges.push(n);
  edges.push(n);
  const widths: number[] = [];
  for (let k = 1; k < edges.length; k++) widths.push(edges[k]! - edges[k - 1]!);
  return { widths, edges };
}

/** Where bars stand at one angle: the scan direction (across the bars) and the part of the picture. */
interface Lead {
  deg: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Angles across which the picture has many parallel edges, as bars give: a histogram of edge
 * directions (Sobel), for the whole picture and for each of 3×3 tiles, so a small barcode leads in
 * its own tile. Returns the scan direction for each peak.
 */
function barAngles(l: Luma): Lead[] {
  // Edges are measured at full resolution (fine bars vanish when a picture is shrunk), on a grid
  // of at most about 640 points across.
  const { width: w, height: h, data } = l;
  if (w < 16 || h < 16) return [];
  const k = Math.max(1, Math.ceil(Math.max(w, h) / 640));
  const T = 3;
  const hist = Array.from({ length: T * T + 1 }, () => new Float64Array(180));
  for (let y = 1; y < h - 1; y += k)
    for (let x = 1; x < w - 1; x += k) {
      const at = (dx: number, dy: number) => data[(y + dy) * w + x + dx]!;
      const gx = at(1, -1) + 2 * at(1, 0) + at(1, 1) - at(-1, -1) - 2 * at(-1, 0) - at(-1, 1);
      const gy = at(-1, 1) + 2 * at(0, 1) + at(1, 1) - at(-1, -1) - 2 * at(0, -1) - at(1, -1);
      const m = Math.hypot(gx, gy);
      if (m < 60) continue;
      const bin = Math.floor(((Math.atan2(gy, gx) * 180) / Math.PI + 360) % 180);
      hist[Math.min(T - 1, Math.floor((y * T) / h)) * T + Math.min(T - 1, Math.floor((x * T) / w))]![bin]! += m;
      hist[T * T]![bin]! += m;
    }
  const leads: Lead[] = [];
  hist.forEach((hst, t) => {
    let sum = 0;
    for (const v of hst) sum += v;
    if (sum <= 0) return;
    const near = (b: number) => {
      let s = 0;
      for (let d = -3; d <= 3; d++) s += hst[(b + d + 180) % 180]!;
      return s;
    };
    let best = 0;
    let bestMass = 0;
    for (let b = 0; b < 180; b++) {
      const m = near(b);
      if (m > bestMass) [best, bestMass] = [b, m];
    }
    // Bars put much of a region's edge strength into one direction.
    if (bestMass / sum < 0.3) return;
    // Refine to a fraction of a degree: the weighted mean around the peak.
    let num = 0;
    for (let d = -3; d <= 3; d++) num += d * hst[(best + d + 180) % 180]!;
    const deg = best + 0.5 + num / bestMass;
    const whole = t === T * T;
    const tx = t % T;
    const ty = Math.floor(t / T);
    leads.push(whole ? { deg, x0: 0, y0: 0, x1: w, y1: h } : { deg, x0: (tx * w) / T, y0: (ty * h) / T, x1: ((tx + 1) * w) / T, y1: ((ty + 1) * h) / T });
  });
  return leads;
}

/** Fixed scan angles in degrees, after the ones the edges suggest: across, along, then the diagonals and between. */
const ANGLES = [0, 90, 45, 135, 22.5, 67.5, 112.5, 157.5];

/** Finds the linear barcodes in a picture, most often read first. */
export function decodeLinear(l: Luma, opts: { lines?: number } = {}): LinearFound[] {
  const { width: w, height: h } = l;
  const perAngle = opts.lines ?? 40;
  const found = new Map<string, LinearFound>();
  const cx = w / 2;
  const cy = h / 2;
  /** Scans the line along angle `deg` at distance `off` from the picture's centre. */
  const scan = (deg: number, off: number) => {
    const a = (deg * Math.PI) / 180;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    const px = cx - dy * off;
    const py = cy + dx * off;
    // Clip the infinite line to the picture.
    let t0 = -Infinity;
    let t1 = Infinity;
    for (const [p, d, max] of [
      [px, dx, w - 1],
      [py, dy, h - 1],
    ] as const) {
      if (Math.abs(d) < 1e-9) {
        if (p < 0 || p > max) t0 = Infinity;
        continue;
      }
      const ta = (0 - p) / d;
      const tb = (max - p) / d;
      t0 = Math.max(t0, Math.min(ta, tb));
      t1 = Math.min(t1, Math.max(ta, tb));
    }
    const len = Math.floor(t1 - t0);
    if (!(len >= 40)) return;
    const x0 = px + dx * t0;
    const y0 = py + dy * t0;
    const { widths, edges } = widthsOf(profile(l, x0, y0, dx, dy, len));
    for (const reverse of [false, true]) {
      const ws = reverse ? [...widths].reverse() : widths;
      for (const hit of decodeRuns(ws)) {
        const key = `${hit.format}\u0000${hit.text}`;
        const prev = found.get(key);
        if (prev) {
          prev.lines++;
          continue;
        }
        // Positions along the line of the first and last bar.
        const k0 = reverse ? widths.length - hit.end : hit.start;
        const k1 = reverse ? widths.length - hit.start : hit.end;
        const at = (t: number) => ({ x: x0 + dx * t, y: y0 + dy * t });
        found.set(key, { format: hit.format, text: hit.text, ...(hit.gs1 ? { gs1: true } : {}), lines: 1, from: at(edges[k0]!), to: at(edges[k1]!) });
      }
    }
  };
  /** Distance of a point from the centre, across lines at angle `deg`. */
  const across = (deg: number, x: number, y: number) => {
    const a = (deg * Math.PI) / 180;
    return -Math.sin(a) * (x - cx) + Math.cos(a) * (y - cy);
  };
  // First at the angles the edges suggest, densely over the region that suggests each.
  for (const lead of barAngles(l)) {
    const ends = [
      [lead.x0, lead.y0],
      [lead.x1, lead.y0],
      [lead.x0, lead.y1],
      [lead.x1, lead.y1],
    ].map(([x, y]) => across(lead.deg, x!, y!));
    const lo = Math.min(...ends);
    const hi = Math.max(...ends);
    const step = Math.max(2, (hi - lo) / perAngle);
    for (let off = lo + step / 2; off < hi; off += step) scan(lead.deg, off);
  }
  // Then at fixed angles over the whole picture; the in-between ones only while nothing is found.
  ANGLES.forEach((deg, n) => {
    if (n >= 4 && found.size) return;
    const a = (deg * Math.PI) / 180;
    const reach = Math.abs(w * Math.sin(a)) / 2 + Math.abs(h * Math.cos(a)) / 2;
    for (let li = 0; li < perAngle; li++) scan(deg, -reach + ((li + 0.5) * 2 * reach) / perAngle);
  });
  return [...found.values()].filter((f) => f.lines >= MIN_LINES).sort((a, b) => b.lines - a.lines);
}
