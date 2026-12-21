/**
 * Page-range parsing and split planning for the PDF page tools.
 *
 * Users type 1-based page numbers ("1-3, 5, 8-"); everything returned here is
 * 0-based page indices. Pure functions, shared by the UI and the tests.
 */

/** Inclusive 0-based range. */
export type PageRange = readonly [start: number, end: number];

export type RangeErrorCode = "empty" | "syntax" | "out_of_range" | "reversed";

export type ParseResult =
  | { ok: true; ranges: PageRange[] }
  | { ok: false; error: RangeErrorCode; token?: string };

/**
 * Parse a comma- (or semicolon-) separated list of pages and ranges.
 * Accepted tokens: `5`, `2-7`, `8-` (to the last page), `-3` (from page 1).
 * Hyphen, en dash and em dash all work as the range separator.
 */
export function parsePageRanges(text: string, pageCount: number): ParseResult {
  const tokens = text
    .split(/[,;]/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) return { ok: false, error: "empty" };

  const ranges: PageRange[] = [];
  for (const token of tokens) {
    const m = /^(\d*)\s*(?:([-–—])\s*(\d*))?$/.exec(token);
    if (!m || (!m[1] && !m[3])) return { ok: false, error: "syntax", token };
    const isRange = m[2] !== undefined;
    const start = m[1] ? Number(m[1]) : 1;
    const end = isRange ? (m[3] ? Number(m[3]) : pageCount) : start;
    if (start < 1 || end < 1 || start > pageCount || end > pageCount) return { ok: false, error: "out_of_range", token };
    if (end < start) return { ok: false, error: "reversed", token };
    ranges.push([start - 1, end - 1]);
  }
  return { ok: true, ranges };
}

/** Unique page indices covered by the ranges, in document order. */
export function rangesToPages(ranges: readonly PageRange[]): number[] {
  const set = new Set<number>();
  for (const [a, b] of ranges) for (let i = a; i <= b; i++) set.add(i);
  return [...set].sort((x, y) => x - y);
}

/** Compact 1-based text for a set of page indices: [0,1,2,4] → "1-3, 5". */
export function formatPageRanges(pages: Iterable<number>): string {
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    parts.push(i === j ? `${sorted[i] + 1}` : `${sorted[i] + 1}-${sorted[j] + 1}`);
    i = j + 1;
  }
  return parts.join(", ");
}

/** Consecutive chunks of `size` pages: 7 pages, size 3 → [0-2], [3-5], [6]. */
export function splitEvery(pageCount: number, size: number): PageRange[] {
  const n = Math.max(1, Math.floor(size));
  const out: PageRange[] = [];
  for (let start = 0; start < pageCount; start += n) out.push([start, Math.min(start + n, pageCount) - 1]);
  return out;
}

/** Expand ranges into the page lists of each output file. */
export function rangesToParts(ranges: readonly PageRange[]): number[][] {
  return ranges.map(([a, b]) => Array.from({ length: b - a + 1 }, (_, k) => a + k));
}

/** File-name label for a part: "page-5" or "pages-1-3" (1-based). */
export function partLabel(pages: readonly number[]): string {
  const first = pages[0] + 1;
  const last = pages[pages.length - 1] + 1;
  const contiguous = pages.every((p, i) => i === 0 || p === pages[i - 1] + 1);
  if (pages.length === 1) return `page-${first}`;
  return contiguous ? `pages-${first}-${last}` : `pages-${formatPageRanges(pages).replace(/,\s*/g, "_")}`;
}
