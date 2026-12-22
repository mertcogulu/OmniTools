/** Descriptive statistics with compensated summation and a two-pass variance. */
import { parseNumber } from "@/tools/units/units";

export const MAX_VALUES = 1_000_000;

const decimalSeparator = (locale: string) => new Intl.NumberFormat(locale).format(1.5).replace(/\d/g, "");

/**
 * Numbers separated by spaces, new lines, tabs or semicolons — and commas too
 * where the decimal separator is a dot. Returns the numbers and the bad tokens.
 */
export function parseNumberList(text: string, locale: string): { values: number[]; bad: string[]; tooMany: boolean } {
  const commaDecimal = decimalSeparator(locale) === ",";
  const tokens = text.split(commaDecimal ? /[\s;]+/ : /[\s,;]+/).map((t) => (commaDecimal ? t.replace(/^,+|,+$/g, "") : t)).filter(Boolean);
  const values: number[] = [];
  const bad: string[] = [];
  for (const t of tokens) {
    if (values.length >= MAX_VALUES) return { values, bad, tooMany: true };
    const n = parseNumber(t, locale);
    if (Number.isFinite(n)) values.push(n);
    else if (bad.length < 20) bad.push(t);
  }
  return { values, bad, tooMany: false };
}

/** Neumaier's compensated sum. */
export function sum(xs: ArrayLike<number>): number {
  let s = 0;
  let c = 0;
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i];
    const t = s + x;
    c += Math.abs(s) >= Math.abs(x) ? s - t + x : x - t + s;
    s = t;
  }
  return s + c;
}

/** Quantile by linear interpolation between order statistics (Excel QUARTILE.INC, R type 7). */
export function quantile(sorted: ArrayLike<number>, p: number): number {
  const h = (sorted.length - 1) * p;
  const lo = Math.floor(h);
  return lo + 1 < sorted.length ? sorted[lo] + (h - lo) * (sorted[lo + 1] - sorted[lo]) : sorted[lo];
}

export interface Stats {
  count: number;
  sum: number;
  mean: number;
  median: number;
  modes: number[];
  modeCount: number;
  min: number;
  max: number;
  range: number;
  q1: number;
  q3: number;
  iqr: number;
  populationVariance: number;
  sampleVariance: number;
  populationSD: number;
  sampleSD: number;
  standardError: number;
  cv: number;
  geometricMean: number;
}

export function describe(values: readonly number[]): Stats {
  const n = values.length;
  const sorted = Float64Array.from(values).sort();
  const total = sum(sorted);
  const mean = total / n;
  // Two-pass, with the compensation term that cancels rounding in the mean.
  const dev = new Float64Array(n);
  const dev2 = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    dev[i] = sorted[i] - mean;
    dev2[i] = dev[i] * dev[i];
  }
  const ss = Math.max(0, sum(dev2) - sum(dev) ** 2 / n);
  const populationVariance = ss / n;
  const sampleVariance = n > 1 ? ss / (n - 1) : NaN;
  // Modes: the values that occur most often, if any occurs more than once.
  let best = 1;
  let modes: number[] = [];
  for (let i = 0; i < n; ) {
    let j = i;
    while (j < n && sorted[j] === sorted[i]) j++;
    const f = j - i;
    if (f > best) {
      best = f;
      modes = [sorted[i]];
    } else if (f === best && f > 1) modes.push(sorted[i]);
    i = j;
  }
  const allPositive = sorted[0] > 0;
  let logSum = 0;
  if (allPositive) for (let i = 0; i < n; i++) logSum += Math.log(sorted[i]);
  const sampleSD = Math.sqrt(sampleVariance);
  return {
    count: n,
    sum: total,
    mean,
    median: quantile(sorted, 0.5),
    modes,
    modeCount: modes.length ? best : 0,
    min: sorted[0],
    max: sorted[n - 1],
    range: sorted[n - 1] - sorted[0],
    q1: quantile(sorted, 0.25),
    q3: quantile(sorted, 0.75),
    iqr: quantile(sorted, 0.75) - quantile(sorted, 0.25),
    populationVariance,
    sampleVariance,
    populationSD: Math.sqrt(populationVariance),
    sampleSD,
    standardError: sampleSD / Math.sqrt(n),
    cv: mean !== 0 ? sampleSD / Math.abs(mean) : NaN,
    geometricMean: allPositive ? Math.exp(logSum / n) : NaN,
  };
}
