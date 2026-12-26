/**
 * Resistor colour code (IEC 60062:2016), unit-tested. Reads 3- to 6-band codes into a value,
 * tolerance and temperature coefficient, and writes a value back as bands. Values are in ohms.
 */

export const BAND_COLORS = ["black", "brown", "red", "orange", "yellow", "green", "blue", "violet", "grey", "white", "gold", "silver", "pink"] as const;
export type BandColor = (typeof BAND_COLORS)[number];

interface ColorCode {
  digit?: number;
  /** Power of ten of the multiplier band. */
  exp?: number;
  /** Tolerance in percent, with its IEC letter. */
  tol?: number;
  tolLetter?: string;
  /** Temperature coefficient in ppm/K, with its IEC letter. */
  tcr?: number;
  tcrLetter?: string;
  /** Drawing colour. */
  hex: string;
}

export const CODES: Record<BandColor, ColorCode> = {
  black: { digit: 0, exp: 0, tcr: 250, tcrLetter: "U", hex: "#000000" },
  brown: { digit: 1, exp: 1, tol: 1, tolLetter: "F", tcr: 100, tcrLetter: "S", hex: "#7b3f00" },
  red: { digit: 2, exp: 2, tol: 2, tolLetter: "G", tcr: 50, tcrLetter: "R", hex: "#e00000" },
  orange: { digit: 3, exp: 3, tol: 0.05, tolLetter: "W", tcr: 15, tcrLetter: "P", hex: "#ff8000" },
  yellow: { digit: 4, exp: 4, tol: 0.02, tolLetter: "P", tcr: 25, tcrLetter: "Q", hex: "#ffe600" },
  green: { digit: 5, exp: 5, tol: 0.5, tolLetter: "D", tcr: 20, tcrLetter: "Z", hex: "#00a650" },
  blue: { digit: 6, exp: 6, tol: 0.25, tolLetter: "C", tcr: 10, tcrLetter: "Z", hex: "#0057e7" },
  violet: { digit: 7, exp: 7, tol: 0.1, tolLetter: "B", tcr: 5, tcrLetter: "M", hex: "#8b2be2" },
  grey: { digit: 8, exp: 8, tol: 0.01, tolLetter: "L", tcr: 1, tcrLetter: "K", hex: "#8c8c8c" },
  white: { digit: 9, exp: 9, hex: "#ffffff" },
  gold: { exp: -1, tol: 5, tolLetter: "J", hex: "#c9a227" },
  silver: { exp: -2, tol: 10, tolLetter: "K", hex: "#c0c0c0" },
  pink: { exp: -3, hex: "#ff8fb1" },
};

/** Colours each kind of band can have, in the order pickers list them. */
export const DIGIT_COLORS = BAND_COLORS.filter((c) => CODES[c].digit !== undefined);
export const MULTIPLIER_COLORS: BandColor[] = ["pink", "silver", "gold", ...DIGIT_COLORS];
export const TOLERANCE_COLORS: BandColor[] = (["silver", "gold", "red", "brown", "green", "blue", "violet", "orange", "yellow", "grey"] as const).slice();
export const TCR_COLORS: BandColor[] = ["black", "brown", "red", "yellow", "green", "orange", "blue", "violet", "grey"];

export type BandCount = 3 | 4 | 5 | 6;
export type BandRole = "digit" | "multiplier" | "tolerance" | "tcr";

/** What each band of an n-band code stands for. */
export function bandRoles(count: BandCount): BandRole[] {
  const digits: BandRole[] = Array(count >= 5 ? 3 : 2).fill("digit");
  return [...digits, "multiplier", ...(count >= 4 ? (["tolerance"] as BandRole[]) : []), ...(count === 6 ? (["tcr"] as BandRole[]) : [])];
}

export function colorsFor(role: BandRole): BandColor[] {
  return role === "digit" ? DIGIT_COLORS : role === "multiplier" ? MULTIPLIER_COLORS : role === "tolerance" ? TOLERANCE_COLORS : TCR_COLORS;
}

/** The tolerance of a code without a tolerance band. */
export const NO_BAND_TOLERANCE = 20;

const tidy = (x: number) => Number(x.toPrecision(12));

export interface Reading {
  ohms: number;
  tolerance: number;
  toleranceLetter: string;
  min: number;
  max: number;
  tcr?: number;
}

/** Reads bands (left to right, the tolerance band last); null if a band can't be in its place. */
export function readBands(bands: readonly BandColor[]): Reading | null {
  if (bands.length < 3 || bands.length > 6) return null;
  const roles = bandRoles(bands.length as BandCount);
  let digits = "";
  let exp = 0;
  let tolerance = NO_BAND_TOLERANCE;
  let toleranceLetter = "M";
  let tcr: number | undefined;
  for (let i = 0; i < roles.length; i++) {
    const code = CODES[bands[i]!];
    if (!code) return null;
    const role = roles[i]!;
    if (role === "digit") {
      if (code.digit === undefined) return null;
      digits += code.digit;
    } else if (role === "multiplier") {
      if (code.exp === undefined) return null;
      exp = code.exp;
    } else if (role === "tolerance") {
      if (code.tol === undefined) return null;
      tolerance = code.tol;
      toleranceLetter = code.tolLetter!;
    } else {
      if (code.tcr === undefined) return null;
      tcr = code.tcr;
    }
  }
  // Decimal text keeps 47 × 10⁻¹ exactly 4.7.
  const ohms = Number(`${Number(digits)}e${exp}`);
  return { ohms, tolerance, toleranceLetter, min: tidy(ohms * (1 - tolerance / 100)), max: tidy(ohms * (1 + tolerance / 100)), tcr };
}

export type Coding = { bands: BandColor[] } | { error: "invalid" } | { error: "too_many_digits"; digits: number } | { error: "too_small" } | { error: "too_large" };

/** Significant digits of a value, from 1 up to 12. */
export function significantDigits(ohms: number): number {
  const [mantissa] = tidy(ohms).toExponential(11).split("e");
  return mantissa!.replace(".", "").replace(/0+$/, "").length || 1;
}

/**
 * The bands for a value: 2 significant digits for 3 and 4 bands, 3 for 5 and 6. A zero-ohm
 * link is one black band. `tolerance` and `tcr` pick the colours of those bands.
 */
export function valueToBands(ohms: number, count: BandCount, tolerance: BandColor = "gold", tcr: BandColor = "brown"): Coding {
  if (!Number.isFinite(ohms) || ohms < 0) return { error: "invalid" };
  if (ohms === 0) return { bands: ["black"] };
  const n = count >= 5 ? 3 : 2;
  const value = tidy(ohms);
  const sig = significantDigits(value);
  if (sig > n) return { error: "too_many_digits", digits: sig };
  const top = Math.floor(Math.log10(value) + 1e-12);
  const exp = top - n + 1;
  if (exp < -3) return { error: "too_small" };
  if (exp > 9) return { error: "too_large" };
  const digits = String(Math.round(Number(`${value}e${-exp}`))).padStart(n, "0");
  const bands = [...digits].map((d) => DIGIT_COLORS[Number(d)]!);
  bands.push(MULTIPLIER_COLORS.find((c) => CODES[c].exp === exp)!);
  if (count >= 4) bands.push(tolerance);
  if (count === 6) bands.push(tcr);
  return { bands };
}

const RKM: [number, string][] = [
  [1e12, "T"],
  [1e9, "G"],
  [1e6, "M"],
  [1e3, "K"],
  [1, "R"],
];

/** The IEC 60062 letter-and-digit code: R47, 4R7, 470R, 4K7, 47K, 1M0. */
export function rkmCode(ohms: number): string {
  if (!(ohms >= 0) || !Number.isFinite(ohms)) return "";
  if (ohms === 0) return "0R";
  const [scale, letter] = RKM.find(([s]) => tidy(ohms) >= s) ?? RKM[RKM.length - 1]!;
  const text = String(tidy(ohms / scale));
  if (text.startsWith("0.")) return letter + text.slice(2);
  if (text.includes(".")) return text.replace(".", letter);
  return text.length === 1 ? `${text}${letter}0` : text + letter;
}

/** IEC 60063 series for one decade, as integers of 2 (E6–E24) or 3 (E48, E96) digits. */
const E24 = [10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33, 36, 39, 43, 47, 51, 56, 62, 68, 75, 82, 91];
const E96 = Array.from({ length: 96 }, (_, i) => Math.round(100 * 10 ** (i / 96)));
export const SERIES = {
  E6: E24.filter((_, i) => i % 4 === 0),
  E12: E24.filter((_, i) => i % 2 === 0),
  E24,
  E48: E96.filter((_, i) => i % 2 === 0),
  E96,
} as const;
export type SeriesName = keyof typeof SERIES;

/** The standard series a value belongs to, from the coarsest: ["E6", "E12", "E24"] for 4.7 kΩ. */
export function seriesOf(ohms: number): SeriesName[] {
  if (!(ohms > 0) || !Number.isFinite(ohms)) return [];
  const out: SeriesName[] = [];
  for (const name of Object.keys(SERIES) as SeriesName[]) {
    const values = SERIES[name];
    const digits = values[0]! >= 100 ? 3 : 2;
    const top = Math.floor(Math.log10(tidy(ohms)) + 1e-12);
    const scaled = tidy(ohms / 10 ** (top - digits + 1));
    if (Number.isInteger(scaled) && (values as readonly number[]).includes(scaled)) out.push(name);
  }
  return out;
}

/**
 * Whether a value is one resistors are made in: E24 for codes of two digits, E24 or E96 for
 * three (a two-digit value such as 21 is in E96 only as 210, which those codes can't show).
 */
export function isStandard(ohms: number, count: BandCount): boolean {
  const series = seriesOf(ohms);
  return series.includes("E24") || (count >= 5 && series.includes("E96"));
}

/** The bands read from the other end, when the code isn't a standard value but that reading is. */
export function reversedReading(bands: readonly BandColor[]): Reading | null {
  if (bands.length < 4) return null;
  const count = bands.length as BandCount;
  const forward = readBands(bands);
  if (forward && forward.ohms > 0 && isStandard(forward.ohms, count)) return null;
  const reading = readBands([...bands].reverse());
  return reading && reading.ohms > 0 && isStandard(reading.ohms, count) ? reading : null;
}
