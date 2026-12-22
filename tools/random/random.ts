/**
 * Random generators. Everything draws from crypto.getRandomValues with
 * rejection sampling, so results are uniform and unpredictable (no Math.random).
 */

const MAX_RANGE = 2 ** 53;

/** Uniform random integer in [0, n), for 1 <= n <= 2^53. */
export function randomBelow(n: number): number {
  if (!Number.isInteger(n) || n < 1 || n > MAX_RANGE) throw new RangeError(`randomBelow: ${n}`);
  if (n === 1) return 0;
  const buf = new Uint32Array(2);
  if (n <= 0x1_0000_0000) {
    const limit = Math.floor(0x1_0000_0000 / n) * n;
    do crypto.getRandomValues(buf);
    while (buf[0] >= limit);
    return buf[0] % n;
  }
  // 53 random bits: 21 high + 32 low.
  const limit = Math.floor(MAX_RANGE / n) * n;
  let x: number;
  do {
    crypto.getRandomValues(buf);
    x = (buf[0] & 0x1f_ffff) * 0x1_0000_0000 + buf[1];
  } while (x >= limit);
  return x % n;
}

/** Fisher–Yates shuffle into a new array. */
export function shuffled<T>(items: readonly T[]): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomBelow(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export type NumbersError = "bad_number" | "bad_range" | "range_too_large" | "too_many_unique";

export interface NumbersOptions {
  min: number;
  max: number;
  count: number;
  unique: boolean;
  sort: boolean;
}

export function randomIntegers(o: NumbersOptions): { numbers: number[] } | { error: NumbersError } {
  if (![o.min, o.max].every(Number.isSafeInteger)) return { error: "bad_number" };
  if (o.min > o.max) return { error: "bad_range" };
  const range = o.max - o.min + 1;
  if (range > MAX_RANGE) return { error: "range_too_large" };
  if (o.unique && o.count > range) return { error: "too_many_unique" };
  let numbers: number[];
  if (!o.unique) {
    numbers = Array.from({ length: o.count }, () => o.min + randomBelow(range));
  } else if (o.count * 2 > range) {
    // Dense: partial Fisher–Yates over the whole (small) range.
    const all = Array.from({ length: range }, (_, i) => o.min + i);
    for (let i = 0; i < o.count; i++) {
      const j = i + randomBelow(range - i);
      [all[i], all[j]] = [all[j], all[i]];
    }
    numbers = all.slice(0, o.count);
  } else {
    const seen = new Set<number>();
    while (seen.size < o.count) seen.add(o.min + randomBelow(range));
    numbers = shuffled([...seen]);
  }
  if (o.sort) numbers.sort((a, b) => a - b);
  return { numbers };
}

/** Names from a list: one per line (or comma-separated on a single line), trimmed, blanks dropped. */
export function parseNames(text: string): string[] {
  const lines = text.split(/\r\n|\r|\n/);
  const parts = lines.filter((l) => l.trim()).length === 1 && text.includes(",") ? text.split(",") : lines;
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** Pick `count` different entries (by position, so duplicates in the list keep their weight). */
export function pick<T>(items: readonly T[], count: number): T[] {
  return shuffled(items).slice(0, Math.min(count, items.length));
}

export type TeamMode = "teams" | "size";

/**
 * Split into teams after a shuffle. "teams": that many teams; "size": teams of
 * at most that size. Team sizes differ by at most one.
 */
export function makeTeams<T>(items: readonly T[], mode: TeamMode, n: number): T[][] {
  if (!items.length || n < 1) return [];
  const teams = Math.min(items.length, mode === "teams" ? n : Math.ceil(items.length / n));
  const out: T[][] = Array.from({ length: teams }, () => []);
  shuffled(items).forEach((item, i) => out[i % teams].push(item));
  // Which teams get the extra members is random too: shuffle the team order.
  return shuffled(out);
}

/* Passwords */

export const PASSWORD_SETS = {
  lower: "abcdefghijklmnopqrstuvwxyz",
  upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  digits: "0123456789",
  symbols: "!#$%&()*+,-./:;<=>?@[]^_{|}~",
} as const;
export type PasswordSet = keyof typeof PASSWORD_SETS;
const AMBIGUOUS = new Set("Il1O0o|");

export interface PasswordOptions {
  length: number;
  sets: PasswordSet[];
  excludeAmbiguous: boolean;
}

export function passwordAlphabets(o: Pick<PasswordOptions, "sets" | "excludeAmbiguous">): string[][] {
  return o.sets.map((s) => [...PASSWORD_SETS[s]].filter((ch) => !o.excludeAmbiguous || !AMBIGUOUS.has(ch)));
}

/**
 * A password with at least one character from every chosen set (when the
 * length allows), the rest from all of them, in random order.
 */
export function generatePassword(o: PasswordOptions): string {
  const alphabets = passwordAlphabets(o).filter((a) => a.length);
  if (!alphabets.length || o.length < 1) return "";
  const pool = alphabets.flat();
  const chars = alphabets.slice(0, o.length).map((a) => a[randomBelow(a.length)]);
  while (chars.length < o.length) chars.push(pool[randomBelow(pool.length)]);
  return shuffled(chars).join("");
}

/** Entropy in bits of a random password of this length over this pool (an upper bound when sets are required). */
export function passwordEntropy(o: PasswordOptions): number {
  const pool = passwordAlphabets(o).reduce((n, a) => n + a.length, 0);
  return pool > 1 ? o.length * Math.log2(pool) : 0;
}

export type Strength = "weak" | "fair" | "strong" | "veryStrong";
export const strengthOf = (bits: number): Strength => (bits < 40 ? "weak" : bits < 60 ? "fair" : bits < 80 ? "strong" : "veryStrong");

export const DICE_SIDES = [4, 6, 8, 10, 12, 20, 100] as const;
export const MAX_DICE = 100;
export const MAX_FLIPS = 10_000;

/** Roll `count` fair dice with `sides` faces each (values 1…sides). */
export function rollDice(count: number, sides: number): number[] {
  if (!Number.isInteger(count) || count < 1 || count > MAX_DICE) throw new RangeError(`rollDice count: ${count}`);
  if (!Number.isInteger(sides) || sides < 2 || sides > 1000) throw new RangeError(`rollDice sides: ${sides}`);
  return Array.from({ length: count }, () => randomBelow(sides) + 1);
}

/** Lowest and highest possible totals, and the mean, of `count` dice with a modifier. */
export function diceRange(count: number, sides: number, modifier: number) {
  return { min: count + modifier, max: count * sides + modifier, mean: (count * (sides + 1)) / 2 + modifier };
}

export interface FlipStats {
  flips: boolean[]; // true = heads
  heads: number;
  tails: number;
  longestHeads: number;
  longestTails: number;
}

export function flipCoins(n: number): FlipStats {
  if (!Number.isInteger(n) || n < 1 || n > MAX_FLIPS) throw new RangeError(`flipCoins: ${n}`);
  // One random bit per flip, from whole random bytes.
  const bytes = new Uint8Array(Math.ceil(n / 8));
  crypto.getRandomValues(bytes);
  const flips = Array.from({ length: n }, (_, i) => ((bytes[i >> 3] >> (i & 7)) & 1) === 1);
  return { flips, ...flipStats(flips) };
}

export function flipStats(flips: boolean[]): Omit<FlipStats, "flips"> {
  let heads = 0;
  let longestHeads = 0;
  let longestTails = 0;
  let run = 0;
  flips.forEach((f, i) => {
    if (f) heads++;
    run = i > 0 && flips[i - 1] === f ? run + 1 : 1;
    if (f) longestHeads = Math.max(longestHeads, run);
    else longestTails = Math.max(longestTails, run);
  });
  return { heads, tails: flips.length - heads, longestHeads, longestTails };
}
