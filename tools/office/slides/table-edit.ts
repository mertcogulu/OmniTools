/**
 * Table edits for the presentation editor (unit-tested): new tables, and rows and columns added
 * or removed with merged cells kept whole. Rows hold one cell per grid column; cells covered by a
 * spanning cell are there too, marked `merged`, as PPTX and ODP store them.
 */
import type { PptxCell, PptxTable } from "../pptx-writer";

/** Default cell size of a new table, in EMU: about 1.5 in by 0.4 in. */
const NEW_ROW = 370_840;
const EMPTY: PptxCell = { paragraphs: [] };

/** A table of `rows` × `cols` empty cells with thin borders, `width` wide, centred on (cx, cy). */
export function tableAt(cx: number, cy: number, rows: number, cols: number, width: number): PptxTable {
  const col = Math.round(width / cols);
  const h = NEW_ROW * rows;
  return {
    type: "table",
    x: Math.round(cx - (col * cols) / 2),
    y: Math.round(cy - h / 2),
    w: col * cols,
    h,
    columns: Array(cols).fill(col),
    rows: Array.from({ length: rows }, () => ({ height: NEW_ROW, cells: Array.from({ length: cols }, () => ({ paragraphs: [] })) })),
    border: { color: "000000", width: 12_700 },
  };
}

/** The cell that covers grid position (row, col): the spanning cell itself, or the one a merged cell belongs to. */
export function anchorOf(t: PptxTable, row: number, col: number): { row: number; col: number } {
  for (let r = row; r >= 0; r--) {
    for (let c = col; c >= 0; c--) {
      const cell = t.rows[r]?.cells[c];
      if (!cell || cell.merged) continue;
      if (r + (cell.rowSpan ?? 1) > row && c + (cell.span ?? 1) > col) return { row: r, col: c };
    }
  }
  return { row, col };
}

/** Spans of 1 are dropped, as PPTX and ODP leave them out. */
function tidy(t: PptxTable): PptxTable {
  for (const row of t.rows)
    for (const c of row.cells) {
      if (c.span === 1) delete c.span;
      if (c.rowSpan === 1) delete c.rowSpan;
    }
  return t;
}
const clone = (t: PptxTable): PptxTable => ({ ...t, columns: t.columns.slice(), rows: t.rows.map((r) => ({ ...r, cells: r.cells.map((c) => ({ ...c })) })) });
const style = (c: PptxCell): PptxCell => ({ paragraphs: [], ...(c.fill ? { fill: c.fill } : {}), ...(c.anchor ? { anchor: c.anchor } : {}) });

/**
 * A row added before row `at` (0 to the row count). Cells spanning across the new row grow
 * over it; the others are new empty cells styled like the row they are copied from.
 */
export function insertRow(t: PptxTable, at: number): PptxTable {
  const out = clone(t);
  const from = t.rows[Math.min(Math.max(at - 1, 0), t.rows.length - 1)];
  const cells: PptxCell[] = [];
  for (let c = 0; c < t.columns.length; c++) {
    // A cell from above that spans down past the new row grows over it.
    const a = at > 0 && at < t.rows.length ? anchorOf(t, at, c) : null;
    if (a && a.row < at) {
      if (a.col === c) out.rows[a.row]!.cells[a.col]!.rowSpan = (t.rows[a.row]!.cells[a.col]!.rowSpan ?? 1) + 1;
      cells.push({ paragraphs: [], merged: true });
      continue;
    }
    const ref = from?.cells[c];
    cells.push(ref ? style(ref) : { ...EMPTY });
  }
  out.rows.splice(at, 0, { height: from?.height ?? NEW_ROW, cells });
  out.h = t.h + (from?.height ?? NEW_ROW);
  return tidy(out);
}

/** Row `at` removed; cells spanning it shrink, and one starting in it moves its text down. */
export function deleteRow(t: PptxTable, at: number): PptxTable {
  if (t.rows.length <= 1 || at < 0 || at >= t.rows.length) return t;
  const out = clone(t);
  for (let c = 0; c < t.columns.length; c++) {
    const cell = t.rows[at]!.cells[c]!;
    if (cell.merged) {
      const a = anchorOf(t, at, c);
      // Only the column a spanning cell starts in counts it.
      if (a.row < at && a.col === c) out.rows[a.row]!.cells[a.col]!.rowSpan = Math.max(1, (t.rows[a.row]!.cells[a.col]!.rowSpan ?? 1) - 1);
    } else if ((cell.rowSpan ?? 1) > 1) {
      // The cell below takes over the text and the rest of the span.
      const below = out.rows[at + 1]!.cells;
      below[c] = { ...cell, rowSpan: (cell.rowSpan ?? 1) - 1 };
      for (let k = 1; k < (cell.span ?? 1); k++) below[c + k] = { paragraphs: [], merged: true };
    }
  }
  const height = t.rows[at]!.height;
  out.rows.splice(at, 1);
  out.h = Math.max(1, t.h - height);
  return tidy(out);
}

/**
 * A column added before column `at` (0 to the column count), as wide as the one next to it; the
 * table grows by that width, unless that takes its right edge past `maxRight`: then all columns
 * narrow in proportion so the table stays inside (or as wide as it was, if it was already past).
 * Cells spanning across the new column grow over it.
 */
export function insertColumn(t: PptxTable, at: number, maxRight = Infinity): PptxTable {
  const out = clone(t);
  const fromCol = Math.min(Math.max(at - 1, 0), t.columns.length - 1);
  const width = t.columns[fromCol] ?? Math.round(t.w / Math.max(1, t.columns.length));
  out.columns.splice(at, 0, width);
  out.w = t.w + width;
  const limit = Math.max(t.w, maxRight - t.x);
  if (out.w > limit) {
    const k = limit / out.w;
    out.columns = out.columns.map((w) => Math.max(1, Math.round(w * k)));
    // Rounding is settled on the last column, so the columns add up to the table's width.
    const rest = limit - out.columns.slice(0, -1).reduce((a, b) => a + b, 0);
    out.columns[out.columns.length - 1] = Math.max(1, rest);
    out.w = out.columns.reduce((a, b) => a + b, 0);
  }
  t.rows.forEach((row, r) => {
    const a = at > 0 && at < t.columns.length ? anchorOf(t, r, at) : null;
    let cell: PptxCell;
    if (a && a.col < at) {
      if (a.row === r) out.rows[r]!.cells[a.col]!.span = (t.rows[r]!.cells[a.col]!.span ?? 1) + 1;
      cell = { paragraphs: [], merged: true };
    } else {
      const ref = row.cells[fromCol];
      cell = ref && !ref.merged ? style(ref) : { ...EMPTY };
    }
    out.rows[r]!.cells.splice(at, 0, cell);
  });
  return tidy(out);
}

/** Column `at` removed; the table narrows by its width, cells spanning it shrink, and one starting in it moves its text right. */
export function deleteColumn(t: PptxTable, at: number): PptxTable {
  if (t.columns.length <= 1 || at < 0 || at >= t.columns.length) return t;
  const out = clone(t);
  t.rows.forEach((row, r) => {
    const cell = row.cells[at]!;
    if (cell.merged) {
      const a = anchorOf(t, r, at);
      if (a.col < at && a.row === r) out.rows[r]!.cells[a.col]!.span = Math.max(1, (t.rows[r]!.cells[a.col]!.span ?? 1) - 1);
    } else if ((cell.span ?? 1) > 1) {
      const right = out.rows[r]!.cells;
      right[at + 1] = { ...cell, span: (cell.span ?? 1) - 1 };
    }
  });
  for (const row of out.rows) row.cells.splice(at, 1);
  const width = t.columns[at]!;
  out.columns.splice(at, 1);
  out.w = Math.max(1, t.w - width);
  return tidy(out);
}

/** Whether a cell has text, so merging keeps it. */
const hasText = (c: PptxCell) => c.paragraphs.some((p) => p.runs.some((r) => r.text !== ""));

/**
 * The cell at (row, col) merged with the strip of cells to its right (`dir` "right") or below
 * ("down"): as tall (or as wide) as the cell, and as wide (or as tall) as the cells there need,
 * when every cell in that strip lies wholly inside it; the table unchanged otherwise. The text of
 * the absorbed cells is added after the cell's own, in reading order, as PowerPoint does.
 */
export function mergeCells(t: PptxTable, row: number, col: number, dir: "right" | "down"): PptxTable {
  const a = t.rows[row]?.cells[col];
  if (!a || a.merged) return t;
  const span = a.span ?? 1;
  const rowSpan = a.rowSpan ?? 1;
  // The strip: rows r0..r1-1 and columns c0..c1-1.
  const r0 = dir === "right" ? row : row + rowSpan;
  const c0 = dir === "right" ? col + span : col;
  let r1 = dir === "right" ? row + rowSpan : r0;
  let c1 = dir === "right" ? c0 : col + span;
  if (dir === "right" ? c0 >= t.columns.length : r0 >= t.rows.length) return t;
  if (dir === "right") for (let r = r0; r < r1; r++) c1 = Math.max(c1, c0 + (t.rows[r]!.cells[c0]!.merged ? 1 : (t.rows[r]!.cells[c0]!.span ?? 1)));
  else for (let c = c0; c < c1; c++) r1 = Math.max(r1, r0 + (t.rows[r0]!.cells[c]!.merged ? 1 : (t.rows[r0]!.cells[c]!.rowSpan ?? 1)));
  const absorbed: PptxCell[] = [];
  for (let r = r0; r < r1; r++)
    for (let c = c0; c < c1; c++) {
      const at = anchorOf(t, r, c);
      const b = t.rows[at.row]!.cells[at.col]!;
      if (at.row < r0 || at.col < c0 || at.row + (b.rowSpan ?? 1) > r1 || at.col + (b.span ?? 1) > c1) return t;
      if (at.row === r && at.col === c) absorbed.push(b);
    }
  const out = clone(t);
  const cell = out.rows[row]!.cells[col]!;
  if (dir === "right") cell.span = span + (c1 - c0);
  else cell.rowSpan = rowSpan + (r1 - r0);
  const texts = [a, ...absorbed].filter(hasText);
  if (texts.length) cell.paragraphs = texts.flatMap((c) => c.paragraphs);
  for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) out.rows[r]!.cells[c] = { paragraphs: [], merged: true };
  return tidy(out);
}

/** A merged cell split back into single cells: its text stays in the first, the others are empty and look like it. */
export function splitCell(t: PptxTable, row: number, col: number): PptxTable {
  const a = t.rows[row]?.cells[col];
  if (!a || a.merged || ((a.span ?? 1) === 1 && (a.rowSpan ?? 1) === 1)) return t;
  const out = clone(t);
  for (let r = row; r < row + (a.rowSpan ?? 1); r++)
    for (let c = col; c < col + (a.span ?? 1); c++) if (r !== row || c !== col) out.rows[r]!.cells[c] = style(a);
  const cell = out.rows[row]!.cells[col]!;
  delete cell.span;
  delete cell.rowSpan;
  return out;
}

/** The cell's fill colour set ("RRGGBB") or removed (null). */
export function fillCell(t: PptxTable, row: number, col: number, fill: string | null): PptxTable {
  const a = t.rows[row]?.cells[col];
  if (!a || a.merged || (a.fill ?? null) === fill) return t;
  const out = clone(t);
  const cell = out.rows[row]!.cells[col]!;
  if (fill) cell.fill = fill;
  else delete cell.fill;
  return out;
}
