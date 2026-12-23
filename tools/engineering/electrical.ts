/**
 * Electrical calculators (unit-tested): Ohm's law, power, series and parallel
 * resistors, voltage dividers and LED series resistors. Values are in base SI
 * units (V, A, Ω, W); text may carry an SI prefix such as 4.7k, 4k7, 20m or 470µ.
 */
import { parseNumber } from "@/tools/units/units";

const PREFIX: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, µ: 1e-6, μ: 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9 };

/**
 * A number with an optional SI prefix and unit: "4.7k", "4,7 kΩ", "4k7", "20mA", "1M".
 * Lower-case m is milli and upper-case M is mega, as on parts. NaN when it isn't one number.
 */
export function parseSI(text: string, locale?: string): number {
  let t = text.trim().replace(/\s+/g, "").replace(/(Ω|ohms?|Ohms?|[VAWvaw]|VA|var)$/u, "");
  if (!t) return NaN;
  // Resistor notation: 4k7 = 4.7k, 2R2 = 2.2.
  const rkm = /^(\d+)([pnuµμmkKMGR])(\d+)$/u.exec(t);
  if (rkm) t = `${rkm[1]}.${rkm[3]}${rkm[2] === "R" ? "" : rkm[2]}`;
  const m = /^(.*?)([pnuµμmkKMG])?$/u.exec(t)!;
  const n = parseNumber(m[1]!, locale);
  return Number.isNaN(n) ? NaN : n * (m[2] ? PREFIX[m[2]]! : 1);
}

const STEPS: [number, string][] = [
  [1e9, "G"],
  [1e6, "M"],
  [1e3, "k"],
  [1, ""],
  [1e-3, "m"],
  [1e-6, "µ"],
  [1e-9, "n"],
  [1e-12, "p"],
];

/** "4.7 kΩ", "12.5 mA": the largest prefix that keeps the number at 1 or more, 4 significant digits. */
export function formatSI(x: number, unit: string, locale: string): string {
  if (!Number.isFinite(x)) return "—";
  if (x === 0) return `0 ${unit}`;
  const abs = Math.abs(x);
  const [scale, prefix] = STEPS.find(([s]) => abs >= s * 0.99995) ?? STEPS[STEPS.length - 1]!;
  const v = Number((x / scale).toPrecision(4));
  return `${new Intl.NumberFormat(locale, { maximumSignificantDigits: 4 }).format(v)} ${prefix}${unit}`;
}

export type OhmPair = "VI" | "VR" | "IR" | "PV" | "PI" | "PR";
export interface Ohm {
  V: number;
  I: number;
  R: number;
  P: number;
}

/** Ohm's law and power from any two of voltage, current, resistance and power. */
export function ohmsLaw(pair: OhmPair, a: number, b: number): Ohm | null {
  let V: number, I: number, R: number;
  switch (pair) {
    case "VI":
      [V, I] = [a, b];
      R = V / I;
      break;
    case "VR":
      [V, R] = [a, b];
      I = V / R;
      break;
    case "IR":
      [I, R] = [a, b];
      V = I * R;
      break;
    case "PV":
      V = b;
      I = a / V;
      R = V / I;
      break;
    case "PI":
      I = b;
      V = a / I;
      R = V / I;
      break;
    case "PR":
      R = b;
      V = Math.sqrt(a * R);
      I = V / R;
      break;
  }
  const r = { V, I, R, P: V * I };
  return Object.values(r).every((x) => Number.isFinite(x) && x >= 0) ? r : null;
}

/** Real, apparent and reactive power. Three-phase uses the line-to-line voltage. */
export function electricalPower(volts: number, amps: number, powerFactor: number, phase: "single" | "three") {
  if (!(volts > 0 && amps > 0 && powerFactor > 0 && powerFactor <= 1)) return null;
  const S = volts * amps * (phase === "three" ? Math.sqrt(3) : 1);
  return { real: S * powerFactor, apparent: S, reactive: S * Math.sqrt(1 - powerFactor ** 2) };
}

export function seriesResistance(values: number[]): number | null {
  return values.length && values.every((v) => v >= 0 && Number.isFinite(v)) ? values.reduce((s, v) => s + v, 0) : null;
}

/** Parallel resistance; a 0 Ω branch shorts the rest. */
export function parallelResistance(values: number[]): number | null {
  if (!values.length || values.some((v) => !(v >= 0) || !Number.isFinite(v))) return null;
  if (values.includes(0)) return 0;
  return 1 / values.reduce((s, v) => s + 1 / v, 0);
}

/** Unloaded or loaded divider: Vout across R2 (in parallel with the load, if any). */
export function voltageDivider(vin: number, r1: number, r2: number, load?: number) {
  if (!(vin >= 0 && r1 > 0 && r2 > 0) || (load !== undefined && !(load > 0))) return null;
  const bottom = load ? (r2 * load) / (r2 + load) : r2;
  const current = vin / (r1 + bottom);
  const vout = current * bottom;
  return { vout, ratio: bottom / (r1 + bottom), current, pR1: current ** 2 * r1, pR2: vout ** 2 / r2 };
}

/** IEC 60063 E12 and E24 values for one decade. */
export const E_SERIES = {
  E12: [1.0, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2],
  E24: [1.0, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2.0, 2.2, 2.4, 2.7, 3.0, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1],
} as const;

/** The smallest standard value at or above `r` (so the current never exceeds the target). */
export function nextStandard(r: number, series: keyof typeof E_SERIES): number {
  if (!(r > 0) || !Number.isFinite(r)) return NaN;
  let decade = 10 ** Math.floor(Math.log10(r));
  for (let k = 0; k < 2; k++, decade *= 10) {
    for (const v of E_SERIES[series]) {
      const c = Number((v * decade).toPrecision(3));
      if (c >= r * (1 - 1e-9)) return c;
    }
  }
  return NaN;
}

/** Common resistor power ratings, in watts. */
export const RATINGS = [0.125, 0.25, 0.5, 1, 2, 3, 5, 10];

/** Series resistor for `count` LEDs in a string. Rating: at least twice the dissipation. */
export type LedResult = { error: "supply_too_low"; needed: number } | { exact: number; standard: number; actual: number; power: number; rating: number };

export function ledResistor(supply: number, forward: number, current: number, count: number, series: keyof typeof E_SERIES = "E12"): LedResult | null {
  if (!(supply > 0 && forward > 0 && current > 0 && Number.isInteger(count) && count >= 1)) return null;
  const drop = supply - forward * count;
  if (drop <= 0) return { error: "supply_too_low", needed: forward * count };
  const exact = drop / current;
  const standard = nextStandard(exact, series);
  const actual = drop / standard;
  const power = actual ** 2 * standard;
  return { exact, standard, actual, power, rating: RATINGS.find((w) => w >= 2 * power) ?? NaN };
}
