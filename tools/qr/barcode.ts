/**
 * Linear barcodes (unit-tested): EAN-13, UPC-A and Code 128, encoded in our
 * own code from the published symbol tables (ISO/IEC 15420 and 15417), and
 * drawn as SVG or onto a canvas with the human-readable text below.
 */

export type BarcodeKind = "ean13" | "upca" | "code128";

export type BarcodeErrorCode = "empty" | "digits_only" | "wrong_length" | "bad_check_digit" | "unsupported_character" | "too_long";

export class BarcodeError extends Error {
  constructor(
    readonly code: BarcodeErrorCode,
    readonly detail: { expected?: string; found?: string; char?: string; lengths?: string; more?: string } = {},
  ) {
    super(code);
    this.name = "BarcodeError";
  }
}

/** A run of modules: `bar` dark or light, `width` in modules, `long` for EAN/UPC guard bars that drop below the text line. */
export interface Run {
  bar: boolean;
  width: number;
  long?: boolean;
}

/** Text drawn under the bars, at a module offset from the start of the symbol (quiet zone excluded). */
export interface TextPart {
  text: string;
  /** Centre of the text, in modules from the left edge of the first bar. */
  centre: number;
  /** Small digit outside the bars (UPC-A first and last). */
  small?: boolean;
}

export interface Barcode {
  kind: BarcodeKind;
  runs: Run[];
  /** Total width of the bars in modules. */
  modules: number;
  /** Quiet zone in modules: left and right. */
  quiet: [number, number];
  text: TextPart[];
  /** The full data encoded, check digit included. */
  value: string;
}

// ── EAN-13 / UPC-A ─────────────────────────────────────────────────────────

/** Left-hand odd parity (set A) patterns; set C (right) is their complement and set B (even) is set C reversed. */
const EAN_L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const EAN_R = EAN_L.map((p) => p.replace(/./g, (b) => (b === "0" ? "1" : "0")));
const EAN_G = EAN_R.map((p) => p.split("").reverse().join(""));
/** Parity of the six left digits for each leading digit: L = odd, G = even. */
const EAN_PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];

/** GS1 check digit of 12 (EAN-13) or 11 (UPC-A) digits: weights 3 and 1 from the right. */
export function gs1CheckDigit(digits: string): number {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    const fromRight = digits.length - i;
    sum += Number(digits[i]) * (fromRight % 2 === 1 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

/** Validate and complete GS1 digits: `n` digits without the check digit or `n + 1` with it. */
function gs1Digits(input: string, n: number): string {
  const s = input.replace(/[\s-]/g, "");
  if (!s) throw new BarcodeError("empty");
  if (!/^\d+$/.test(s)) throw new BarcodeError("digits_only");
  if (s.length !== n && s.length !== n + 1) throw new BarcodeError("wrong_length", { lengths: String(n), more: String(n + 1) });
  const check = String(gs1CheckDigit(s.slice(0, n)));
  if (s.length === n + 1 && s[n] !== check) throw new BarcodeError("bad_check_digit", { expected: check, found: s[n] });
  return s.slice(0, n) + check;
}

function bitsToRuns(bits: string, longAt: (i: number) => boolean): Run[] {
  const runs: Run[] = [];
  for (let i = 0; i < bits.length; i++) {
    const bar = bits[i] === "1";
    const long = bar && longAt(i);
    const last = runs[runs.length - 1];
    if (last && last.bar === bar && !!last.long === long) last.width++;
    else runs.push(long ? { bar, width: 1, long } : { bar, width: 1 });
  }
  return runs;
}

function ean13Bits(d: string): string {
  const parity = EAN_PARITY[Number(d[0])]!;
  let bits = "101";
  for (let i = 1; i <= 6; i++) bits += (parity[i - 1] === "L" ? EAN_L : EAN_G)[Number(d[i])];
  bits += "01010";
  for (let i = 7; i <= 12; i++) bits += EAN_R[Number(d[i])];
  return bits + "101";
}

const isGuard = (i: number) => i < 3 || (i >= 45 && i < 50) || i >= 92;

export function encodeEan13(input: string): Barcode {
  const d = gs1Digits(input, 12);
  const bits = ean13Bits(d);
  return {
    kind: "ean13",
    runs: bitsToRuns(bits, isGuard),
    modules: 95,
    quiet: [11, 7],
    value: d,
    text: [
      { text: d[0]!, centre: -6 },
      { text: d.slice(1, 7), centre: 3 + 21 },
      { text: d.slice(7), centre: 50 + 21 },
    ],
  };
}

export function encodeUpcA(input: string): Barcode {
  const d = gs1Digits(input, 11);
  const bits = ean13Bits(`0${d}`);
  // UPC-A also extends the bars of its first and last digits.
  const long = (i: number) => isGuard(i) || (i >= 3 && i < 10) || (i >= 85 && i < 92);
  return {
    kind: "upca",
    runs: bitsToRuns(bits, long),
    modules: 95,
    quiet: [9, 9],
    value: d,
    text: [
      { text: d[0]!, centre: -5, small: true },
      { text: d.slice(1, 6), centre: 10 + 17.5 },
      { text: d.slice(6, 11), centre: 50 + 17.5 },
      { text: d[11]!, centre: 100, small: true },
    ],
  };
}

// ── Code 128 ───────────────────────────────────────────────────────────────

/** Bar/space widths of symbol values 0–105, then the stop pattern (ISO/IEC 15417 table 1). */
export const CODE128_PATTERNS = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
  "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
];

const CODE_C = 99;
const CODE_B = 100;
const CODE_A = 101;
const START = { A: 103, B: 104, C: 105 } as const;
const STOP = 106;
/** Longest input we accept; beyond this scanners struggle and labels get impractically wide. */
export const CODE128_MAX = 80;

type CodeSet = "A" | "B" | "C";

const inA = (c: number) => c < 96;
const inB = (c: number) => c >= 32 && c < 128;
const isDigit = (c: number) => c >= 48 && c <= 57;

function digitRun(codes: number[], i: number): number {
  let n = 0;
  while (i + n < codes.length && isDigit(codes[i + n]!)) n++;
  return n;
}

/** The set for characters after a switch, preferring B unless a control character comes first. */
function setFor(codes: number[], i: number): "A" | "B" {
  for (let j = i; j < codes.length; j++) {
    if (!inB(codes[j]!)) return "A";
    if (!inA(codes[j]!)) return "B";
  }
  return "B";
}

/**
 * Symbol values for `text` (ASCII 0–127), start and check included, stop excluded.
 * Digit runs use set C (two digits a symbol) when that is shorter: 4 or more at the start or end,
 * 6 or more in the middle; otherwise set B, or A for control characters.
 */
export function code128Values(text: string): number[] {
  if (!text) throw new BarcodeError("empty");
  const codes: number[] = [];
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if (c > 127) throw new BarcodeError("unsupported_character", { char: ch });
    codes.push(c);
  }
  if (codes.length > CODE128_MAX) throw new BarcodeError("too_long", { lengths: String(CODE128_MAX) });

  const values: number[] = [];
  let set: CodeSet;
  let i = 0;
  const first = digitRun(codes, 0);
  if (first >= 4 || (first === codes.length && first % 2 === 0)) set = "C";
  else set = setFor(codes, 0);
  values.push(START[set]);

  while (i < codes.length) {
    if (set === "C") {
      if (digitRun(codes, i) >= 2) {
        values.push((codes[i]! - 48) * 10 + (codes[i + 1]! - 48));
        i += 2;
        continue;
      }
      set = setFor(codes, i);
      values.push(set === "A" ? CODE_A : CODE_B);
      continue;
    }
    const run = digitRun(codes, i);
    const atEnd = i + run === codes.length;
    if (run >= 6 || (run >= 4 && atEnd)) {
      // An odd run keeps its first digit in the current set so the rest pairs up.
      if (run % 2 === 1) {
        values.push(codes[i]! - 32);
        i++;
      }
      values.push(CODE_C);
      set = "C";
      continue;
    }
    const c = codes[i]!;
    if (set === "A" && !inA(c)) {
      set = "B";
      values.push(CODE_B);
    } else if (set === "B" && !inB(c)) {
      set = "A";
      values.push(CODE_A);
    }
    values.push(c < 32 ? c + 64 : c - 32);
    i++;
  }
  let sum = values[0]!;
  for (let k = 1; k < values.length; k++) sum += values[k]! * k;
  values.push(sum % 103);
  return values;
}

export function encodeCode128(text: string): Barcode {
  const values = [...code128Values(text), STOP];
  const runs: Run[] = [];
  for (const v of values) {
    const p = CODE128_PATTERNS[v]!;
    for (let k = 0; k < p.length; k++) runs.push({ bar: k % 2 === 0, width: Number(p[k]) });
  }
  const modules = runs.reduce((a, r) => a + r.width, 0);
  // Show control characters as visible symbols.
  const shown = text.replace(/[\x00-\x1f\x7f]/g, "·");
  return { kind: "code128", runs, modules, quiet: [10, 10], value: text, text: [{ text: shown, centre: modules / 2 }] };
}

export function encodeBarcode(kind: BarcodeKind, input: string): Barcode {
  if (kind === "ean13") return encodeEan13(input);
  if (kind === "upca") return encodeUpcA(input);
  return encodeCode128(input);
}

// ── Drawing ────────────────────────────────────────────────────────────────

export interface BarcodeStyle {
  /** Pixels per module. */
  moduleWidth: number;
  /** Height of the bars in pixels (text excluded). */
  height: number;
  showText: boolean;
  foreground: string;
  background: string;
}

export interface BarcodeLayout {
  width: number;
  height: number;
  /** Bars: x, width, height (from the top margin). */
  bars: { x: number; w: number; h: number }[];
  texts: { text: string; x: number; y: number; size: number }[];
  top: number;
}

/** Pixel layout shared by the SVG and canvas renderers, so both look the same. */
export function layoutBarcode(b: Barcode, s: BarcodeStyle): BarcodeLayout {
  const m = s.moduleWidth;
  const fontSize = Math.max(8, Math.round(m * (b.kind === "code128" ? 9 : 10)));
  const top = Math.round(m * 4);
  const textGap = s.showText ? Math.round(fontSize * 0.25) : 0;
  const textBand = s.showText ? fontSize + textGap : 0;
  const guardExtra = s.showText && b.kind !== "code128" ? Math.round(fontSize * 0.6) : 0;
  const left = b.quiet[0] * m;
  const width = (b.quiet[0] + b.modules + b.quiet[1]) * m;
  const height = top + s.height + textBand + top;
  const bars: BarcodeLayout["bars"] = [];
  let x = 0;
  for (const r of b.runs) {
    if (r.bar) bars.push({ x: left + x * m, w: r.width * m, h: s.height + (r.long ? guardExtra : 0) });
    x += r.width;
  }
  const texts = s.showText
    ? b.text.map((t) => ({ text: t.text, x: left + t.centre * m, y: top + s.height + textGap + fontSize * 0.85, size: t.small ? Math.round(fontSize * 0.75) : fontSize }))
    : [];
  return { width, height, bars, texts, top };
}

const FONT = "ui-monospace, Menlo, Consolas, 'DejaVu Sans Mono', monospace";
const xmlEscape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function barcodeSvg(b: Barcode, s: BarcodeStyle): string {
  const l = layoutBarcode(b, s);
  const bars = l.bars.map((r) => `M${r.x} ${l.top}h${r.w}v${r.h}h-${r.w}z`).join("");
  const texts = l.texts
    .map((t) => `<text x="${t.x}" y="${t.y}" font-size="${t.size}" text-anchor="middle">${xmlEscape(t.text)}</text>`)
    .join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${l.width}" height="${l.height}" viewBox="0 0 ${l.width} ${l.height}" shape-rendering="crispEdges">` +
    `<rect width="100%" height="100%" fill="${s.background}"/>` +
    `<path fill="${s.foreground}" d="${bars}"/>` +
    (texts ? `<g fill="${s.foreground}" font-family="${FONT.replace(/'/g, "&apos;")}">${texts}</g>` : "") +
    `</svg>`
  );
}

export function drawBarcode(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, b: Barcode, s: BarcodeStyle): void {
  const l = layoutBarcode(b, s);
  ctx.fillStyle = s.background;
  ctx.fillRect(0, 0, l.width, l.height);
  ctx.fillStyle = s.foreground;
  for (const r of l.bars) ctx.fillRect(r.x, l.top, r.w, r.h);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  for (const t of l.texts) {
    ctx.font = `${t.size}px ${FONT}`;
    ctx.fillText(t.text, t.x, t.y);
  }
}
