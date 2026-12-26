/**
 * The spreadsheet editor's workbook: what was typed in each cell (a value or a formula), edits
 * that keep formulas pointing at the same cells (as Excel does when rows, columns or sheets
 * change), and recalculation on demand with circular references reported.
 */
import { styleKey, tidyStyle, tidyStyles, type CellStyle, type StyleGrid } from "../cell-style";
import { roundWidth, tidyWidths } from "../col-width";
import { growToMerges, overlaps, shiftMerges, type MergedRange } from "../merges";
import { asNumber, isoToSerial, sheetName as excelSheetName, type Sheet, type XlsxCell } from "../xlsx";
import {
  displayValue,
  err,
  evaluate,
  isError,
  moveReferences,
  numberText,
  parseFormula,
  renameSheetReferences,
  shiftFormula,
  unknownFunctions,
  type EvalContext,
  type Node,
  type Scalar,
} from "./formula";

export interface EditSheet {
  name: string;
  /** What each cell holds as typed: "", a value, a formula ("=…") or text forced with a leading apostrophe. Rows may differ in length. */
  cells: string[][];
  /** Values the opened file stored for formula cells, shown where a formula uses a function this editor doesn't calculate. */
  cached?: string[][];
  /** Column widths in Excel's unit (see col-width.ts); 0 or missing: the editor's default width. */
  widths?: number[];
  /** Merged cell ranges (see merges.ts); the top-left cell of each holds its value. */
  merges?: MergedRange[];
  /** Each cell's formatting (see cell-style.ts); rows may be shorter or missing where cells have none. */
  styles?: StyleGrid;
}
export interface EditBook {
  sheets: EditSheet[];
}

export const isFormula = (raw: string) => raw.length > 1 && raw.startsWith("=");

/** What is stored for typed-in text: TRUE and FALSE in capitals, as Excel does. */
export function normalizeInput(text: string): string {
  const up = text.toUpperCase();
  return up === "TRUE" || up === "FALSE" ? up : text;
}

/** A typed-in value as the XLSX writer stores it: numbers, ISO dates and times, TRUE/FALSE; everything else is text. */
export function literalCell(raw: string): Scalar {
  if (raw === "") return null;
  if (raw.startsWith("'")) return raw.slice(1) === "" ? null : raw.slice(1);
  const n = asNumber(raw);
  if (n !== null) return n;
  const d = isoToSerial(raw);
  if (d) return d.serial;
  if (raw === "TRUE" || raw === "FALSE") return raw === "TRUE";
  return raw;
}

/** Text a cell from a file gets so that it keeps meaning the same thing: an apostrophe before text that would read as a formula. */
export const fileText = (s: string) => (s.startsWith("=") || s.startsWith("'") ? "'" + s : s);

export function sheetSize(s: EditSheet): { rows: number; cols: number } {
  let rows = 0;
  let cols = 0;
  s.cells.forEach((row, r) => {
    for (let c = row.length - 1; c >= 0; c--)
      if (row[c] !== "") {
        rows = r + 1;
        cols = Math.max(cols, c + 1);
        break;
      }
  });
  return { rows, cols };
}

/* ---------- edits (each returns a new book; untouched rows are shared) ---------- */

export interface CellEdit {
  row: number;
  col: number;
  raw: string;
}

export function setCells(book: EditBook, sheet: number, edits: CellEdit[]): EditBook {
  const s = book.sheets[sheet]!;
  const cells = s.cells.slice();
  const cached = s.cached?.slice();
  const copied = new Set<number>();
  for (const { row, col, raw } of edits) {
    if (!copied.has(row)) {
      copied.add(row);
      while (cells.length <= row) cells.push([]);
      cells[row] = cells[row]!.slice();
      if (cached?.[row]) cached[row] = cached[row]!.slice();
    }
    const line = cells[row]!;
    if (raw === "" && col >= line.length) continue;
    while (line.length <= col) line.push("");
    line[col] = raw;
    if (cached?.[row] && col < cached[row]!.length) cached[row]![col] = "";
  }
  return { sheets: book.sheets.map((x, i) => (i === sheet ? { ...x, cells, cached } : x)) };
}

/** Every formula in the book rewritten by `f` (given the sheet the formula is on). */
function rewriteFormulas(book: EditBook, f: (src: string, here: string) => string): EditBook {
  return {
    sheets: book.sheets.map((s) => {
      let changed = false;
      const cells = s.cells.map((row) => {
        let line: string[] | null = null;
        row.forEach((raw, c) => {
          if (!isFormula(raw)) return;
          const next = f(raw, s.name);
          if (next !== raw) {
            line ??= row.slice();
            line[c] = next;
          }
        });
        if (line) changed = true;
        return line ?? row;
      });
      return changed ? { ...s, cells } : s;
    }),
  };
}

/** Inserts (count > 0) or deletes (count < 0) rows or columns at `at`, moving references in every sheet's formulas. */
export function insertDelete(book: EditBook, sheet: number, axis: "row" | "col", at: number, count: number): EditBook {
  const target = book.sheets[sheet]!.name;
  const moved = rewriteFormulas(book, (src, here) => moveReferences(src, here, target, axis, at, count));
  const splice = (grid: string[][] | undefined) => {
    if (!grid) return grid;
    if (axis === "row") {
      const out = grid.slice();
      if (count > 0) {
        if (at < out.length) out.splice(at, 0, ...Array.from({ length: count }, () => []));
      } else out.splice(at, -count);
      return out;
    }
    return grid.map((row) => {
      if (at >= row.length) return row;
      const line = row.slice();
      if (count > 0) line.splice(at, 0, ...Array<string>(count).fill(""));
      else line.splice(at, -count);
      return line;
    });
  };
  // Formatting moves with its cells; inserted rows and columns have none.
  const styles = (grid: StyleGrid | undefined) => {
    if (!grid) return grid;
    if (axis === "row") {
      if (at >= grid.length) return grid;
      const out = grid.slice();
      if (count > 0) out.splice(at, 0, ...Array.from({ length: count }, () => []));
      else out.splice(at, -count);
      return tidyStyles(out);
    }
    return tidyStyles(
      grid.map((row) => {
        if (at >= row.length) return row;
        const line = row.slice();
        if (count > 0) line.splice(at, 0, ...Array<CellStyle | undefined>(count).fill(undefined));
        else line.splice(at, -count);
        return line;
      }),
    );
  };
  // Widths move with their columns; inserted columns have the default width.
  const widths = (w: number[] | undefined) => {
    if (!w || axis === "row" || at >= w.length) return w;
    const out = w.slice();
    if (count > 0) out.splice(at, 0, ...Array<number>(count).fill(0));
    else out.splice(at, -count);
    return tidyWidths(out);
  };
  return {
    sheets: moved.sheets.map((s, i) => {
      if (i !== sheet) return s;
      const next: EditSheet = { ...s, cells: splice(s.cells)!, cached: splice(s.cached) };
      const w = widths(s.widths);
      if (w) next.widths = w;
      else delete next.widths;
      const st = styles(s.styles);
      if (st) next.styles = st;
      else delete next.styles;
      // Merged ranges move with their cells, growing or shrinking with lines inserted or deleted inside them.
      const merges = shiftMerges(s.merges, axis, at, count);
      if (merges) next.merges = merges;
      else delete next.merges;
      return next;
    }),
  };
}

/** Columns `from` to `to` given a width (Excel's unit), or the default width with 0. */
export function setWidths(book: EditBook, sheet: number, from: number, to: number, width: number): EditBook {
  const s = book.sheets[sheet]!;
  const w = (s.widths ?? []).slice();
  const value = width > 0 ? roundWidth(width) : 0;
  for (let c = from; c <= to; c++) w[c] = value;
  const tidy = tidyWidths(w);
  if (JSON.stringify(tidy) === JSON.stringify(s.widths)) return book;
  const next: EditSheet = { ...s };
  if (tidy) next.widths = tidy;
  else delete next.widths;
  return { sheets: book.sheets.map((x, i) => (i === sheet ? next : x)) };
}

/** A sheet name that is valid and not taken: Excel's rules (31 characters, none of []:*?/\). */
/**
 * The formatting of the cells from (r0, c0) to (r1, c1) changed by `f` (given each cell's style,
 * or undefined, and its place); the same book when nothing changes.
 */
export function setStyles(
  book: EditBook,
  sheet: number,
  r0: number,
  c0: number,
  r1: number,
  c1: number,
  f: (s: CellStyle | undefined, row: number, col: number) => CellStyle | undefined,
): EditBook {
  const s = book.sheets[sheet]!;
  const grid = (s.styles ?? []).slice();
  let changed = false;
  for (let r = r0; r <= r1; r++) {
    const old = grid[r] ?? [];
    let line: (CellStyle | undefined)[] | null = null;
    for (let c = c0; c <= c1; c++) {
      const next = tidyStyle(f(old[c], r, c));
      if (styleKey(next) === styleKey(old[c])) continue;
      line ??= old.slice();
      while (line.length <= c) line.push(undefined);
      line[c] = next;
    }
    if (line) {
      while (grid.length <= r) grid.push([]);
      grid[r] = line;
      changed = true;
    }
  }
  if (!changed) return book;
  const next: EditSheet = { ...s };
  const tidy = tidyStyles(grid);
  if (tidy) next.styles = tidy;
  else delete next.styles;
  return { sheets: book.sheets.map((x, i) => (i === sheet ? next : x)) };
}

export function freeSheetName(book: EditBook, wanted: string, except = -1): string {
  return excelSheetName(wanted, new Set(book.sheets.filter((_, i) => i !== except).map((s) => s.name.toLowerCase())));
}

export function addSheet(book: EditBook, base: string): { book: EditBook; index: number } {
  let n = book.sheets.length + 1;
  const taken = new Set(book.sheets.map((s) => s.name.toLowerCase()));
  while (taken.has(`${base}${n}`.toLowerCase())) n++;
  return { book: { sheets: [...book.sheets, { name: `${base}${n}`, cells: [] }] }, index: book.sheets.length };
}

export function renameSheet(book: EditBook, sheet: number, wanted: string): EditBook {
  const old = book.sheets[sheet]!.name;
  const name = freeSheetName(book, wanted, sheet);
  if (name === old) return book;
  const renamed = rewriteFormulas(book, (src) => renameSheetReferences(src, old, name));
  return { sheets: renamed.sheets.map((s, i) => (i === sheet ? { ...s, name } : s)) };
}

export function deleteSheet(book: EditBook, sheet: number): EditBook {
  if (book.sheets.length < 2) return book;
  const old = book.sheets[sheet]!.name;
  const rest = { sheets: book.sheets.filter((_, i) => i !== sheet) };
  return rewriteFormulas(rest, (src) => renameSheetReferences(src, old, null));
}

/** Cells copied from (r0, c0) and pasted at (row, col): formulas move with relative references unless `shift` is false (cut and paste). */
export function pasteEdits(block: string[][], r0: number, c0: number, row: number, col: number, shift: boolean): CellEdit[] {
  const edits: CellEdit[] = [];
  block.forEach((line, dr) =>
    line.forEach((raw, dc) => {
      edits.push({ row: row + dr, col: col + dc, raw: shift && isFormula(raw) ? shiftFormula(raw, row - r0, col - c0) : raw });
    }),
  );
  return edits;
}

/* ---------- recalculation ---------- */

const parsedCache = new Map<string, Node | null>();
function parsed(raw: string): Node | null {
  let n = parsedCache.get(raw);
  if (n === undefined) {
    try {
      n = parseFormula(raw);
    } catch {
      n = null;
    }
    if (parsedCache.size > 50_000) parsedCache.clear();
    parsedCache.set(raw, n);
  }
  return n;
}

class TooDeep {
  constructor(readonly key: number) {}
}
const ROWS_COLS = 2 ** 34;
const MAX_DEPTH = 800;

export type CellNote = "syntax" | "circular" | { unknown: string[] } | null;

/** Values of a book's cells, calculated when first asked for and kept until the book changes. */
export class Calculator {
  private memo = new Map<number, Scalar>();
  private busy = new Set<number>();
  private depth = 0;
  private names: Map<string, number>;
  private extents: { rows: number; cols: number }[];
  private ctxs: EvalContext[];

  constructor(
    private book: EditBook,
    now?: () => number,
  ) {
    this.names = new Map(book.sheets.map((s, i) => [s.name.toLowerCase(), i]));
    this.extents = book.sheets.map((s) => ({ rows: s.cells.length, cols: s.cells.reduce((w, r) => Math.max(w, r.length), 0) }));
    this.ctxs = book.sheets.map((s) => ({
      sheet: s.name,
      now,
      extent: (name) => {
        const i = this.names.get(name.toLowerCase());
        return i === undefined ? null : this.extents[i]!;
      },
      cell: (name, r, c) => {
        const i = this.names.get(name.toLowerCase());
        return i === undefined ? err("#REF!") : this.inner(i, r, c);
      },
    }));
  }

  /** A cell's value. */
  value(sheet: number, row: number, col: number): Scalar {
    for (;;) {
      try {
        return this.inner(sheet, row, col);
      } catch (e) {
        if (!(e instanceof TooDeep)) throw e;
        // A long chain of formulas: work out the far end first, then come back.
        const k = e.key;
        this.value(Math.floor(k / ROWS_COLS), Math.floor((k % ROWS_COLS) / 16384), k % 16384);
      }
    }
  }

  /** The text a cell shows. */
  display(sheet: number, row: number, col: number): string {
    const raw = this.book.sheets[sheet]?.cells[row]?.[col] ?? "";
    if (!isFormula(raw)) return raw.startsWith("'") ? raw.slice(1) : raw;
    const note = this.note(sheet, row, col);
    if (note && typeof note === "object") return this.book.sheets[sheet]!.cached![row]![col]!;
    const v = this.value(sheet, row, col);
    return typeof v === "number" ? numberText(v) : displayValue(v);
  }

  /** Why a formula cell shows what it shows, when that needs explaining. */
  note(sheet: number, row: number, col: number): CellNote {
    const raw = this.book.sheets[sheet]?.cells[row]?.[col] ?? "";
    if (!isFormula(raw)) return null;
    const node = parsed(raw);
    if (!node) return "syntax";
    const unknown = unknownFunctions(node);
    if (unknown.length && this.book.sheets[sheet]!.cached?.[row]?.[col]) return { unknown };
    const v = this.value(sheet, row, col);
    return isError(v) && v.error === "#CIRC!" ? "circular" : null;
  }

  private inner(sheet: number, row: number, col: number): Scalar {
    const s = this.book.sheets[sheet]!;
    const raw = s.cells[row]?.[col] ?? "";
    if (!isFormula(raw)) return literalCell(raw);
    const key = sheet * ROWS_COLS + row * 16384 + col;
    const known = this.memo.get(key);
    if (known !== undefined) return known;
    if (this.busy.has(key)) return err("#CIRC!");
    if (this.depth >= MAX_DEPTH) throw new TooDeep(key);
    const node = parsed(raw);
    let v: Scalar;
    if (!node) v = err("#ERROR!");
    else if (unknownFunctions(node).length && s.cached?.[row]?.[col]) v = literalCell(s.cached[row]![col]!);
    else {
      this.busy.add(key);
      this.depth++;
      try {
        v = evaluate(node, this.ctxs[sheet]!);
      } finally {
        this.depth--;
        this.busy.delete(key);
      }
    }
    // A cell that only took part in a circle is not kept: from another start it may be fine.
    if (!(isError(v) && v.error === "#CIRC!" && this.busy.size)) this.memo.set(key, v);
    return v;
  }
}

/* ---------- files ---------- */

/** A book opened from a reader's sheets: values, with each cell's formula where the file had one. */
export function bookFromSheets(sheets: Sheet[]): EditBook {
  return {
    sheets: sheets.map((s) => {
      const cells = s.rows.map((row, r) =>
        row.map((v, c) => {
          const f = s.formulas?.[r]?.[c];
          return f && isFormula(f) ? f : fileText(v);
        }),
      );
      const hasFormulas = !!s.formulas?.some((row) => row.some((f) => f !== ""));
      const sheet: EditSheet = { name: s.name, cells, cached: hasFormulas ? s.rows : undefined };
      if (s.widths) sheet.widths = s.widths;
      if (s.styles) sheet.styles = s.styles;
      if (s.merges) sheet.merges = s.merges;
      return sheet;
    }),
  };
}

/** Trailing empty rows and columns removed. */
function trimmed(cells: string[][]): string[][] {
  const { rows, cols } = sheetSize({ name: "", cells });
  return cells.slice(0, rows).map((row) => {
    const line = row.slice(0, cols);
    while (line.length < cols) line.push("");
    return line;
  });
}

/** Sheets for the XLSX writer, with the cell override that stores formulas with their values and forced text as text. */
export function xlsxSheets(book: EditBook, calc: Calculator): { sheets: Sheet[]; cell: (sheet: number, row: number, col: number) => XlsxCell | null } {
  const sheets = book.sheets.map(
    (s): Sheet => ({ name: s.name, rows: trimmed(s.cells), ...(s.widths ? { widths: s.widths } : {}), ...(s.styles ? { styles: s.styles } : {}), ...(s.merges ? { merges: s.merges } : {}) }),
  );
  const cell = (si: number, r: number, c: number): XlsxCell | null => {
    const raw = sheets[si]!.rows[r]![c]!;
    if (raw.startsWith("'")) return { text: raw.slice(1) };
    if (!isFormula(raw)) return null;
    const note = calc.note(si, r, c);
    if (note === "syntax") return { text: raw };
    const v = calc.value(si, r, c);
    return { formula: raw.slice(1), value: isError(v) && (v.error === "#CIRC!" || v.error === "#ERROR!") ? null : v };
  };
  return { sheets, cell };
}

/** Sheets of shown values, for formats saved without formulas (ODS, XLS, CSV). */
export function valueSheets(book: EditBook, calc: Calculator): Sheet[] {
  return book.sheets.map((s, si) => ({
    name: s.name,
    rows: trimmed(s.cells).map((row, r) => row.map((raw, c) => (isFormula(raw) ? calc.display(si, r, c) : raw.startsWith("'") ? raw.slice(1) : raw))),
    ...(s.widths ? { widths: s.widths } : {}),
    ...(s.styles ? { styles: s.styles } : {}),
    ...(s.merges ? { merges: s.merges } : {}),
  }));
}

/**
 * The cells of a box merged into one, as Excel's Merge & Center does: the top-left cell keeps its
 * value and is centred, the others are cleared, and merged ranges it touches become part of it.
 */
export function mergeCells(book: EditBook, sheet: number, box: MergedRange): EditBook {
  const s = book.sheets[sheet]!;
  const m = growToMerges({ top: box.top, left: box.left, bottom: box.bottom, right: box.right }, s.merges);
  if (m.top === m.bottom && m.left === m.right) return book;
  const clear = (grid: string[][] | undefined) =>
    grid?.map((row, r) => {
      if (r < m.top || r > m.bottom) return row;
      let line = row;
      for (let c = m.left; c <= Math.min(m.right, row.length - 1); c++)
        if ((r !== m.top || c !== m.left) && line[c] !== "") {
          if (line === row) line = row.slice();
          line[c] = "";
        }
      return line;
    });
  const next: EditSheet = { ...s, cells: clear(s.cells)!, cached: clear(s.cached), merges: [...(s.merges ?? []).filter((x) => !overlaps(x, m)), m] };
  const merged = { sheets: book.sheets.map((x, i) => (i === sheet ? next : x)) };
  return setStyles(merged, sheet, m.top, m.left, m.top, m.left, (st) => ({ ...st, align: "center" }));
}

/** The merged ranges a box touches split back into their cells; the same book when there are none. */
export function unmergeCells(book: EditBook, sheet: number, box: MergedRange): EditBook {
  const s = book.sheets[sheet]!;
  const kept = (s.merges ?? []).filter((m) => !overlaps(m, box));
  if (kept.length === (s.merges?.length ?? 0)) return book;
  const next: EditSheet = { ...s };
  if (kept.length) next.merges = kept;
  else delete next.merges;
  return { sheets: book.sheets.map((x, i) => (i === sheet ? next : x)) };
}
