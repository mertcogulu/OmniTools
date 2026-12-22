/** Exact counting with BigInt: combinations, permutations, with and without repetition. */
export const MAX_N = 1000;

export function combinations(n: number, k: number): bigint {
  if (k < 0 || k > n) return BigInt(0);
  const kk = Math.min(k, n - k);
  let r = BigInt(1);
  // Each partial product is itself a binomial coefficient, so the division is exact.
  for (let i = 1; i <= kk; i++) r = (r * BigInt(n - kk + i)) / BigInt(i);
  return r;
}

export function permutations(n: number, k: number): bigint {
  if (k < 0 || k > n) return BigInt(0);
  let r = BigInt(1);
  for (let i = n - k + 1; i <= n; i++) r *= BigInt(i);
  return r;
}

/** Ordered selections where items may repeat: n^k. */
export const permutationsWithRepetition = (n: number, k: number) => BigInt(n) ** BigInt(k);

/** Unordered selections where items may repeat ("multichoose"): C(n + k − 1, k). */
export const combinationsWithRepetition = (n: number, k: number) => (n === 0 ? (k === 0 ? BigInt(1) : BigInt(0)) : combinations(n + k - 1, k));

/** "1.398 × 10^7"-style approximation of a large integer, or null if it is short. */
export function scientific(x: bigint, digits = 4): { mantissa: string; exponent: number } | null {
  const s = x.toString();
  if (s.length <= 15) return null;
  return { mantissa: `${s[0]}.${s.slice(1, digits)}`, exponent: s.length - 1 };
}
