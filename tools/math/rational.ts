/** Exact fractions with BigInt: parsing, arithmetic, mixed numbers and repeating decimals. */
import { abs, gcd } from "./integers";

export interface Fraction {
  n: bigint; // numerator, carries the sign
  d: bigint; // denominator, always > 0
}

const ZERO = BigInt(0);
const ONE = BigInt(1);
const TEN = BigInt(10);
export const MAX_DIGITS = 30;

export function fraction(n: bigint, d: bigint): Fraction {
  if (d === ZERO) throw new RangeError("division by zero");
  if (d < ZERO) [n, d] = [-n, -d];
  const g = gcd(abs(n), d) || ONE;
  return { n: n / g, d: d / g };
}

/** Exact value of a decimal string such as "-12.375" or "0,5". */
function decimal(text: string): Fraction | null {
  const m = /^([+-]?)(\d*)[.,]?(\d*)$/.exec(text);
  if (!m || (m[2] === "" && m[3] === "") || m[2].length + m[3].length > MAX_DIGITS) return null;
  const n = BigInt((m[2] || "0") + m[3]) * (m[1] === "-" ? -ONE : ONE);
  return fraction(n, TEN ** BigInt(m[3].length));
}

/**
 * Parse "3/4", "-1 1/2" (a mixed number), "2", "0.75" or "0,75", "1.5/2".
 * Returns null for anything else, or a zero denominator.
 */
export function parseFraction(input: string): Fraction | null {
  const s = input.trim().replace(/\s+/g, " ").replace(/^−/, "-");
  const mixed = /^([+-]?)(\d+) (\d+)\/(\d+)$/.exec(s);
  if (mixed) {
    const [, sign, whole, num, den] = mixed;
    if (whole.length + num.length + den.length > MAX_DIGITS * 2 || BigInt(den) === ZERO) return null;
    const f = fraction(BigInt(whole) * BigInt(den) + BigInt(num), BigInt(den));
    return sign === "-" ? { n: -f.n, d: f.d } : f;
  }
  const parts = s.replace(/ /g, "").split("/");
  if (parts.length > 2) return null;
  const top = decimal(parts[0]);
  if (!top) return null;
  if (parts.length === 1) return top;
  const bottom = decimal(parts[1]);
  if (!bottom || bottom.n === ZERO) return null;
  return div(top, bottom);
}

export const add = (a: Fraction, b: Fraction) => fraction(a.n * b.d + b.n * a.d, a.d * b.d);
export const sub = (a: Fraction, b: Fraction) => fraction(a.n * b.d - b.n * a.d, a.d * b.d);
export const mul = (a: Fraction, b: Fraction) => fraction(a.n * b.n, a.d * b.d);
export const div = (a: Fraction, b: Fraction) => fraction(a.n * b.d, a.d * b.n);

export function mixed(f: Fraction): { sign: string; whole: bigint; n: bigint; d: bigint } {
  const n = abs(f.n);
  return { sign: f.n < ZERO ? "−" : "", whole: n / f.d, n: n % f.d, d: f.d };
}

/**
 * Decimal expansion with the repeating part marked: 1/3 → { int: "0", fixed: "", repeat: "3" }.
 * Stops after `maxDigits` fraction digits (truncated: true) if no repeat is found by then.
 */
export function decimalExpansion(f: Fraction, maxDigits = 60): { sign: string; int: string; fixed: string; repeat: string; truncated: boolean } {
  const sign = f.n < ZERO ? "−" : "";
  const n = abs(f.n);
  let rem = n % f.d;
  const seen = new Map<string, number>();
  let digits = "";
  while (rem !== ZERO && digits.length < maxDigits) {
    const key = rem.toString();
    const at = seen.get(key);
    if (at !== undefined) return { sign, int: (n / f.d).toString(), fixed: digits.slice(0, at), repeat: digits.slice(at), truncated: false };
    seen.set(key, digits.length);
    rem *= TEN;
    digits += (rem / f.d).toString();
    rem %= f.d;
  }
  return { sign, int: (n / f.d).toString(), fixed: digits, repeat: "", truncated: rem !== ZERO };
}

export const toNumber = (f: Fraction) => Number(f.n) / Number(f.d);
export const isInteger = (f: Fraction) => f.d === ONE;
export const fractionText = (f: Fraction) => (f.d === ONE ? `${f.n}` : `${f.n}/${f.d}`).replace(/^-/, "−");

/** a:b reduced to whole numbers with no common factor (1.5:2 → 3:4). */
export function simplifyRatio(a: Fraction, b: Fraction): [bigint, bigint] {
  const l = (a.d * b.d) / gcd(a.d, b.d);
  const x = (a.n * l) / a.d;
  const y = (b.n * l) / b.d;
  const g = gcd(abs(x), abs(y)) || ONE;
  return [x / g, y / g];
}

/** The fourth term of a:b = c:x, i.e. x = b·c / a. */
export const solveProportion = (a: Fraction, b: Fraction, c: Fraction) => div(mul(b, c), a);
