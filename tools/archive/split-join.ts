/**
 * Split a file into numbered parts and join parts back. Parts are slices of
 * the original Blob and a joined file is a Blob of the parts, so the browser
 * never copies the data: files of any size work. Parts are named the way
 * 7-Zip, HJSplit and `split -d` users expect ("movie.mp4.001"), and joined
 * with `copy /b` or `cat` as well as with this tool.
 */

export const MIN_PART_BYTES = 1024;
export const MAX_PARTS = 1000;

export type SplitMode = { by: "size"; bytes: number } | { by: "count"; count: number };

export interface Part {
  index: number;
  start: number;
  end: number;
}

export type SplitPlan = { ok: true; partSize: number; parts: Part[] } | { ok: false; reason: "too_small" | "too_many" | "one_part" };

/** Where each part starts and ends. A plan of one part is refused: there is nothing to split. */
export function planSplit(size: number, mode: SplitMode): SplitPlan {
  let partSize: number;
  if (mode.by === "size") {
    if (!(mode.bytes >= MIN_PART_BYTES)) return { ok: false, reason: "too_small" };
    partSize = Math.floor(mode.bytes);
  } else {
    const count = Math.floor(mode.count);
    if (!(count >= 2)) return { ok: false, reason: "one_part" };
    if (count > MAX_PARTS) return { ok: false, reason: "too_many" };
    partSize = Math.ceil(size / count);
    if (partSize < MIN_PART_BYTES) return { ok: false, reason: "too_small" };
  }
  const count = Math.ceil(size / partSize);
  if (count < 2) return { ok: false, reason: "one_part" };
  if (count > MAX_PARTS) return { ok: false, reason: "too_many" };
  const parts: Part[] = [];
  for (let i = 0; i < count; i++) parts.push({ index: i, start: i * partSize, end: Math.min(size, (i + 1) * partSize) });
  return { ok: true, partSize, parts };
}

/** "name.ext.001": numbered from 1, at least three digits so names sort correctly. */
export function partName(name: string, index: number, total: number): string {
  const width = Math.max(3, String(total).length);
  return `${name}.${String(index + 1).padStart(width, "0")}`;
}

/** Characters that cmd.exe interprets even inside double quotes. */
const CMD_UNSAFE = /["%!]/;
const CONTROL = /[\u0000-\u001f\u007f]/;

/** A POSIX shell word that expands to nothing but `s`: single-quoted, with ' written as '\''. */
export function shellQuote(s: string): string {
  return `'${s.replace(/'/g, "'\\''")}'`;
}

/**
 * The commands that join parts without this tool. File names come from the
 * user's files and may be hostile ("$(…)", backticks), so they are quoted so
 * that a shell can't expand them: single quotes and a "./" prefix (no option
 * parsing) for POSIX; for cmd.exe, which can't quote " % or ! safely, no
 * command at all. Names with control characters get no commands.
 */
export function joinCommands(name: string, total: number): { windows: string | null; unix: string | null } {
  if (CONTROL.test(name)) return { windows: null, unix: null };
  const digits = "?".repeat(Math.max(3, String(total).length));
  const path = shellQuote(`./${name}`);
  return {
    windows: CMD_UNSAFE.test(name) ? null : `copy /b "${name}.*" "${name}"`,
    unix: `cat ${path}.${digits} > ${path}`,
  };
}

/* --------------------------------- Joining --------------------------------- */

export interface ChunkName {
  base: string;
  number: number;
}

/**
 * The base name and number of a part: "movie.mp4.001", "backup.part2",
 * "data_03", "file-7". Names without a trailing number are not parts.
 */
export function parseChunkName(name: string): ChunkName | null {
  const m = /^(.+?)(?:\.part|\.|_|-| )(\d{1,6})$/i.exec(name);
  if (!m) return null;
  return { base: m[1]!, number: Number(m[2]) };
}

export interface JoinPlan<T> {
  /** Files in join order: numbered parts by number, then any others in the order given. */
  ordered: T[];
  /** The name to give the joined file. */
  base: string;
  /** Numbers missing between the first and last part. */
  missing: number[];
  /** Numbers that appear more than once. */
  duplicates: number[];
  /** More than one base name among the parts. */
  mixed: boolean;
  /** How many files have no part number (kept at the end, in the order given). */
  unnumbered: number;
  /** The first part number isn't 0 or 1, so earlier parts may be missing. */
  startsLate: boolean;
}

export function planJoin<T>(items: readonly T[], nameOf: (item: T) => string): JoinPlan<T> {
  const parsed = items.map((item) => ({ item, chunk: parseChunkName(nameOf(item)) }));
  const numbered = parsed.filter((p) => p.chunk) as { item: T; chunk: ChunkName }[];
  const others = parsed.filter((p) => !p.chunk).map((p) => p.item);
  numbered.sort((a, b) => a.chunk.number - b.chunk.number);
  const numbers = numbered.map((p) => p.chunk.number);
  const missing: number[] = [];
  const duplicates: number[] = [];
  for (let i = 1; i < numbers.length; i++) {
    if (numbers[i] === numbers[i - 1]) {
      if (duplicates.at(-1) !== numbers[i]) duplicates.push(numbers[i]!);
    } else for (let n = numbers[i - 1]! + 1; n < numbers[i]! && missing.length < 100; n++) missing.push(n);
  }
  const bases = new Set(numbered.map((p) => p.chunk.base.toLowerCase()));
  const base = numbered[0]?.chunk.base ?? (items[0] ? nameOf(items[0]) : "joined");
  return {
    ordered: [...numbered.map((p) => p.item), ...others],
    base,
    missing,
    duplicates,
    mixed: bases.size > 1,
    unnumbered: others.length,
    startsLate: numbers.length > 0 && numbers[0]! > 1,
  };
}
