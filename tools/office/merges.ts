/**
 * Merged cells (unit-tested): ranges of cells shown as one, kept by the spreadsheet readers, writers
 * and editor. A range covers rows top to bottom and columns left to right (counted from 0, both ends
 * included) and at least two cells; its top-left cell holds the value and the formatting shown.
 */

export interface MergedRange {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

function colName(n: number): string {
  let s = "";
  for (let c = n + 1; c > 0; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + ((c - 1) % 26)) + s;
  return s;
}

/** A range as a reference ("A1:C3"). */
export const rangeRef = (m: MergedRange) => `${colName(m.left)}${m.top + 1}:${colName(m.right)}${m.bottom + 1}`;

/** A range from a reference ("A1:C3", "$A$1:$C$3"); null for one cell or text that isn't a range. */
export function parseRangeRef(ref: string): MergedRange | null {
  const m = /^\$?([A-Z]{1,3})\$?(\d{1,7}):\$?([A-Z]{1,3})\$?(\d{1,7})$/i.exec(ref.trim());
  if (!m) return null;
  const col = (s: string) => [...s.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  return ordered(Number(m[2]) - 1, col(m[1]!), Number(m[4]) - 1, col(m[3]!));
}

/** A range with its corners in order; null for a single cell or a corner before the first cell. */
export function ordered(r0: number, c0: number, r1: number, c1: number): MergedRange | null {
  const m = { top: Math.min(r0, r1), left: Math.min(c0, c1), bottom: Math.max(r0, r1), right: Math.max(c0, c1) };
  return m.top < 0 || m.left < 0 || (m.top === m.bottom && m.left === m.right) ? null : m;
}

export const overlaps = (a: MergedRange, b: MergedRange) => a.top <= b.bottom && b.top <= a.bottom && a.left <= b.right && b.left <= a.right;

/** Ranges kept from a file: within the sheet's limits, cut to them, and none overlapping an earlier one (as Excel refuses). */
export function tidyMerges(list: MergedRange[], maxRows: number, maxCols: number): MergedRange[] | undefined {
  const out: MergedRange[] = [];
  for (const m of list) {
    if (m.top >= maxRows || m.left >= maxCols) continue;
    const cut = ordered(m.top, m.left, Math.min(m.bottom, maxRows - 1), Math.min(m.right, maxCols - 1));
    if (cut && !out.some((o) => overlaps(o, cut))) out.push(cut);
  }
  return out.length ? out : undefined;
}

/** A lookup of the merged ranges that cross a row, quick for many ranges (they are filed by blocks of 64 rows). */
export function rowMerges(merges: MergedRange[] | undefined): (row: number) => MergedRange[] {
  if (!merges?.length) return () => [];
  const blocks = new Map<number, MergedRange[]>();
  for (const m of merges)
    for (let b = m.top >> 6; b <= m.bottom >> 6; b++) {
      let list = blocks.get(b);
      if (!list) blocks.set(b, (list = []));
      list.push(m);
    }
  return (r) => (blocks.get(r >> 6) ?? []).filter((m) => r >= m.top && r <= m.bottom);
}

/** A lookup of the merged range a cell is in. */
export function mergeIndex(merges: MergedRange[] | undefined): (row: number, col: number) => MergedRange | undefined {
  if (!merges?.length) return () => undefined;
  const inRow = rowMerges(merges);
  return (r, c) => inRow(r).find((m) => c >= m.left && c <= m.right);
}

/** A box grown until it holds every merged range it touches, as Excel's selections do. */
export function growToMerges<T extends MergedRange>(box: T, merges: MergedRange[] | undefined): T {
  if (!merges?.length) return box;
  let out = box;
  for (let changed = true; changed; ) {
    changed = false;
    for (const m of merges)
      if (overlaps(out, m) && (m.top < out.top || m.left < out.left || m.bottom > out.bottom || m.right > out.right)) {
        out = { ...out, top: Math.min(out.top, m.top), left: Math.min(out.left, m.left), bottom: Math.max(out.bottom, m.bottom), right: Math.max(out.right, m.right) };
        changed = true;
      }
  }
  return out;
}

/**
 * Merged ranges after `count` rows or columns are inserted before `at` (count above 0) or deleted
 * from `at` on (count below 0), as Excel moves them: a range grows when lines are inserted inside it
 * and shrinks when some of its lines are deleted, and goes when it is left with one cell.
 */
export function shiftMerges(merges: MergedRange[] | undefined, axis: "row" | "col", at: number, count: number): MergedRange[] | undefined {
  if (!merges?.length || count === 0) return merges;
  const out: MergedRange[] = [];
  for (const m of merges) {
    const [start, end] = axis === "row" ? [m.top, m.bottom] : [m.left, m.right];
    let s = start;
    let e = end;
    if (count > 0) {
      if (start >= at) [s, e] = [start + count, end + count];
      else if (end >= at) e = end + count;
    } else {
      const gone = -count;
      s = start < at ? start : start >= at + gone ? start - gone : at;
      e = end < at ? end : end >= at + gone ? end - gone : at - 1;
      if (e < s) continue;
    }
    const next = axis === "row" ? ordered(s, m.left, e, m.right) : ordered(m.top, s, m.bottom, e);
    if (next) out.push(next);
  }
  return out.length ? out : undefined;
}
