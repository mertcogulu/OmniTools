/**
 * Sorting rows of a range in the spreadsheet editor (unit-tested), as Excel and LibreOffice do:
 * by the calculated value of one column, numbers before text before TRUE/FALSE before errors,
 * text compared without regard to case, equal rows kept in their order, and empty cells last
 * whichever way the sort goes. Formulas in moved cells are moved as if copied there, so a formula
 * that refers to its own row keeps doing so; references from elsewhere into the range keep
 * pointing at the same cells, as in Excel.
 */
import { tidyStyles } from "../cell-style";
import { shiftFormula, type Scalar } from "./formula";
import { isFormula, type EditBook, type EditSheet } from "./model";

export interface Range {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** Excel's order of value types when sorting ascending. */
const rank = (v: Scalar): number => (typeof v === "number" ? 0 : typeof v === "string" ? 1 : typeof v === "boolean" ? 2 : 3);

/**
 * The block of filled cells around (row, col), as Excel's "current region": the smallest
 * rectangle holding the cell with no filled cell touching it from outside, diagonals included.
 */
export function currentRegion(cells: string[][], row: number, col: number): Range {
  const filled = (r: number, c: number) => r >= 0 && c >= 0 && (cells[r]?.[c] ?? "") !== "";
  const out: Range = { top: row, bottom: row, left: col, right: col };
  for (let grown = true; grown; ) {
    grown = false;
    for (let c = out.left - 1; c <= out.right + 1; c++) {
      if (out.top > 0 && filled(out.top - 1, c)) {
        out.top--;
        grown = true;
      }
      if (filled(out.bottom + 1, c)) {
        out.bottom++;
        grown = true;
      }
    }
    for (let r = out.top - 1; r <= out.bottom + 1; r++) {
      if (out.left > 0 && filled(r, out.left - 1)) {
        out.left--;
        grown = true;
      }
      if (filled(r, out.right + 1)) {
        out.right++;
        grown = true;
      }
    }
  }
  return out;
}

/** Whether the range's first row looks like column titles: two or more rows, and only text in its first row. */
export function looksLikeHeader(cells: string[][], range: Range, value: (row: number, col: number) => Scalar): boolean {
  if (range.bottom <= range.top) return false;
  for (let c = range.left; c <= range.right; c++) {
    const v = value(range.top, c);
    if (typeof v !== "string" || v === "") return false;
    if (isFormula(cells[range.top]?.[c] ?? "")) return false;
  }
  return true;
}

/**
 * The book with rows `range.top`..`range.bottom` of the range's columns reordered by the values of
 * column `key` (`value` gives a cell's calculated value). Returns the same book when the order
 * doesn't change.
 */
export function sortRange(book: EditBook, sheet: number, range: Range, key: number, descending: boolean, value: (row: number, col: number) => Scalar, locale?: string): EditBook {
  const collator = new Intl.Collator(locale, { sensitivity: "accent" });
  const rows: { src: number; v: Scalar }[] = [];
  for (let r = range.top; r <= range.bottom; r++) rows.push({ src: r, v: value(r, key) });
  const dir = descending ? -1 : 1;
  const compare = (a: Scalar, b: Scalar): number => {
    const blankA = a === null;
    const blankB = b === null;
    if (blankA || blankB) return blankA === blankB ? 0 : blankA ? 1 : -1;
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return (ra - rb) * dir;
    if (typeof a === "number" && typeof b === "number") return (a - b) * dir;
    if (typeof a === "string" && typeof b === "string") return collator.compare(a, b) * dir;
    if (typeof a === "boolean" && typeof b === "boolean") return (Number(a) - Number(b)) * dir;
    return 0;
  };
  const order = rows.slice().sort((x, y) => compare(x.v, y.v));
  if (order.every((x, i) => x.src === rows[i]!.src)) return book;

  const s = book.sheets[sheet]!;
  const cells = s.cells.slice();
  const cached = s.cached?.slice();
  const width = range.right - range.left + 1;
  const take = (grid: string[][] | undefined, r: number) => Array.from({ length: width }, (_, i) => grid?.[r]?.[range.left + i] ?? "");
  const oldCells = order.map((x) => take(s.cells, x.src));
  const oldCached = order.map((x) => take(s.cached, x.src));
  order.forEach((x, i) => {
    const r = range.top + i;
    const line = (cells[r] ?? []).slice();
    while (line.length < range.right + 1) line.push("");
    oldCells[i]!.forEach((raw, k) => (line[range.left + k] = isFormula(raw) ? shiftFormula(raw, r - x.src, 0) : raw));
    cells[r] = line;
    if (cached && oldCached[i]!.some((v) => v !== "")) {
      const c = (cached[r] ?? []).slice();
      while (c.length < range.right + 1) c.push("");
      oldCached[i]!.forEach((v, k) => (c[range.left + k] = v));
      cached[r] = c;
    } else if (cached?.[r]) {
      const c = cached[r]!.slice();
      for (let k = 0; k < width && range.left + k < c.length; k++) c[range.left + k] = "";
      cached[r] = c;
    }
  });
  while (cells.length < range.bottom + 1) cells.push([]);
  // Formatting moves with its rows, as in Excel.
  let styles = s.styles;
  if (s.styles) {
    const old = order.map((x) => Array.from({ length: width }, (_, i) => s.styles![x.src]?.[range.left + i]));
    const grid = s.styles.slice();
    old.forEach((line, i) => {
      const r = range.top + i;
      if (!line.some(Boolean) && !grid[r]?.slice(range.left, range.right + 1).some(Boolean)) return;
      const next = (grid[r] ?? []).slice();
      while (next.length < range.right + 1) next.push(undefined);
      line.forEach((st, k) => (next[range.left + k] = st));
      while (grid.length <= r) grid.push([]);
      grid[r] = next;
    });
    styles = tidyStyles(grid);
  }
  return {
    sheets: book.sheets.map((x, i) => {
      if (i !== sheet) return x;
      const next: EditSheet = { ...x, cells, ...(cached ? { cached } : {}) };
      if (styles) next.styles = styles;
      else delete next.styles;
      return next;
    }),
  };
}
