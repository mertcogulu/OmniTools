/**
 * PDF to Excel (pure, unit-tested): finds tables in the positioned text of each page and turns
 * them into rows and columns.
 *
 * A PDF table is text placed at aligned positions, so columns are found from the gaps that no
 * cell crosses ("gutters"): pieces on one baseline are split into cells at gaps of about one
 * character, cells are placed in the column they start in, and a line holding only text in later
 * columns, closer to the previous line than rows usually are, is a wrapped cell and is joined to
 * the row above. Numbers written with thousands separators, a decimal comma, parentheses or a
 * trailing minus are turned into plain numbers.
 */
import { linesOf, median, repeatedLines, seg, type LayoutPage, type Line, type Seg } from "./layout";

export interface TableOptions {
  /** "tables": only regions of lines with two or more aligned cells; "all": every line of each page, one table per page. */
  mode: "tables" | "all";
  /** Leave out running headers, footers and page numbers. */
  dropRepeated: boolean;
  /** Decimal mark of the numbers; "auto" decides from the document. */
  decimal: "auto" | "." | ",";
}

export interface FoundTable {
  /** 0-based page index. */
  page: number;
  rows: string[][];
}

export interface TableStats {
  pages: number;
  /** Table regions found (in "all" mode too). */
  tables: number;
  rows: number;
  /** Cells turned into plain numbers. */
  numbers: number;
  removedLines: number;
  textlessPages: number;
  /** The decimal mark used. */
  decimal: "." | ",";
}

export interface TableResult {
  tables: FoundTable[];
  stats: TableStats;
}

interface Cell {
  x0: number;
  x1: number;
  text: string;
}
interface Row {
  y: number;
  size: number;
  cells: Cell[];
}

/** Re-splits a line into cells at gaps wider than about one character. */
function cellsOf(line: Line): Cell[] {
  const out: Cell[] = [];
  for (const s of line.segs) {
    let cur: Seg["runs"] = [];
    let end = -Infinity;
    const flush = () => {
      if (!cur.length) return;
      const g = seg(cur);
      if (g.text) out.push({ x0: g.x0, x1: g.x1, text: g.text });
      cur = [];
    };
    for (const r of s.runs) {
      if (!r.str.trim()) continue;
      // Text laid out with runs of spaces inside one piece (reports, monospace listings).
      const parts = r.str.split(/ {3,}|\t+/);
      if (parts.length > 1 && r.str.trim().length) {
        const charW = r.w / Math.max(1, r.str.length);
        let offset = 0;
        for (const part of r.str.split(/( {3,}|\t+)/)) {
          if (part && part.trim() && !/^( {3,}|\t+)$/.test(part)) {
            const lead = part.length - part.trimStart().length;
            const x = r.x + (offset + lead) * charW;
            const piece = { ...r, str: part.trim(), x, w: part.trim().length * charW };
            if (cur.length && x - end > r.size * 0.8) flush();
            cur.push(piece);
            end = Math.max(end, piece.x + piece.w);
            flush();
          }
          offset += part.length;
        }
        continue;
      }
      if (cur.length && r.x - end > Math.max(r.size, cur[0]!.size) * 0.8) flush();
      cur.push(r);
      end = Math.max(end, r.x + r.w);
    }
    flush();
  }
  return out;
}

/** Running text split by a column gap or wide justification: two or more cells of five words or more. */
const isProse = (r: Row) => r.cells.filter((c) => c.text.split(/\s+/).length >= 5).length >= 2;

/** Column boundaries: x ranges that (almost) no multi-cell row of the table covers. */
function columnsOf(rows: Row[]): { x0: number; x1: number }[] {
  const multi = rows.filter((r) => r.cells.length >= 2);
  const tabular = multi.filter((r) => !isProse(r));
  const source = tabular.length ? tabular : multi.length ? multi : rows;
  const lo = Math.floor(Math.min(...source.flatMap((r) => r.cells.map((c) => c.x0))));
  const hi = Math.ceil(Math.max(...source.flatMap((r) => r.cells.map((c) => c.x1))));
  const cover = new Uint16Array(Math.max(1, hi - lo + 1));
  for (const r of source) {
    for (const c of r.cells) for (let x = Math.max(lo, Math.floor(c.x0)); x <= Math.min(hi, Math.ceil(c.x1)); x++) cover[x - lo]!++;
  }
  // A heading spanning two columns may cross a gutter in a long table.
  const allowed = Math.floor(source.length * 0.2);
  const cols: { x0: number; x1: number }[] = [];
  let start = -1;
  for (let i = 0; i < cover.length; i++) {
    if (cover[i]! > allowed) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      cols.push({ x0: lo + start, x1: lo + i - 1 });
      start = -1;
    }
  }
  if (start >= 0) cols.push({ x0: lo + start, x1: hi });
  return cols.length ? cols : [{ x0: lo, x1: hi }];
}

/** Places each cell in the column its start falls in (or the nearest one). */
function place(row: Row, cols: { x0: number; x1: number }[]): string[] {
  const out = cols.map(() => "");
  for (const c of row.cells) {
    let best = 0;
    let dist = Infinity;
    for (let i = 0; i < cols.length; i++) {
      const col = cols[i]!;
      const d = c.x0 < col.x0 ? col.x0 - c.x0 : c.x0 > col.x1 ? c.x0 - col.x1 : 0;
      if (d < dist) {
        dist = d;
        best = i;
      }
    }
    out[best] = out[best] ? `${out[best]} ${c.text}` : c.text;
  }
  return out;
}

const NUMERIC = /^[-+−(]?\s*[\d.,\s\u00a0\u202f']+\s*\)?-?$/;

/** Joins wrapped cell lines into the row above and drops empty columns. */
function tableRows(rows: Row[]): string[][] {
  const cols = columnsOf(rows);
  const gaps = rows.slice(1).map((r, i) => r.y - rows[i]!.y);
  const rowGap = median(gaps.filter((g, i) => rows[i]!.cells.length >= 2 && rows[i + 1]!.cells.length >= 2)) || median(gaps);
  const out: string[][] = [];
  let prev: Row | null = null;
  for (const r of rows) {
    const cells = place(r, cols);
    const filled = cells.map((c, i) => (c ? i : -1)).filter((i) => i >= 0);
    const gap = prev ? r.y - prev.y : Infinity;
    const wrapped =
      out.length > 0 &&
      gap < Math.min(r.size * 1.35, rowGap * 0.85) &&
      filled.every((i) => !NUMERIC.test(cells[i]!)) &&
      (filled.length === 1 || !cells[0]);
    if (wrapped) {
      const last = out[out.length - 1]!;
      for (const i of filled) last[i] = last[i] ? `${last[i]} ${cells[i]}` : cells[i]!;
    } else out.push(cells);
    prev = r;
  }
  const used = cols.map((_, i) => out.some((row) => row[i]));
  return out.map((row) => row.filter((_, i) => used[i]));
}

/** Groups a page's rows into table regions: runs of multi-cell rows, allowing a few wrapped lines. */
function regions(rows: Row[]): Row[][] {
  const out: Row[][] = [];
  let cur: Row[] = [];
  let singles = 0;
  const close = () => {
    // Trailing single-cell lines belong to the text after the table.
    while (cur.length && cur[cur.length - 1]!.cells.length < 2) cur.pop();
    if (cur.filter((r) => r.cells.length >= 2).length >= 2) out.push(cur);
    cur = [];
    singles = 0;
  };
  for (const r of rows) {
    const last = cur[cur.length - 1];
    if (last && r.y - last.y > Math.max(r.size, last.size) * 2.6) close();
    if (isProse(r)) close();
    else if (r.cells.length >= 2) {
      cur.push(r);
      singles = 0;
    } else if (cur.length && ++singles <= 2) cur.push(r);
    else close();
  }
  close();
  return out;
}

const GROUP_DOT = /^\d{1,3}(,\d{3})+(\.\d+)?$/;
const GROUP_COMMA = /^\d{1,3}(\.\d{3})+(,\d+)?$/;
const DEC_DOT = /^\d+\.\d{1,2}$/;
const DEC_COMMA = /^\d+,\d{1,2}$/;

/** The decimal mark most numbers in the tables use. */
export function detectDecimal(cells: string[]): "." | "," {
  let dot = 0;
  let comma = 0;
  for (const raw of cells) {
    const s = raw.replace(/^[-+−(]\s*|\s*\)$|-$/g, "").replace(/[\s\u00a0\u202f']/g, "");
    if (GROUP_DOT.test(s) || DEC_DOT.test(s)) dot++;
    else if (GROUP_COMMA.test(s) || DEC_COMMA.test(s)) comma++;
  }
  return comma > dot ? "," : ".";
}

/**
 * A number in plain notation ("-1234.5") when the cell is one, else null. Accepts thousands
 * separators (the other mark, spaces or apostrophes in groups of three), a leading minus, plus or
 * U+2212, parentheses and a trailing minus for negatives. Leading zeros keep a cell as text.
 */
export function plainNumber(raw: string, decimal: "." | ","): string | null {
  let s = raw.trim();
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  if (/^[-−]/.test(s)) {
    negative = !negative;
    s = s.slice(1).trim();
  } else if (s.startsWith("+")) s = s.slice(1).trim();
  if (s.endsWith("-") && !negative) {
    negative = true;
    s = s.slice(0, -1).trim();
  }
  const group = decimal === "." ? "," : ".";
  const grouped = new RegExp(`^\\d{1,3}([${group === "." ? "\\." : ","}\\s\\u00a0\\u202f']\\d{3})+(${decimal === "." ? "\\." : ","}\\d+)?$`);
  const plain = new RegExp(`^\\d+(${decimal === "." ? "\\." : ","}\\d+)?$`);
  if (!grouped.test(s) && !plain.test(s)) return null;
  s = s.replace(/[.,\s\u00a0\u202f']/g, (m) => (m === decimal ? "." : ""));
  if (/^0\d/.test(s)) return null;
  if (s.replace(/\D/g, "").length > 15) return null;
  return (negative && !/^0(\.0+)?$/.test(s) ? "-" : "") + s;
}

export function extractTables(pages: LayoutPage[], o: TableOptions): TableResult {
  const perPage = pages.map((page) => ({ page, lines: linesOf(page) }));
  const drop = o.dropRepeated ? repeatedLines(perPage) : new Set<Line>();
  const stats: TableStats = { pages: pages.length, tables: 0, rows: 0, numbers: 0, removedLines: drop.size, textlessPages: 0, decimal: "." };
  const tables: FoundTable[] = [];
  perPage.forEach(({ lines }, page) => {
    if (!lines.length) stats.textlessPages++;
    const rows: Row[] = lines
      .filter((l) => !drop.has(l))
      .map((l) => ({ y: l.y, size: l.size, cells: cellsOf(l) }))
      .filter((r) => r.cells.length);
    if (!rows.length) return;
    const found = regions(rows);
    stats.tables += found.length;
    if (o.mode === "tables") {
      for (const g of found) tables.push({ page, rows: tableRows(g) });
      return;
    }
    // Every line: tables in their columns, other lines cell by cell from column A (so two
    // columns of text land in two sheet columns).
    const starts = new Map(found.map((g) => [g[0]!, g]));
    const inTable = new Set(found.flat());
    const out: string[][] = [];
    for (const r of rows) {
      const g = starts.get(r);
      if (g) out.push(...tableRows(g));
      else if (!inTable.has(r)) out.push(r.cells.map((c) => c.text));
    }
    tables.push({ page, rows: out });
  });
  const decimal = o.decimal === "auto" ? detectDecimal(tables.flatMap((t) => t.rows.flat())) : o.decimal;
  for (const t of tables) {
    for (const row of t.rows) {
      for (let i = 0; i < row.length; i++) {
        const n = row[i] ? plainNumber(row[i]!, decimal) : null;
        if (n !== null && n !== row[i]) {
          row[i] = n;
          stats.numbers++;
        } else if (n !== null) stats.numbers++;
      }
    }
  }
  stats.rows = tables.reduce((n, t) => n + t.rows.length, 0);
  stats.decimal = decimal;
  return { tables, stats };
}
