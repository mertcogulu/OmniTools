/**
 * Exact integer maths on BigInt: GCD/LCM of any size, deterministic
 * Miller–Rabin and Pollard–Brent factorization for numbers below 10^24.
 * BigInt values are built with BigInt(...) because the build target has no
 * BigInt literals.
 */
const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = BigInt(2);

/** Largest number the prime tools accept: deterministic Miller–Rabin holds below 3.3 × 10^24. */
export const PRIME_LIMIT = BigInt("1" + "0".repeat(24));
/** Largest number factorized (Pollard–Brent stays fast well past this). */
export const FACTOR_LIMIT = BigInt("1" + "0".repeat(24));
export const MAX_DIGITS = 1000;

/** A whole number as typed: digits with optional sign and spaces, _, ' or thin spaces as grouping. */
export function parseInteger(text: string): bigint | null {
  const t = text.trim().replace(/[\s  _']/g, "").replace(/^−/, "-");
  if (!/^[-+]?\d+$/.test(t) || t.replace(/^[-+]/, "").length > MAX_DIGITS) return null;
  return BigInt(t);
}

/** A list of whole numbers separated by commas, semicolons, spaces or new lines. */
export function parseIntegerList(text: string): { numbers: bigint[]; bad: string[] } {
  const parts = text.split(/[\s,;]+/).filter(Boolean);
  const numbers: bigint[] = [];
  const bad: string[] = [];
  for (const p of parts) {
    const n = parseInteger(p);
    if (n === null) bad.push(p);
    else numbers.push(n);
  }
  return { numbers, bad };
}

export const abs = (n: bigint) => (n < ZERO ? -n : n);

export function gcd(a: bigint, b: bigint): bigint {
  a = abs(a);
  b = abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
}

export function lcm(a: bigint, b: bigint): bigint {
  if (!a || !b) return ZERO;
  return abs((a / gcd(a, b)) * b);
}

export const gcdAll = (ns: bigint[]) => ns.reduce(gcd, ZERO);
export const lcmAll = (ns: bigint[]) => (ns.length ? ns.reduce(lcm) : ZERO);

/** Euclid's steps for two numbers: a = q × b + r, until r = 0. */
export function euclidSteps(a: bigint, b: bigint, max = 200): { a: bigint; b: bigint; q: bigint; r: bigint }[] {
  a = abs(a);
  b = abs(b);
  const steps = [];
  while (b && steps.length < max) {
    const q = a / b;
    const r = a % b;
    steps.push({ a, b, q, r });
    [a, b] = [b, r];
  }
  return steps;
}

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = ONE;
  base %= mod;
  while (exp > ZERO) {
    if (exp & ONE) result = (result * base) % mod;
    base = (base * base) % mod;
    exp >>= ONE;
  }
  return result;
}

const SMALL_PRIMES = (() => {
  const sieve = new Uint8Array(10_001);
  const out: number[] = [];
  for (let i = 2; i <= 10_000; i++) {
    if (sieve[i]) continue;
    out.push(i);
    for (let j = i * i; j <= 10_000; j += i) sieve[j] = 1;
  }
  return out;
})();
const BASES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41].map((p) => BigInt(p));

/** Deterministic for n < 3.3 × 10^24 (first 13 prime bases). */
export function isPrime(n: bigint): boolean {
  if (n < TWO) return false;
  for (const p of SMALL_PRIMES.slice(0, 50)) {
    const bp = BigInt(p);
    if (n === bp) return true;
    if (n % bp === ZERO) return false;
  }
  let d = n - ONE;
  let s = 0;
  while (!(d & ONE)) {
    d >>= ONE;
    s++;
  }
  outer: for (const a of BASES) {
    let x = modPow(a, d, n);
    if (x === ONE || x === n - ONE) continue;
    for (let i = 1; i < s; i++) {
      x = (x * x) % n;
      if (x === n - ONE) continue outer;
    }
    return false;
  }
  return true;
}

/** A non-trivial factor of an odd composite n (Pollard–Brent). */
function pollardBrent(n: bigint): bigint {
  for (let c = ONE; ; c++) {
    const f = (x: bigint) => (x * x + c) % n;
    let y = TWO;
    let r = 1;
    let q = ONE;
    let g = ONE;
    let x = y;
    let ys = y;
    const m = 128;
    while (g === ONE) {
      x = y;
      for (let i = 0; i < r; i++) y = f(y);
      for (let k = 0; k < r && g === ONE; k += m) {
        ys = y;
        for (let i = 0; i < Math.min(m, r - k); i++) {
          y = f(y);
          q = (q * abs(x - y)) % n;
        }
        g = gcd(q, n);
      }
      r *= 2;
    }
    if (g === n) {
      do {
        ys = f(ys);
        g = gcd(abs(x - ys), n);
      } while (g === ONE);
    }
    if (g !== n) return g;
  }
}

/** Prime factors with exponents, smallest first. n must be >= 2 and below FACTOR_LIMIT. */
export function factorize(n: bigint): { prime: bigint; exp: number }[] {
  const counts = new Map<bigint, number>();
  const add = (p: bigint) => counts.set(p, (counts.get(p) ?? 0) + 1);
  for (const p of SMALL_PRIMES) {
    const bp = BigInt(p);
    if (bp * bp > n) break;
    while (n % bp === ZERO) {
      add(bp);
      n /= bp;
    }
  }
  const stack = n > ONE ? [n] : [];
  while (stack.length) {
    const m = stack.pop()!;
    if (isPrime(m)) {
      add(m);
      continue;
    }
    const d = pollardBrent(m);
    stack.push(d, m / d);
  }
  return [...counts].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([prime, exp]) => ({ prime, exp }));
}

/** Number of divisors from a factorization. */
export const divisorCount = (f: { exp: number }[]) => f.reduce((n, { exp }) => n * BigInt(exp + 1), ONE);

export function nextPrime(n: bigint): bigint {
  let m = n < TWO ? TWO : n + ONE;
  while (!isPrime(m)) m++;
  return m;
}

export function previousPrime(n: bigint): bigint | null {
  for (let m = n - ONE; m >= TWO; m--) if (isPrime(m)) return m;
  return null;
}

/** Group digits for reading, e.g. 1234567 → "1 234 567" in the locale's style. */
export function formatInteger(n: bigint, locale: string): string {
  const sep = new Intl.NumberFormat(locale).format(1000).replace(/\d/g, "") || " ";
  const s = abs(n).toString();
  const grouped = s.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
  return (n < ZERO ? "−" : "") + grouped;
}
