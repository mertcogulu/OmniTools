"use client";

/**
 * Spreadsheet editor (own code): a grid that only draws the cells in view, formulas recalculated
 * as you type, several sheets, undo, copy and paste; opens XLSX, XLS, ODS and CSV, and saves an
 * XLSX with its formulas, or the values as ODS, XLS or CSV.
 */
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownAZ,
  ArrowDownToLine,
  ArrowDownZA,
  ArrowRightToLine,
  Baseline,
  BetweenHorizontalStart,
  BetweenVerticalStart,
  Bold,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  DecimalsArrowLeft,
  DecimalsArrowRight,
  Download,
  Eraser,
  Grid2x2,
  Italic,
  MoveHorizontal,
  PaintBucket,
  PanelBottom,
  PanelLeft,
  PanelRight,
  PanelTop,
  Pencil,
  Plus,
  Redo2,
  RemoveFormatting,
  Search,
  Square,
  SquareDashed,
  Strikethrough,
  TableCellsMerge,
  TableCellsSplit,
  Trash2,
  Underline,
  Undo2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import { detectDelimiter, parseCsv, writeCsv } from "@/tools/data/csv";
import { decodeText } from "@/tools/text/read-text-file";
import type { ToolUiProps } from "@/tools/types";
import { readOds, writeOds } from "../ods";
import { readXls, writeXls, xlsLimits } from "../xls";
import { MAX_CELLS, isoToSerial, readXlsx, writeXlsx, type Sheet } from "../xlsx";
import { cellName, colName, displayValue, FUNCTIONS, isError, MAX_COLS, MAX_ROWS, parseFormula, shiftFormula, spanText } from "./formula";
import type { CellStyle } from "../cell-style";
import { MAX_COL_WIDTH, pxToWidth, widthToPx } from "../col-width";
import { borderCss, borderValue, EDGES, parseBorder, type BorderStyle, type Edge } from "../cell-border";
import { growToMerges, mergeIndex, overlaps } from "../merges";
import { changeDecimals, formatNumber } from "../num-format";
import { findMatches, replaceIn, stepMatch } from "./find";
import { currentRegion, looksLikeHeader, sortRange, type Range } from "./sort";
import { addSheet, bookFromSheets, Calculator, type CellEdit, deleteSheet, type EditBook, freeSheetName, insertDelete, isFormula, normalizeInput, pasteEdits, renameSheet, setCells, mergeCells, setStyles, unmergeCells, setWidths, sheetSize, valueSheets, xlsxSheets } from "./model";

type Ui = Record<string, string>;
/** Colours offered for text and for fills, with the message key of each one's name. */
const TEXT_COLORS = [
  ["C00000", "cDarkRed"],
  ["FF0000", "cRed"],
  ["E36C09", "cOrange"],
  ["00B050", "cGreen"],
  ["0070C0", "cBlue"],
  ["002060", "cDarkBlue"],
  ["7030A0", "cPurple"],
  ["7F7F7F", "cGray"],
] as const;
/** The border buttons: which edges of the selection each one draws, with its message key and icon. */
const BORDER_PRESETS = [
  ["all", "borderAll", Grid2x2],
  ["outside", "borderOutside", Square],
  ["top", "borderTop", PanelTop],
  ["bottom", "borderBottom", PanelBottom],
  ["left", "borderLeft", PanelLeft],
  ["right", "borderRight", PanelRight],
  ["none", "borderNone", SquareDashed],
] as const;
type BorderPreset = (typeof BORDER_PRESETS)[number][0];
/** The line styles offered for borders, with their message keys. */
const BORDER_LINES = [
  ["thin", "lineThin"],
  ["medium", "lineMedium"],
  ["thick", "lineThick"],
  ["dashed", "lineDashed"],
  ["dotted", "lineDotted"],
  ["double", "lineDouble"],
] as const;
/** 1 March 2024, 14:30, as an Excel serial: the example dates and times show. */
const DATE_SAMPLE = 45352 + 14.5 / 24;
/** Number formats offered, with the message key of each one's name and the number its example shows. */
const NUMBER_FORMATS = [
  ["#,##0.00", "fmtNumber", 1234.5],
  ["#,##0", "fmtInteger", 1234.5],
  ["0%", "fmtPercent", 0.125],
  ["0.00%", "fmtPercent", 0.125],
  ['"$"#,##0.00', "fmtCurrency", 1234.5],
  ['#,##0.00 "€"', "fmtCurrency", 1234.5],
  ['"£"#,##0.00', "fmtCurrency", 1234.5],
  ['#,##0.00 "₺"', "fmtCurrency", 1234.5],
  ['#,##0.00 "₽"', "fmtCurrency", 1234.5],
  ["0.00E+00", "fmtScientific", 1234.5],
  ["yyyy-mm-dd", "fmtDate", DATE_SAMPLE],
  ["dd.mm.yyyy", "fmtDate", DATE_SAMPLE],
  ["dd/mm/yyyy", "fmtDate", DATE_SAMPLE],
  ["m/d/yyyy", "fmtDate", DATE_SAMPLE],
  ["d mmmm yyyy", "fmtDate", DATE_SAMPLE],
  ["dd.mm.yyyy hh:mm", "fmtDateTime", DATE_SAMPLE],
  ["hh:mm", "fmtTime", DATE_SAMPLE],
  ["h:mm AM/PM", "fmtTime", DATE_SAMPLE],
  ["[h]:mm:ss", "fmtDuration", 1.5],
] as const;
const FILL_COLORS = [
  ["FFFF00", "cYellow"],
  ["FCE4D6", "cLightOrange"],
  ["FFC7CE", "cLightRed"],
  ["C6EFCE", "cLightGreen"],
  ["DDEBF7", "cLightBlue"],
  ["D9D9D9", "cLightGray"],
] as const;
type SaveFormat = "xlsx" | "ods" | "csv" | "xls";
/** The active cell and the other corner of the selected block. */
interface Selection {
  row: number;
  col: number;
  row2: number;
  col2: number;
}
interface Editing {
  sheet: number;
  row: number;
  col: number;
  draft: string;
  /** "type": started by typing, arrow keys finish it; "edit": F2 or double-click, arrow keys move the caret. */
  mode: "type" | "edit";
  where: "cell" | "bar";
}

const ROW_H = 28;
const COL_W = 112;
/** Rows looked at when a column is fitted to its text. */
const FIT_ROWS = 20_000;
const HEAD_W = 56;
const HISTORY = 100;
const MAX_BLOCK = 1_000_000;
const MIME: Record<SaveFormat, string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  csv: "text/csv",
  xls: "application/vnd.ms-excel",
};
const ARROWS: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const box = (s: Selection) => ({ top: Math.min(s.row, s.row2), bottom: Math.max(s.row, s.row2), left: Math.min(s.col, s.col2), right: Math.max(s.col, s.col2) });
const single = (row: number, col: number): Selection => ({ row, col, row2: row, col2: col });

/** The selection's name: its cell, or the range it covers (grown over merged cells, as `b` is). */
function selectionName(s: Selection, b = box(s)): string {
  return s.row === s.row2 && s.col === s.col2 ? cellName(s.row, s.col) : `${cellName(b.top, b.left)}:${cellName(b.bottom, b.right)}`;
}

export function SpreadsheetEditorTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const nf = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 10 }), [locale]);
  const [history, setHistory] = useState(() => ({ books: [{ sheets: [{ name: `${ui.sheetBase}1`, cells: [] }] }] as EditBook[], at: 0 }));
  const book = history.books[history.at]!;
  const [sheetState, setSheet] = useState(0);
  const sheet = Math.min(sheetState, book.sheets.length - 1);
  const [sel, setSel] = useState<Selection>(single(0, 0));
  const [editing, setEditingState] = useState<Editing | null>(null);
  const [scroll, setScroll] = useState({ top: 0, left: 0 });
  const [view, setView] = useState({ w: 900, h: 480 });
  const [fileName, setFileName] = useState<string | null>(null);
  const [saveFormat, setSaveFormat] = useState<SaveFormat>("xlsx");
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [sorting, setSorting] = useState<{ range: Range; header: boolean; key: number } | null>(null);
  const sortFirstRef = useRef<HTMLSelectElement>(null);
  const [widthPanel, setWidthPanel] = useState<{ from: number; to: number; draft: string; invalid: boolean } | null>(null);
  const widthInputRef = useRef<HTMLInputElement>(null);
  const [finding, setFinding] = useState<{ query: string; replacement: string; matchCase: boolean; wholeCell: boolean; replacing: boolean } | null>(null);
  const [colorPanel, setColorPanel] = useState<null | "color" | "fill" | "border">(null);
  const [borderLine, setBorderLine] = useState<BorderStyle>("thin");
  const [borderColor, setBorderColor] = useState("");
  const [findNote, setFindNote] = useState<string | null>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const colHeadRef = useRef<HTMLDivElement>(null);
  const rowHeadRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLInputElement>(null);
  const cellInputRef = useRef<HTMLInputElement>(null);
  const editRef = useRef<Editing | null>(null);
  const clip = useRef<{ text: string; block: string[][]; row: number; col: number; shift: boolean } | null>(null);
  const drag = useRef(false);
  const pointerType = useRef("mouse");

  const calc = useMemo(() => new Calculator(book), [book]);
  const sortOpen = sorting !== null;
  useEffect(() => {
    if (sortOpen) sortFirstRef.current?.focus();
  }, [sortOpen]);
  const widthOpen = widthPanel !== null;
  useEffect(() => {
    if (!widthOpen) return;
    widthInputRef.current?.focus();
    widthInputRef.current?.select();
  }, [widthOpen]);
  const findOpen = finding !== null;
  useEffect(() => {
    if (!findOpen) return;
    findRef.current?.focus();
    findRef.current?.select();
  }, [findOpen]);
  const cells = book.sheets[sheet]!.cells;
  const used = useMemo(() => sheetSize(book.sheets[sheet]!), [book, sheet]);
  // Merged cells: a selection grows to hold every merged range it touches, as in Excel.
  const merges = book.sheets[sheet]!.merges;
  const mergeOf = useMemo(() => mergeIndex(merges), [merges]);
  const mergeEnd = useMemo(() => (merges ?? []).reduce((e, m) => ({ row: Math.max(e.row, m.bottom + 1), col: Math.max(e.col, m.right + 1) }), { row: 0, col: 0 }), [merges]);
  const b = growToMerges(box(sel), merges);
  const rows = Math.min(MAX_ROWS, Math.max(100, used.rows, b.bottom + 1, mergeEnd.row) + 50);
  const cols = Math.min(MAX_COLS, Math.max(26, used.cols, b.right + 1, mergeEnd.col) + 10);
  /* ----- column widths: each column's left edge, with the one being dragged at its live width ----- */
  const [resize, setResize] = useState<{ col: number; px: number } | null>(null);
  const resizeStart = useRef<{ col: number; x: number; px: number } | null>(null);
  const widths = book.sheets[sheet]!.widths;
  const lefts = useMemo(() => {
    const out = [0];
    for (let c = 0; c < cols; c++) out.push(out[c]! + (resize?.col === c ? resize.px : widths?.[c] ? Math.max(4, widthToPx(widths[c]!)) : COL_W));
    return out;
  }, [widths, cols, resize]);
  const leftsRef = useRef(lefts);
  useLayoutEffect(() => {
    leftsRef.current = lefts;
  }, [lefts]);
  const colW = (c: number) => lefts[c + 1]! - lefts[c]!;
  /** The column at x pixels from the grid's left edge. */
  const colAtX = (x: number) => {
    let lo = 0;
    let hi = cols - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lefts[mid]! <= x) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };

  const setEditing = (e: Editing | null) => {
    editRef.current = e;
    setEditingState(e);
  };
  const apply = useCallback((f: (bk: EditBook) => EditBook) => {
    setHistory((h) => {
      const cur = h.books[h.at]!;
      const next = f(cur);
      if (next === cur) return h;
      const books = [...h.books.slice(Math.max(0, h.at + 1 - HISTORY), h.at + 1), next];
      return { books, at: books.length - 1 };
    });
    setDirty(true);
  }, []);
  const undo = () => setHistory((h) => (h.at > 0 ? { ...h, at: h.at - 1 } : h));
  const redo = () => setHistory((h) => (h.at < h.books.length - 1 ? { ...h, at: h.at + 1 } : h));
  const focusGrid = () => bodyRef.current?.focus({ preventScroll: true });

  /* ----- viewport ----- */

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setView({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const onScroll = () => {
    const el = bodyRef.current!;
    if (colHeadRef.current) colHeadRef.current.style.transform = `translateX(${-el.scrollLeft}px)`;
    if (rowHeadRef.current) rowHeadRef.current.style.transform = `translateY(${-el.scrollTop}px)`;
    setScroll({ top: el.scrollTop, left: el.scrollLeft });
  };
  // Keep the moving corner of the selection in view.
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const top = sel.row2 * ROW_H;
    const left = leftsRef.current[sel.col2] ?? 0;
    const width = (leftsRef.current[sel.col2 + 1] ?? left + COL_W) - left;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_H - el.clientHeight;
    if (left < el.scrollLeft || width > el.clientWidth) el.scrollLeft = left;
    else if (left + width > el.scrollLeft + el.clientWidth) el.scrollLeft = left + width - el.clientWidth;
  }, [sel.row2, sel.col2, sheet]);
  // Put the caret at the end when editing starts in a cell.
  const editKey = editing?.where === "cell" ? `${editing.sheet}:${editing.row}:${editing.col}` : null;
  useLayoutEffect(() => {
    const el = cellInputRef.current;
    if (!editKey || !el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, [editKey]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const r0 = Math.max(0, Math.floor(scroll.top / ROW_H) - 3);
  const r1 = Math.min(rows - 1, Math.ceil((scroll.top + view.h) / ROW_H) + 3);
  const c0 = Math.max(0, colAtX(scroll.left) - 1);
  const c1 = Math.min(cols - 1, colAtX(scroll.left + view.w) + 1);

  /* ----- selection and editing ----- */

  /** A single selected cell: a cell inside a merged range selects its top-left cell. */
  const pick = (row: number, col: number): Selection => {
    const m = mergeOf(row, col);
    return m ? single(m.top, m.left) : single(row, col);
  };
  /** Where a step from a cell starts: the far edge of its merged range in the step's direction. */
  const stepFrom = (row: number, col: number, dr: number, dc: number) => {
    const m = mergeOf(row, col);
    return m ? { row: dr > 0 ? m.bottom : dr < 0 ? m.top : row, col: dc > 0 ? m.right : dc < 0 ? m.left : col } : { row, col };
  };
  const go = (row: number, col: number, extend = false) => {
    row = clamp(row, 0, MAX_ROWS - 1);
    col = clamp(col, 0, MAX_COLS - 1);
    setSel((s) => (extend ? { ...s, row2: row, col2: col } : pick(row, col)));
  };
  const commit = (move?: [number, number]) => {
    const ed = editRef.current;
    if (!ed) return;
    setEditing(null);
    const raw = normalizeInput(ed.draft);
    apply((bk) => {
      const s = bk.sheets[ed.sheet];
      if (!s || (s.cells[ed.row]?.[ed.col] ?? "") === raw) return bk;
      return setCells(bk, ed.sheet, [{ row: ed.row, col: ed.col, raw }]);
    });
    if (move) go(ed.row + move[0], ed.col + move[1]);
    focusGrid();
  };
  const cancel = () => {
    setEditing(null);
    focusGrid();
  };
  const startEdit = (mode: Editing["mode"], draft?: string, at: { row: number; col: number } = sel) => {
    setEditing({ sheet, row: at.row, col: at.col, draft: draft ?? cells[at.row]?.[at.col] ?? "", mode, where: "cell" });
  };
  const clearSelection = () => {
    const edits: CellEdit[] = [];
    for (let r = b.top; r <= Math.min(b.bottom, cells.length - 1); r++) {
      const line = cells[r]!;
      for (let c = b.left; c <= Math.min(b.right, line.length - 1); c++) if (line[c] !== "") edits.push({ row: r, col: c, raw: "" });
    }
    if (edits.length) apply((bk) => setCells(bk, sheet, edits));
  };
  /* ----- cell formatting ----- */
  const activeStyle = book.sheets[sheet]!.styles?.[sel.row]?.[sel.col];
  /** Changes the formatting of the selected cells (at most a million of them): one step of undo. */
  const formatCells = (f: (s: CellStyle | undefined, row: number, col: number) => CellStyle | undefined) => {
    commit();
    const bottom = Math.min(b.bottom, b.top + Math.max(1, Math.floor(1_000_000 / (b.right - b.left + 1))) - 1);
    apply((bk) => setStyles(bk, sheet, b.top, b.left, bottom, b.right, f));
  };
  /** Bold, italic, underline or strikethrough on or off for the selection, by what the active cell has (as in Excel). */
  const toggleStyle = (key: "bold" | "italic" | "underline" | "strike") => {
    const on = !activeStyle?.[key];
    formatCells((st) => {
      const next: CellStyle = { ...st };
      next[key] = on ? true : undefined;
      return next;
    });
  };
  /** Aligns the selection; the active cell's own alignment again goes back to aligning by the value's type. */
  const alignCells = (align: "left" | "center" | "right") => {
    const value = activeStyle?.align === align ? undefined : align;
    formatCells((st) => ({ ...st, align: value }));
  };
  /** Merges the selection into one cell, or splits the merged cells it touches. */
  const mergeSelection = () => {
    commit();
    if ((merges ?? []).some((m) => overlaps(m, b))) apply((bk) => unmergeCells(bk, sheet, b));
    else if ((b.bottom - b.top + 1) * (b.right - b.left + 1) <= MAX_BLOCK) apply((bk) => mergeCells(bk, sheet, b));
  };
  const selectionMerged = (merges ?? []).some((m) => overlaps(m, b));
  const setNumberFormat = (code: string) => formatCells((st) => ({ ...st, numFmt: code || undefined }));
  /** One more or one fewer decimal place: from the cell's format, or else from the decimals its number shows. */
  const stepDecimals = (step: 1 | -1) =>
    formatCells((st, r, c) => {
      let code = st?.numFmt;
      if (!code) {
        // A date or time without a format keeps it: decimal places don't apply.
        if (isoToSerial(cells[r]?.[c] ?? "")) return st;
        const v = calc.value(sheet, r, c);
        if (v !== null && typeof v !== "number") return st;
        const shown = typeof v === "number" ? (calc.display(sheet, r, c).split(".")[1] ?? "").replace(/e.*$/i, "").length : 0;
        code = shown ? `0.${"0".repeat(shown)}` : "0";
      }
      return { ...st, numFmt: changeDecimals(code, step) };
    });
  const openColor = (kind: "color" | "fill" | "border") => {
    setSorting(null);
    setFinding(null);
    setWidthPanel(null);
    setColorPanel(colorPanel === kind ? null : kind);
  };
  const closeColor = () => {
    setColorPanel(null);
    focusGrid();
  };
  /** Draws the chosen line on the edges of the selection a border button names, or takes the borders away. */
  const borderCells = (preset: BorderPreset) => {
    const line = borderValue(borderLine, borderColor || null);
    formatCells((st, r, c) => {
      const next: CellStyle = { ...st };
      if (preset === "none") for (const e of EDGES) delete next[e];
      const on: Record<Edge, boolean> = {
        borderTop: preset === "all" || ((preset === "outside" || preset === "top") && r === b.top),
        borderBottom: preset === "all" || ((preset === "outside" || preset === "bottom") && r === b.bottom),
        borderLeft: preset === "all" || ((preset === "outside" || preset === "left") && c === b.left),
        borderRight: preset === "all" || ((preset === "outside" || preset === "right") && c === b.right),
      };
      for (const e of EDGES) if (on[e]) next[e] = line;
      return next;
    });
    closeColor();
  };
  const colorCells = (kind: "color" | "fill", hex: string | null) => {
    formatCells((st) => {
      const next: CellStyle = { ...st };
      next[kind] = hex ?? undefined;
      return next;
    });
    closeColor();
  };
  const fill = (dir: "down" | "right") => {
    const edits: CellEdit[] = [];
    if ((b.bottom - b.top + 1) * (b.right - b.left + 1) > MAX_BLOCK) return;
    if (dir === "down")
      for (let c = b.left; c <= b.right; c++) {
        const src = cells[b.top]?.[c] ?? "";
        for (let r = b.top + 1; r <= b.bottom; r++) edits.push({ row: r, col: c, raw: isFormula(src) ? shiftFormula(src, r - b.top, 0) : src });
      }
    else
      for (let r = b.top; r <= b.bottom; r++) {
        const src = cells[r]?.[b.left] ?? "";
        for (let c = b.left + 1; c <= b.right; c++) edits.push({ row: r, col: c, raw: isFormula(src) ? shiftFormula(src, 0, c - b.left) : src });
      }
    if (edits.length) apply((bk) => setCells(bk, sheet, edits));
  };
  /** Opens the sort panel for the selection, or for the block of data around a single selected cell. */
  const openSort = () => {
    commit();
    setFinding(null);
    setWidthPanel(null);
    setColorPanel(null);
    const range: Range = b.top === b.bottom && b.left === b.right ? currentRegion(cells, sel.row, sel.col) : { ...b };
    setSel({ row: range.top, col: range.left, row2: range.bottom, col2: range.right });
    setSorting({ range, header: looksLikeHeader(cells, range, (r, c) => calc.value(sheet, r, c)), key: clamp(sel.col, range.left, range.right) });
  };
  const closeSort = () => {
    setSorting(null);
    focusGrid();
  };
  // Rows with merged cells can't be sorted, as in Excel.
  const sortBlocked = !!sorting && (merges ?? []).some((m) => overlaps(m, sorting.header ? { ...sorting.range, top: sorting.range.top + 1 } : sorting.range));
  const doSort = (descending: boolean) => {
    if (!sorting) return;
    const { range, header, key } = sorting;
    const rows: Range = header ? { ...range, top: range.top + 1 } : range;
    if (sortBlocked) return;
    if (rows.bottom > rows.top && (rows.bottom - rows.top + 1) * (rows.right - rows.left + 1) <= MAX_BLOCK)
      apply((bk) => {
        const c = new Calculator(bk);
        return sortRange(bk, sheet, rows, key, descending, (r, col) => c.value(sheet, r, col), locale);
      });
    closeSort();
  };
  /* ----- column widths ----- */
  /** A column's width fitted to the text it shows (the default width when it shows none). */
  /** What a cell shows: its value, in its number format if it has one. */
  const shownText = (r: number, c: number) => {
    const v = calc.value(sheet, r, c);
    const code = book.sheets[sheet]!.styles?.[r]?.[c]?.numFmt;
    return (typeof v === "number" && code && formatNumber(v, code, locale)?.text) || calc.display(sheet, r, c);
  };
  const fitWidth = (c: number, measure: CanvasRenderingContext2D) => {
    let widest = 0;
    for (let r = 0; r < Math.min(used.rows, FIT_ROWS); r++) {
      // A merged cell spanning columns is left out, as in Excel.
      const m = mergeOf(r, c);
      if (!cells[r]?.[c] || (m && m.left !== m.right)) continue;
      for (const line of shownText(r, c).split("\n")) widest = Math.max(widest, measure.measureText(line).width);
    }
    // The cell's padding on both sides, and a little room.
    return widest ? pxToWidth(Math.ceil(widest) + 16) : 0;
  };
  const fitColumns = (from: number, to: number) => {
    const measure = document.createElement("canvas").getContext("2d");
    if (!measure || !bodyRef.current) return;
    measure.font = `14px ${getComputedStyle(bodyRef.current).fontFamily}`;
    const fitted = Array.from({ length: to - from + 1 }, (_, i) => fitWidth(from + i, measure));
    apply((bk) => fitted.reduce((out, w, i) => setWidths(out, sheet, from + i, from + i, w), bk));
  };
  const startResize = (e: PointerEvent<HTMLDivElement>, c: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    commit();
    e.currentTarget.setPointerCapture(e.pointerId);
    resizeStart.current = { col: c, x: e.clientX, px: colW(c) };
    setResize({ col: c, px: colW(c) });
  };
  const draggedPx = (e: PointerEvent<HTMLDivElement>, st: { x: number; px: number }) => clamp(Math.round(st.px + e.clientX - st.x), 4, widthToPx(MAX_COL_WIDTH));
  const moveResize = (e: PointerEvent<HTMLDivElement>) => {
    const st = resizeStart.current;
    if (st) setResize({ col: st.col, px: draggedPx(e, st) });
  };
  const endResize = (e: PointerEvent<HTMLDivElement>) => {
    const st = resizeStart.current;
    if (!st) return;
    resizeStart.current = null;
    setResize(null);
    const px = draggedPx(e, st);
    if (px !== st.px) apply((bk) => setWidths(bk, sheet, st.col, st.col, pxToWidth(px)));
    focusGrid();
  };
  const openWidth = () => {
    commit();
    setFinding(null);
    setSorting(null);
    setColorPanel(null);
    // The panel changes every selected column.
    const current = widths?.[sel.col] || pxToWidth(COL_W);
    setWidthPanel({ from: b.left, to: b.right, draft: String(Math.round(current * 100) / 100), invalid: false });
  };
  const closeWidth = () => {
    setWidthPanel(null);
    focusGrid();
  };
  const applyWidth = (how: "set" | "fit" | "default") => {
    if (!widthPanel) return;
    const { from, to, draft } = widthPanel;
    if (how === "fit") fitColumns(from, to);
    else if (how === "default") apply((bk) => setWidths(bk, sheet, from, to, 0));
    else {
      const w = Number(draft.replace(",", "."));
      if (!(w >= 0.5 && w <= MAX_COL_WIDTH)) return setWidthPanel({ ...widthPanel, invalid: true });
      apply((bk) => setWidths(bk, sheet, from, to, w));
    }
    closeWidth();
  };

  /* ----- find and replace ----- */
  const findOpts = finding ? { matchCase: finding.matchCase, wholeCell: finding.wholeCell } : { matchCase: false, wholeCell: false };
  const matches = finding ? findMatches(cells, finding.query, findOpts) : [];
  const matchAt = matches.findIndex((m) => m.row === sel.row && m.col === sel.col);
  const openFind = (replacing: boolean) => {
    commit();
    setFindNote(null);
    setSorting(null);
    setWidthPanel(null);
    setColorPanel(null);
    setFinding((f) => (f ? { ...f, replacing: f.replacing || replacing } : { query: "", replacement: "", matchCase: false, wholeCell: false, replacing }));
    findRef.current?.focus();
    findRef.current?.select();
  };
  const closeFind = () => {
    setFinding(null);
    setFindNote(null);
    focusGrid();
  };
  const findStep = (back: boolean) => {
    const next = stepMatch(matches, { row: sel.row, col: sel.col }, back);
    setFindNote(null);
    if (next) setSel(pick(next.row, next.col));
  };
  const replaceOne = () => {
    if (!finding) return;
    if (matchAt < 0) return findStep(false);
    const raw = cells[sel.row]![sel.col]!;
    const next = normalizeInput(replaceIn(raw, finding.query, finding.replacement, findOpts));
    if (next !== raw) apply((bk) => setCells(bk, sheet, [{ row: sel.row, col: sel.col, raw: next }]));
    // The next match after this cell, among the cells as they will be.
    const after = matches.filter((m) => m.row !== sel.row || m.col !== sel.col);
    const step = stepMatch(after, { row: sel.row, col: sel.col }, false);
    if (step) setSel(pick(step.row, step.col));
    setFindNote(null);
  };
  const replaceAll = () => {
    if (!finding || !matches.length) return;
    const edits: CellEdit[] = matches.map((m) => ({ ...m, raw: normalizeInput(replaceIn(cells[m.row]![m.col]!, finding.query, finding.replacement, findOpts)) }));
    apply((bk) => setCells(bk, sheet, edits));
    setFindNote(format(ui.findReplaced!, { count: edits.length }));
  };
  const lines = (axis: "row" | "col", insert: boolean) => {
    const at = axis === "row" ? b.top : b.left;
    const n = axis === "row" ? b.bottom - b.top + 1 : b.right - b.left + 1;
    apply((bk) => insertDelete(bk, sheet, axis, at, insert ? n : -n));
  };
  const switchSheet = (i: number) => {
    commit();
    setSheet(i);
    setSel(single(0, 0));
    bodyRef.current?.scrollTo(0, 0);
  };

  const onGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== bodyRef.current) return;
    const k = e.key;
    // Ctrl or Cmd shortcuts; Ctrl+Alt is AltGr on Windows keyboards and types characters.
    const shortcut = (e.ctrlKey || e.metaKey) && !(e.ctrlKey && e.altKey);
    const arrow = ARROWS[k];
    if (arrow) {
      e.preventDefault();
      // A selection grows from the edge of what it already holds; a cell steps out of its merged range.
      const from = e.shiftKey
        ? {
            row: arrow[0] > 0 && sel.row2 >= sel.row ? b.bottom : arrow[0] < 0 && sel.row2 <= sel.row ? b.top : sel.row2,
            col: arrow[1] > 0 && sel.col2 >= sel.col ? b.right : arrow[1] < 0 && sel.col2 <= sel.col ? b.left : sel.col2,
          }
        : stepFrom(sel.row, sel.col, arrow[0], arrow[1]);
      const fromR = shortcut ? (e.shiftKey ? sel.row2 : sel.row) : from.row;
      const fromC = shortcut ? (e.shiftKey ? sel.col2 : sel.col) : from.col;
      if (shortcut) {
        const r = arrow[0] < 0 ? 0 : arrow[0] > 0 ? Math.max(used.rows - 1, fromR) : fromR;
        const c = arrow[1] < 0 ? 0 : arrow[1] > 0 ? Math.max(used.cols - 1, fromC) : fromC;
        go(r, c, e.shiftKey);
      } else go(fromR + arrow[0], fromC + arrow[1], e.shiftKey);
      return;
    }
    const page = Math.max(1, Math.floor(view.h / ROW_H) - 1);
    if (k === "PageDown" || k === "PageUp") {
      e.preventDefault();
      go((e.shiftKey ? sel.row2 : sel.row) + (k === "PageDown" ? page : -page), e.shiftKey ? sel.col2 : sel.col, e.shiftKey);
    } else if (k === "Home") {
      e.preventDefault();
      go(shortcut ? 0 : sel.row, 0, e.shiftKey);
    } else if (k === "End" && shortcut) {
      e.preventDefault();
      go(Math.max(0, used.rows - 1), Math.max(0, used.cols - 1), e.shiftKey);
    } else if (k === "Enter") {
      e.preventDefault();
      const step = e.shiftKey ? -1 : 1;
      go(stepFrom(sel.row, sel.col, step, 0).row + step, sel.col);
    } else if (k === "Tab") {
      e.preventDefault();
      const step = e.shiftKey ? -1 : 1;
      go(sel.row, stepFrom(sel.row, sel.col, 0, step).col + step);
    } else if (k === "F2") {
      e.preventDefault();
      startEdit("edit");
    } else if (k === "Delete" || k === "Backspace") {
      e.preventDefault();
      clearSelection();
    } else if (shortcut) {
      const lower = k.toLowerCase();
      if (lower === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (lower === "y") {
        e.preventDefault();
        redo();
      } else if (lower === "a") {
        e.preventDefault();
        setSel({ row: 0, col: 0, row2: Math.max(0, used.rows - 1), col2: Math.max(0, used.cols - 1) });
      } else if (lower === "d") {
        e.preventDefault();
        fill("down");
      } else if (lower === "b" || lower === "i" || lower === "u") {
        e.preventDefault();
        toggleStyle(lower === "b" ? "bold" : lower === "i" ? "italic" : "underline");
      } else if (lower === "f" || lower === "h") {
        e.preventDefault();
        openFind(lower === "h");
      }
    } else if (k.length === 1) {
      e.preventDefault();
      startEdit("type", k);
    }
  };
  const onEditorKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const ed = editRef.current;
    if (!ed) return;
    if (e.key === "Enter") {
      e.preventDefault();
      commit([e.shiftKey ? -1 : 1, 0]);
    } else if (e.key === "Tab") {
      e.preventDefault();
      commit([0, e.shiftKey ? -1 : 1]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      cancel();
    } else if (ARROWS[e.key] && ed.mode === "type" && ed.where === "cell" && !e.shiftKey && !isFormula(ed.draft)) {
      e.preventDefault();
      commit(ARROWS[e.key]);
    }
  };
  const onDraft = (draft: string) => {
    if (editRef.current) setEditing({ ...editRef.current, draft });
  };

  /* ----- mouse and touch ----- */

  const cellAt = (e: { clientX: number; clientY: number }, insideOnly: boolean) => {
    const el = bodyRef.current!;
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (insideOnly && (x < 0 || y < 0 || x >= el.clientWidth || y >= el.clientHeight)) return null;
    return { row: clamp(Math.floor((y + el.scrollTop) / ROW_H), 0, rows - 1), col: colAtX(x + el.scrollLeft) };
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    pointerType.current = e.pointerType;
    if (e.target === cellInputRef.current || e.pointerType !== "mouse" || e.button !== 0) return;
    const hit = cellAt(e, true);
    if (!hit) return;
    e.preventDefault();
    commit();
    focusGrid();
    setSel((s) => (e.shiftKey ? { ...s, row2: hit.row, col2: hit.col } : pick(hit.row, hit.col)));
    drag.current = true;
    bodyRef.current!.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const hit = cellAt(e, false)!;
    setSel((s) => (s.row2 === hit.row && s.col2 === hit.col ? s : { ...s, row2: hit.row, col2: hit.col }));
  };
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    if (pointerType.current === "mouse" || e.target === cellInputRef.current) return;
    const hit = cellAt(e, true);
    if (!hit) return;
    commit();
    setSel(pick(hit.row, hit.col));
  };
  const onDoubleClick = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target === cellInputRef.current) return;
    const hit = cellAt(e, true);
    if (!hit) return;
    const at = pick(hit.row, hit.col);
    setSel(at);
    startEdit("edit", undefined, { row: at.row, col: at.col });
  };
  const selectLine = (axis: "row" | "col", i: number, extend: boolean) => {
    commit();
    focusGrid();
    if (axis === "col") setSel((s) => (extend ? { row: 0, col: s.col, row2: rows - 1, col2: i } : { row: 0, col: i, row2: rows - 1, col2: i }));
    else setSel((s) => (extend ? { row: s.row, col: 0, row2: i, col2: cols - 1 } : { row: i, col: 0, row2: i, col2: cols - 1 }));
  };

  /* ----- clipboard ----- */

  const onCopy = (e: ClipboardEvent<HTMLDivElement>, cut = false) => {
    if (e.target !== bodyRef.current) return;
    e.preventDefault();
    const bottom = Math.min(b.bottom, Math.max(b.top, used.rows - 1));
    const right = Math.min(b.right, Math.max(b.left, used.cols - 1));
    if ((bottom - b.top + 1) * (right - b.left + 1) > MAX_BLOCK) return;
    const block: string[][] = [];
    const shown: string[][] = [];
    for (let r = b.top; r <= bottom; r++) {
      const rawLine: string[] = [];
      const shownLine: string[] = [];
      for (let c = b.left; c <= right; c++) {
        rawLine.push(cells[r]?.[c] ?? "");
        shownLine.push(calc.display(sheet, r, c));
      }
      block.push(rawLine);
      shown.push(shownLine);
    }
    const text = writeCsv(shown, { delimiter: "\t", lineEnding: "\r\n" }).replace(/\r\n$/, "");
    e.clipboardData.setData("text/plain", text);
    clip.current = { text, block, row: b.top, col: b.left, shift: !cut };
    if (cut) clearSelection();
  };
  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    if (e.target !== bodyRef.current) return;
    const text = e.clipboardData.getData("text/plain");
    if (!text) return;
    e.preventDefault();
    const own = clip.current && clip.current.text === text ? clip.current : null;
    let block: string[][];
    if (own) block = own.block;
    else {
      const t = text.replace(/\r?\n$/, "");
      block = (/[\t\n]/.test(t) ? parseCsv(t, "\t").rows : [[t]]).map((line) => line.map(normalizeInput));
    }
    const width = block.reduce((w, line) => Math.max(w, line.length), 0);
    let edits: CellEdit[];
    if (block.length === 1 && width === 1 && (b.bottom > b.top || b.right > b.left)) {
      // One copied cell fills the whole selection.
      if ((b.bottom - b.top + 1) * (b.right - b.left + 1) > MAX_BLOCK) return;
      edits = [];
      for (let r = b.top; r <= b.bottom; r++) for (let c = b.left; c <= b.right; c++) edits.push(...pasteEdits(block, own ? own.row : r, own ? own.col : c, r, c, !!own?.shift));
    } else {
      if (block.length * width > MAX_BLOCK) return;
      edits = pasteEdits(block, own ? own.row : b.top, own ? own.col : b.left, b.top, b.left, !!own?.shift).filter((x) => x.row < MAX_ROWS && x.col < MAX_COLS);
      setSel({ row: b.top, col: b.left, row2: Math.min(MAX_ROWS - 1, b.top + block.length - 1), col2: Math.min(MAX_COLS - 1, b.left + width - 1) });
    }
    apply((bk) => setCells(bk, sheet, edits));
  };

  /* ----- files ----- */

  const openFile = useCallback(
    async (f: File) => {
      setError(null);
      setOpened(null);
      if (f.size > input.maxFileBytes) return setError(format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }));
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        let next: EditBook;
        if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
          let sheets: Sheet[];
          try {
            sheets = readXlsx(bytes, { formulas: true, widths: true, styles: true, merges: true }).sheets;
          } catch (e) {
            if (!(e instanceof ToolError && e.code === "wrong_format")) throw e;
            sheets = readOds(bytes, { widths: true, styles: true, merges: true }).sheets;
          }
          next = bookFromSheets(sheets);
        } else if (bytes[0] === 0xd0 && bytes[1] === 0xcf) next = bookFromSheets(readXls(bytes).sheets);
        else {
          const decoded = decodeText(bytes);
          if (!decoded.ok) throw new ToolError("wrong_format");
          const text = decoded.text;
          const rowsOf = parseCsv(text, /\.tsv$/i.test(f.name) ? "\t" : detectDelimiter(text)).rows;
          if (rowsOf.reduce((n, r) => n + r.length, 0) > MAX_CELLS) throw new ToolError("output_too_large");
          const name = freeSheetName({ sheets: [] }, f.name.replace(/\.[^.]+$/, "") || `${ui.sheetBase}1`);
          // As in Excel, a CSV cell starting with "=" is a formula; a leading apostrophe is kept as text.
          next = { sheets: [{ name, cells: rowsOf.map((r) => r.map((v) => (v.startsWith("'") ? "'" + v : v))) }] };
        }
        if (!next.sheets.length) next.sheets.push({ name: `${ui.sheetBase}1`, cells: [] });
        editRef.current = null;
        setEditingState(null);
        apply(() => next);
        setDirty(false);
        setSheet(0);
        setSel(single(0, 0));
        bodyRef.current?.scrollTo(0, 0);
        setFileName(f.name);
        setOpened(format(ui.opened!, { name: f.name, sheets: new Intl.NumberFormat(locale).format(next.sheets.length) }));
        recordRecent(slug);
      } catch (e) {
        const code = e instanceof ToolError ? e.code : "";
        const key = code === "encrypted" || code === "encrypted_entry" ? "err_encrypted" : code === "wrong_format" ? "err_wrong_format" : code === "too_many_entries" || code === "output_too_large" ? "err_too_big" : "err_corrupt";
        setError(format(ui[key]!, { name: f.name }));
      }
    },
    [apply, common.errors.file_too_large, input.maxFileBytes, locale, slug, ui],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => void openFile(handed));
  }, [slug, openFile]);

  const xlsWarning = useMemo(() => {
    if (saveFormat !== "xls") return null;
    const l = xlsLimits(book.sheets.map((s) => ({ name: s.name, rows: s.cells })));
    return l.rows || l.columns || l.longText ? l : null;
  }, [saveFormat, book]);

  function download() {
    const base = fileName ? fileName.replace(/\.[^.]+$/, "") : ui.defaultName!;
    let data: Uint8Array | string;
    if (saveFormat === "xlsx") {
      const { sheets, cell } = xlsxSheets(book, calc);
      data = writeXlsx(sheets, { numbers: true, dates: true, booleans: true, header: false, cell });
    } else if (saveFormat === "ods") data = writeOds(valueSheets(book, calc), { types: true, header: false });
    else if (saveFormat === "xls") data = writeXls(valueSheets(book, calc), { types: true, header: false });
    else data = "\ufeff" + writeCsv(valueSheets(book, calc)[sheet]!.rows, { delimiter: ",", lineEnding: "\r\n" });
    const blob = typeof data === "string" ? new Blob([data], { type: `${MIME.csv};charset=utf-8` }) : new Blob([data as Uint8Array<ArrayBuffer>], { type: MIME[saveFormat] });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = sanitizeFileName(`${base}.${saveFormat}`, `.${saveFormat}`, ui.defaultName!);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setDirty(false);
    recordRecent(slug);
  }

  /* ----- what the status line shows ----- */

  const stats = useMemo(() => {
    const bx = box(sel);
    if (bx.top === bx.bottom && bx.left === bx.right) return null;
    let sum = 0;
    let count = 0;
    let filled = 0;
    let seen = 0;
    const grid = book.sheets[sheet]!.cells;
    outer: for (let r = bx.top; r <= Math.min(bx.bottom, grid.length - 1); r++) {
      const line = grid[r]!;
      for (let c = bx.left; c <= Math.min(bx.right, line.length - 1); c++) {
        if (line[c] === "") continue;
        filled++;
        const v = calc.value(sheet, r, c);
        if (typeof v === "number") {
          sum += v;
          count++;
        }
        if (++seen > MAX_BLOCK) break outer;
      }
    }
    return { sum, count, filled };
  }, [sel, book, sheet, calc]);
  const note = calc.note(sheet, sel.row, sel.col);
  const activeRaw = cells[sel.row]?.[sel.col] ?? "";

  /* ----- drawing ----- */

  const editingCell = editing && editing.sheet === sheet ? editing : null;
  const activeMerge = mergeOf(sel.row, sel.col);
  const sheetStyles = book.sheets[sheet]!.styles;
  // Fills in view, drawn under the selection and the text.
  const fillEls: React.ReactNode[] = [];
  for (let r = r0; r <= r1 && sheetStyles; r++) {
    const line = sheetStyles[r];
    if (line) for (let c = c0; c <= Math.min(c1, line.length - 1); c++) if (line[c]?.fill && !mergeOf(r, c)) fillEls.push(<div key={`${r}-${c}`} className="absolute" style={{ top: r * ROW_H, left: lefts[c], width: colW(c), height: ROW_H, background: `#${line[c]!.fill}` }} aria-hidden="true" />);
  }
  // Merged ranges in view: one cell each, over the grid lines, with the top-left cell's fill.
  const mergesInView = (merges ?? []).filter((m) => m.bottom >= r0 && m.top <= r1 && m.right >= c0 && m.left <= c1);
  for (const m of mergesInView) {
    const fill = sheetStyles?.[m.top]?.[m.left]?.fill;
    fillEls.push(
      <div
        key={`m${m.top}-${m.left}`}
        className="bg-surface absolute"
        style={{ top: m.top * ROW_H, left: lefts[m.left], width: lefts[m.right + 1]! - lefts[m.left]!, height: (m.bottom - m.top + 1) * ROW_H, background: fill ? `#${fill}` : undefined }}
        aria-hidden="true"
        data-testid={`sheet-merged-${cellName(m.top, m.left)}`}
      />,
    );
  }
  // Borders in view, each edge a line on the grid line (the same edge of two cells drawn twice in
  // one place), above the fills; edges inside a merged range aren't drawn.
  const borderEls: React.ReactNode[] = [];
  for (let r = r0; r <= r1 && sheetStyles; r++) {
    const line = sheetStyles[r];
    if (!line) continue;
    for (let c = c0; c <= Math.min(c1, line.length - 1); c++) {
      const st = line[c];
      if (!st || !(st.borderTop || st.borderBottom || st.borderLeft || st.borderRight)) continue;
      const m = mergeOf(r, c);
      for (const edge of EDGES) {
        const v = parseBorder(st[edge]);
        if (!v) continue;
        if (m && ((edge === "borderTop" && r !== m.top) || (edge === "borderBottom" && r !== m.bottom) || (edge === "borderLeft" && c !== m.left) || (edge === "borderRight" && c !== m.right))) continue;
        const { width, css } = borderCss(v.style);
        const stroke = `${width}px ${css} #${v.color ?? "000000"}`;
        const half = Math.floor(width / 2);
        borderEls.push(
          <div
            key={`${edge}${r}-${c}`}
            className="pointer-events-none absolute"
            style={
              edge === "borderTop" || edge === "borderBottom"
                ? { top: (edge === "borderTop" ? r : r + 1) * ROW_H - half, left: lefts[c], width: colW(c), height: 0, borderTop: stroke }
                : { left: lefts[edge === "borderLeft" ? c : c + 1]! - half, top: r * ROW_H, width: 0, height: ROW_H, borderLeft: stroke }
            }
            aria-hidden="true"
            data-edge={`${cellName(r, c)}-${edge}`}
          />,
        );
      }
    }
  }
  const drawCell = (r: number, c: number) => {
    const merged = mergeOf(r, c);
    // Cells covered by a merged range aren't drawn.
    if (merged && (merged.top !== r || merged.left !== c)) return null;
    const raw = cells[r]?.[c] ?? "";
    const isActive = r === sel.row && c === sel.col;
    const editingHere = editingCell && editingCell.row === r && editingCell.col === c;
    if (raw === "" && !isActive && !editingHere) return null;
    const look = sheetStyles?.[r]?.[c];
    let text = "";
    let align = "text-left";
    let tone = "";
    let codeColor: string | undefined;
    if (editingHere && editingCell.where === "bar") text = editingCell.draft;
    else if (raw !== "") {
      text = calc.display(sheet, r, c);
      const v = calc.value(sheet, r, c);
      if (typeof v === "number") {
        align = "text-right";
        const shown = look?.numFmt ? formatNumber(v, look.numFmt, locale) : null;
        if (shown) {
          text = shown.text;
          codeColor = shown.color;
        }
      }
      else if (typeof v === "boolean" || isError(v)) align = "text-center";
      if (isError(v)) tone = "text-danger";
    }
    if (look?.align) align = `text-${look.align}`;
    const lines = [look?.underline && "underline", look?.strike && "line-through"].filter(Boolean).join(" ");
    const inCell = editingHere && editingCell.where === "cell";
    return (
      <div
        key={c}
        id={`sc-${r}-${c}`}
        role="gridcell"
        aria-colindex={c + 1}
        aria-colspan={merged && merged.right > merged.left ? merged.right - merged.left + 1 : undefined}
        aria-rowspan={merged && merged.bottom > merged.top ? merged.bottom - merged.top + 1 : undefined}
        aria-selected={r >= b.top && r <= b.bottom && c >= b.left && c <= b.right}
        aria-label={text ? `${cellName(r, c)} ${text}` : cellName(r, c)}
        data-cell={cellName(r, c)}
        className={`absolute top-0 px-1.5 text-sm whitespace-pre ${inCell ? "z-10 overflow-visible" : "truncate"} ${align} ${tone} ${look?.bold ? "font-bold" : ""} ${look?.italic ? "italic" : ""}`}
        style={{
          left: lefts[c],
          // A merged cell spans its range, its text on the bottom line as in Excel.
          width: merged ? lefts[merged.right + 1]! - lefts[c]! : colW(c),
          height: merged ? (merged.bottom - merged.top + 1) * ROW_H : ROW_H,
          paddingTop: merged ? (merged.bottom - merged.top) * ROW_H : undefined,
          lineHeight: `${ROW_H}px`,
          textDecorationLine: lines || undefined, color: codeColor ? `#${codeColor}` : look?.color && !tone ? `#${look.color}` : undefined }}
      >
        {inCell ? (
          <input
            ref={cellInputRef}
            className="bg-surface absolute top-0 left-0 border-2 border-[var(--color-accent)] px-1 text-left font-mono text-sm outline-none select-text"
            style={{ height: ROW_H, width: Math.max(colW(c), Math.min(480, editingCell.draft.length * 8 + 24)) }}
            aria-label={`${cellName(r, c)}: ${ui.formulaBar}`}
            value={editingCell.draft}
            onChange={(e) => onDraft(e.target.value)}
            onKeyDown={onEditorKey}
            onBlur={(e) => {
              if (e.relatedTarget !== barRef.current) commit();
            }}
            spellCheck={false}
            autoComplete="off"
            data-testid="sheet-cell-input"
          />
        ) : (
          text
        )}
      </div>
    );
  };
  // The cells in view, plus the active and the edited cell wherever they are (the grid points at the active one, and the editor must stay mounted).
  const drawn = new Map<number, Map<number, React.ReactNode>>();
  const put = (r: number, c: number) => {
    if (drawn.get(r)?.has(c)) return;
    const el = drawCell(r, c);
    if (!el) return;
    if (!drawn.has(r)) drawn.set(r, new Map());
    drawn.get(r)!.set(c, el);
  };
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) put(r, c);
  for (const m of mergesInView) put(m.top, m.left);
  put(sel.row, sel.col);
  if (editingCell) put(editingCell.row, editingCell.col);
  const rowEls = [...drawn.entries()]
    .sort((x, y) => x[0] - y[0])
    .map(([r, row]) => (
      <div key={r} role="row" aria-rowindex={r + 1} className="absolute left-0" style={{ top: r * ROW_H, height: ROW_H, width: lefts[cols] }}>
        {[...row.entries()].sort((x, y) => x[0] - y[0]).map(([, el]) => el)}
      </div>
    ));
  const colHeads = [];
  for (let c = c0; c <= c1; c++)
    colHeads.push(
      <button
        key={c}
        type="button"
        tabIndex={-1}
        className={`absolute top-0 h-full border-e border-[var(--color-border)] text-xs font-semibold ${c >= b.left && c <= b.right ? "bg-accent-soft text-accent-text" : "text-muted"}`}
        style={{ left: lefts[c], width: colW(c) }}
        onMouseDown={(e) => {
          e.preventDefault();
          selectLine("col", c, e.shiftKey);
        }}
        data-col={colName(c)}
      >
        {colName(c)}
      </button>,
      <div
        key={`w${c}`}
        className="absolute top-0 z-10 h-full w-2 cursor-col-resize hover:bg-[var(--color-accent)] hover:opacity-50"
        style={{ left: lefts[c + 1]! - 4 }}
        title={ui.resizeHint}
        onPointerDown={(e) => startResize(e, c)}
        onPointerMove={moveResize}
        onPointerUp={endResize}
        onPointerCancel={() => {
          resizeStart.current = null;
          setResize(null);
        }}
        onDoubleClick={() => fitColumns(c, c)}
        data-testid={`sheet-resize-${colName(c)}`}
      />,
    );
  const rowHeads = [];
  for (let r = r0; r <= r1; r++)
    rowHeads.push(
      <button
        key={r}
        type="button"
        tabIndex={-1}
        className={`absolute left-0 w-full border-b border-[var(--color-border)] text-xs font-semibold ${r >= b.top && r <= b.bottom ? "bg-accent-soft text-accent-text" : "text-muted"}`}
        style={{ top: r * ROW_H, height: ROW_H }}
        onMouseDown={(e) => {
          e.preventDefault();
          selectLine("row", r, e.shiftKey);
        }}
      >
        {r + 1}
      </button>,
    );

  const goToName = (text: string) => {
    setNameDraft(null);
    try {
      const node = parseFormula(text.trim());
      if (node.t !== "ref" && node.t !== "range") return focusGrid();
      const ref = node.t === "ref" ? node.ref : node.from;
      const to = node.t === "range" ? node.to : node.ref;
      if (ref.sheet !== undefined) {
        const i = book.sheets.findIndex((s) => s.name.toLowerCase() === ref.sheet!.toLowerCase());
        if (i < 0) return focusGrid();
        if (i !== sheet) setSheet(i);
      }
      commit();
      setSel({ row: ref.row, col: ref.col, row2: to.row, col2: to.col });
    } catch {
      // Not a cell reference: keep the selection.
    }
    focusGrid();
  };

  const toolButton = (label: string, icon: React.ReactNode, onClick: () => void, testId: string, disabled = false) => (
    <button type="button" className="btn btn-ghost min-h-9 gap-1.5 px-2 text-sm" onClick={onClick} disabled={disabled} title={label} data-testid={testId}>
      {icon}
      <span className="hidden sm:inline">{label}</span>
      <span className="sr-only sm:hidden">{label}</span>
    </button>
  );

  return (
    <div className="space-y-3">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} multiple={false} accept={[...input.extensions, ...input.mimeTypes].join(",")} hint={ui.hint} compact onFiles={(fs) => fs[0] && void openFile(fs[0])} />
      {error && (
        <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="sheet-error">
          <CircleAlert size={18} aria-hidden="true" /> {error}
        </p>
      )}
      {opened && (
        <p className="text-muted text-sm" role="status" data-testid="sheet-opened">
          {opened}
        </p>
      )}
      <div className="card space-y-2 p-2 sm:p-3">
        <div role="toolbar" aria-label={ui.toolbar} className="flex flex-wrap items-center gap-1">
          {toolButton(ui.undo!, <Undo2 size={16} aria-hidden="true" />, undo, "sheet-undo", history.at === 0)}
          {toolButton(ui.redo!, <Redo2 size={16} aria-hidden="true" />, redo, "sheet-redo", history.at === history.books.length - 1)}
          <span className="mx-1 h-6 w-px bg-[var(--color-border)]" aria-hidden="true" />
          {toolButton(ui.insertRows!, <BetweenHorizontalStart size={16} aria-hidden="true" />, () => lines("row", true), "sheet-insert-rows")}
          {toolButton(ui.deleteRows!, <Trash2 size={16} aria-hidden="true" />, () => lines("row", false), "sheet-delete-rows")}
          {toolButton(ui.insertCols!, <BetweenVerticalStart size={16} aria-hidden="true" />, () => lines("col", true), "sheet-insert-cols")}
          {toolButton(ui.deleteCols!, <Trash2 size={16} aria-hidden="true" className="rotate-90" />, () => lines("col", false), "sheet-delete-cols")}
          <span className="mx-1 h-6 w-px bg-[var(--color-border)]" aria-hidden="true" />
          {toolButton(ui.fillDown!, <ArrowDownToLine size={16} aria-hidden="true" />, () => fill("down"), "sheet-fill-down", b.top === b.bottom)}
          {toolButton(ui.fillRight!, <ArrowRightToLine size={16} aria-hidden="true" />, () => fill("right"), "sheet-fill-right", b.left === b.right)}
          {toolButton(ui.clear!, <Eraser size={16} aria-hidden="true" />, clearSelection, "sheet-clear")}
          <span className="mx-1 h-6 w-px bg-[var(--color-border)]" aria-hidden="true" />
          {(
            [
              ["bold", ui.bold, Bold],
              ["italic", ui.italic, Italic],
              ["underline", ui.underline, Underline],
              ["strike", ui.strike, Strikethrough],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              className={`btn min-h-9 min-w-9 px-2 ${activeStyle?.[key] ? "bg-accent-soft text-accent-text" : "btn-ghost"}`}
              aria-label={label}
              aria-pressed={!!activeStyle?.[key]}
              title={label}
              onClick={() => toggleStyle(key)}
              data-testid={`sheet-${key}`}
            >
              <Icon size={16} aria-hidden="true" />
            </button>
          ))}
          <button type="button" className={`btn min-h-9 min-w-9 px-2 ${colorPanel === "color" ? "bg-accent-soft text-accent-text" : "btn-ghost"}`} aria-label={ui.textColor} title={ui.textColor} aria-expanded={colorPanel === "color"} onClick={() => openColor("color")} data-testid="sheet-color-open">
            <Baseline size={16} aria-hidden="true" />
          </button>
          <button type="button" className={`btn min-h-9 min-w-9 px-2 ${colorPanel === "fill" ? "bg-accent-soft text-accent-text" : "btn-ghost"}`} aria-label={ui.fillColor} title={ui.fillColor} aria-expanded={colorPanel === "fill"} onClick={() => openColor("fill")} data-testid="sheet-fill-open">
            <PaintBucket size={16} aria-hidden="true" />
          </button>
          <button type="button" className={`btn min-h-9 min-w-9 px-2 ${colorPanel === "border" ? "bg-accent-soft text-accent-text" : "btn-ghost"}`} aria-label={ui.borders} title={ui.borders} aria-expanded={colorPanel === "border"} onClick={() => openColor("border")} data-testid="sheet-border-open">
            <Grid2x2 size={16} aria-hidden="true" />
          </button>
          {(
            [
              ["left", ui.alignLeft, AlignLeft],
              ["center", ui.alignCenter, AlignCenter],
              ["right", ui.alignRight, AlignRight],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              className={`btn min-h-9 min-w-9 px-2 ${activeStyle?.align === key ? "bg-accent-soft text-accent-text" : "btn-ghost"}`}
              aria-label={label}
              aria-pressed={activeStyle?.align === key}
              title={label}
              onClick={() => alignCells(key)}
              data-testid={`sheet-align-${key}`}
            >
              <Icon size={16} aria-hidden="true" />
            </button>
          ))}
          <button
            type="button"
            className={`btn min-h-9 min-w-9 px-2 ${selectionMerged ? "bg-accent-soft text-accent-text" : "btn-ghost"}`}
            aria-label={selectionMerged ? ui.unmerge : ui.merge}
            aria-pressed={selectionMerged}
            title={selectionMerged ? ui.unmerge : ui.merge}
            onClick={mergeSelection}
            disabled={!selectionMerged && b.top === b.bottom && b.left === b.right}
            data-testid="sheet-merge"
          >
            {selectionMerged ? <TableCellsSplit size={16} aria-hidden="true" /> : <TableCellsMerge size={16} aria-hidden="true" />}
          </button>
          <button type="button" className="btn btn-ghost min-h-9 min-w-9 px-2" aria-label={ui.clearFormat} title={ui.clearFormat} onClick={() => formatCells(() => undefined)} data-testid="sheet-clear-format">
            <RemoveFormatting size={16} aria-hidden="true" />
          </button>
          <span className="mx-1 h-6 w-px bg-[var(--color-border)]" aria-hidden="true" />
          <select
            className="input min-h-9 w-auto max-w-[13rem] py-1 text-sm"
            aria-label={ui.numberFormat}
            title={ui.numberFormat}
            value={activeStyle?.numFmt ?? ""}
            onChange={(e) => setNumberFormat(e.target.value)}
            data-testid="sheet-numfmt"
          >
            <option value="">{ui.fmtGeneral}</option>
            {NUMBER_FORMATS.map(([code, name, sample]) => (
              <option key={code} value={code}>{`${ui[name]} (${formatNumber(sample, code, locale)?.text ?? code})`}</option>
            ))}
            {activeStyle?.numFmt && !NUMBER_FORMATS.some(([code]) => code === activeStyle.numFmt) && <option value={activeStyle.numFmt}>{format(ui.fmtCustom!, { code: activeStyle.numFmt })}</option>}
          </select>
          <button type="button" className="btn btn-ghost min-h-9 min-w-9 px-2" aria-label={ui.moreDecimals} title={ui.moreDecimals} onClick={() => stepDecimals(1)} data-testid="sheet-more-decimals">
            <DecimalsArrowRight size={16} aria-hidden="true" />
          </button>
          <button type="button" className="btn btn-ghost min-h-9 min-w-9 px-2" aria-label={ui.fewerDecimals} title={ui.fewerDecimals} onClick={() => stepDecimals(-1)} data-testid="sheet-fewer-decimals">
            <DecimalsArrowLeft size={16} aria-hidden="true" />
          </button>
          <span className="mx-1 h-6 w-px bg-[var(--color-border)]" aria-hidden="true" />
          <button type="button" className="btn btn-ghost min-h-9 gap-1.5 px-2 text-sm" onClick={openWidth} title={ui.widthTitle} aria-expanded={widthOpen} data-testid="sheet-width-open">
            <MoveHorizontal size={16} aria-hidden="true" />
            <span className="hidden sm:inline">{ui.width}</span>
            <span className="sr-only sm:hidden">{ui.width}</span>
          </button>
          <button type="button" className="btn btn-ghost min-h-9 gap-1.5 px-2 text-sm" onClick={() => openFind(true)} title={ui.find} aria-expanded={finding !== null} data-testid="sheet-find-open">
            <Search size={16} aria-hidden="true" />
            <span className="hidden sm:inline">{ui.find}</span>
            <span className="sr-only sm:hidden">{ui.find}</span>
          </button>
          <button type="button" className="btn btn-ghost min-h-9 gap-1.5 px-2 text-sm" onClick={openSort} title={ui.sort} aria-expanded={sorting !== null} data-testid="sheet-sort-open">
            <ArrowDownAZ size={16} aria-hidden="true" />
            <span className="hidden sm:inline">{ui.sort}</span>
            <span className="sr-only sm:hidden">{ui.sort}</span>
          </button>
        </div>
        {colorPanel === "border" && (
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label={ui.borders}
            onKeyDown={(e) => {
              if (e.key === "Escape") closeColor();
            }}
            data-testid="sheet-border-panel"
          >
            <span className="mr-1 text-sm font-semibold">{ui.borders}</span>
            {BORDER_PRESETS.map(([preset, key, Icon]) => (
              <button key={preset} type="button" className="btn btn-secondary min-h-9 min-w-9 px-2" aria-label={ui[key]} title={ui[key]} onClick={() => borderCells(preset)} data-testid={`sheet-border-${preset}`}>
                <Icon size={16} aria-hidden="true" />
              </button>
            ))}
            <label className="ms-2 flex items-center gap-1.5 text-sm">
              {ui.borderLine}
              <select className="input min-h-9 w-auto py-1 text-sm" value={borderLine} onChange={(e) => setBorderLine(e.target.value as BorderStyle)} data-testid="sheet-border-line">
                {BORDER_LINES.map(([style, key]) => (
                  <option key={style} value={style}>
                    {ui[key]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-sm">
              {ui.borderColor}
              <select className="input min-h-9 w-auto py-1 text-sm" value={borderColor} onChange={(e) => setBorderColor(e.target.value)} data-testid="sheet-border-color">
                <option value="">{ui.colorAuto}</option>
                {TEXT_COLORS.map(([hex, name]) => (
                  <option key={hex} value={hex}>
                    {ui[name]}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="btn btn-ghost ms-auto min-h-9 min-w-9 px-2" aria-label={ui.borderClose} title={ui.borderClose} onClick={closeColor} data-testid="sheet-border-close">
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        )}
        {(colorPanel === "color" || colorPanel === "fill") && (
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label={colorPanel === "color" ? ui.textColor : ui.fillColor}
            onKeyDown={(e) => {
              if (e.key === "Escape") closeColor();
            }}
            data-testid="sheet-color-panel"
          >
            <span className="mr-1 text-sm font-semibold">{colorPanel === "color" ? ui.textColor : ui.fillColor}</span>
            <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => colorCells(colorPanel, null)} data-testid="sheet-color-none">
              {colorPanel === "color" ? ui.colorAuto : ui.noFill}
            </button>
            {(colorPanel === "color" ? TEXT_COLORS : FILL_COLORS).map(([hex, name]) => (
              <button
                key={hex}
                type="button"
                className="h-8 w-8 rounded-md border border-[var(--color-border-strong)]"
                style={{ background: `#${hex}` }}
                aria-label={ui[name]}
                title={ui[name]}
                onClick={() => colorCells(colorPanel, hex)}
                data-testid={`sheet-swatch-${hex}`}
              />
            ))}
            <label className="btn btn-ghost min-h-9 cursor-pointer gap-1.5 px-2 text-sm">
              {ui.customColor}
              <input
                key={colorPanel}
                type="color"
                className="h-6 w-7 cursor-pointer border-0 bg-transparent p-0"
                defaultValue={colorPanel === "color" ? "#c00000" : "#ffff00"}
                // Applied when the picker closes (change), not on every colour passed on the way (input).
                ref={(el) => {
                  if (!el) return;
                  const kind = colorPanel;
                  const pick = () => colorCells(kind, el.value.slice(1).toUpperCase());
                  el.addEventListener("change", pick);
                  return () => el.removeEventListener("change", pick);
                }}
                data-testid="sheet-color-custom"
              />
            </label>
            <button type="button" className="btn btn-ghost ms-auto min-h-9 min-w-9 px-2" aria-label={ui.colorClose} title={ui.colorClose} onClick={closeColor} data-testid="sheet-color-close">
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        )}
        {widthPanel && (
          <form
            noValidate
            aria-label={ui.widthTitle}
            className="bg-surface-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg p-2 text-sm"
            data-testid="sheet-width"
            onSubmit={(e) => {
              e.preventDefault();
              applyWidth("set");
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                closeWidth();
              }
            }}
          >
            <label className="flex items-center gap-2">
              <span className="font-medium" data-testid="sheet-width-cols">
                {format(ui.widthOf!, { cols: widthPanel.from === widthPanel.to ? colName(widthPanel.from) : `${colName(widthPanel.from)}:${colName(widthPanel.to)}` })}
              </span>
              <input
                ref={widthInputRef}
                className="input min-h-9 w-24 py-1"
                type="number"
                min={0.5}
                max={MAX_COL_WIDTH}
                step="any"
                value={widthPanel.draft}
                aria-invalid={widthPanel.invalid}
                aria-describedby={widthPanel.invalid ? "sheet-width-error" : undefined}
                onChange={(e) => setWidthPanel({ ...widthPanel, draft: e.target.value, invalid: false })}
                data-testid="sheet-width-input"
              />
            </label>
            <span className="flex flex-wrap gap-1">
              <button type="submit" className="btn btn-primary min-h-9 px-3 text-sm" data-testid="sheet-width-apply">
                {ui.widthApply}
              </button>
              <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => applyWidth("fit")} data-testid="sheet-width-fit">
                {ui.widthFit}
              </button>
              <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => applyWidth("default")} data-testid="sheet-width-default">
                {ui.widthDefault}
              </button>
              <button type="button" className="btn btn-ghost min-h-9 px-3 text-sm" onClick={closeWidth} data-testid="sheet-width-cancel">
                {common.actions.cancel}
              </button>
            </span>
            {widthPanel.invalid && (
              <p id="sheet-width-error" className="text-danger w-full" role="alert" data-testid="sheet-width-error">
                {ui.widthInvalid}
              </p>
            )}
          </form>
        )}
        {finding && (
          <div
            role="search"
            aria-label={ui.findTitle}
            className="bg-surface-2 flex items-start gap-2 rounded-lg p-2 text-sm"
            data-testid="sheet-find"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                closeFind();
              }
            }}
          >
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2">
            <input
              ref={findRef}
              className="input min-h-9 w-44 py-1"
              aria-label={ui.findWhat}
              placeholder={ui.findWhat}
              value={finding.query}
              onChange={(e) => {
                setFinding({ ...finding, query: e.target.value });
                setFindNote(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  findStep(e.shiftKey);
                }
              }}
              data-testid="sheet-find-query"
            />
            <span className="flex gap-1">
              <button type="button" className="btn btn-ghost btn-icon min-h-9 min-w-9" onClick={() => findStep(true)} disabled={!matches.length} aria-label={ui.findPrev} title={ui.findPrev} data-testid="sheet-find-prev">
                <ChevronUp size={16} aria-hidden="true" />
              </button>
              <button type="button" className="btn btn-ghost btn-icon min-h-9 min-w-9" onClick={() => findStep(false)} disabled={!matches.length} aria-label={ui.findNext} title={ui.findNext} data-testid="sheet-find-next">
                <ChevronDown size={16} aria-hidden="true" />
              </button>
            </span>
            <span className="text-muted tabular-nums" role="status" data-testid="sheet-find-status">
              {findNote ?? (finding.query ? (matches.length ? format(ui.findCount!, { at: matchAt >= 0 ? matchAt + 1 : "–", count: matches.length }) : ui.findNone) : "")}
            </span>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={finding.matchCase} onChange={(e) => setFinding({ ...finding, matchCase: e.target.checked })} className="accent-[var(--color-accent)] size-4" data-testid="sheet-find-case" />
              {ui.findCase}
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={finding.wholeCell} onChange={(e) => setFinding({ ...finding, wholeCell: e.target.checked })} className="accent-[var(--color-accent)] size-4" data-testid="sheet-find-whole" />
              {ui.findWhole}
            </label>
            {finding.replacing && (
              <span className="flex w-full flex-wrap items-center gap-2">
                <input
                  className="input min-h-9 w-44 py-1"
                  aria-label={ui.replaceWith}
                  placeholder={ui.replaceWith}
                  value={finding.replacement}
                  onChange={(e) => setFinding({ ...finding, replacement: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      replaceOne();
                    }
                  }}
                  data-testid="sheet-replace-with"
                />
                <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={replaceOne} disabled={!matches.length} data-testid="sheet-replace">
                  {ui.replace}
                </button>
                <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={replaceAll} disabled={!matches.length} data-testid="sheet-replace-all">
                  {ui.replaceAll}
                </button>
              </span>
            )}
            </div>
            <button type="button" className="btn btn-ghost btn-icon min-h-9 min-w-9 shrink-0" onClick={closeFind} aria-label={ui.findClose} title={ui.findClose} data-testid="sheet-find-close">
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        )}
        {sorting && (
          <div
            role="group"
            aria-label={ui.sortTitle}
            className="bg-surface-2 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg p-2 text-sm"
            data-testid="sheet-sort"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                closeSort();
              }
            }}
          >
            <span className="font-medium" data-testid="sheet-sort-range">
              {format(ui.sortRange!, { range: `${cellName(sorting.range.top, sorting.range.left)}:${cellName(sorting.range.bottom, sorting.range.right)}` })}
            </span>
            <label className="flex items-center gap-2">
              {ui.sortBy}
              <select ref={sortFirstRef} className="input min-h-9 w-auto py-1" value={sorting.key} onChange={(e) => setSorting({ ...sorting, key: Number(e.target.value) })} data-testid="sheet-sort-key">
                {Array.from({ length: sorting.range.right - sorting.range.left + 1 }, (_, i) => {
                  const c = sorting.range.left + i;
                  const title = sorting.header ? displayValue(calc.value(sheet, sorting.range.top, c)) : "";
                  return (
                    <option key={c} value={c}>
                      {title ? `${title} (${colName(c)})` : format(ui.sortColumn!, { col: colName(c) })}
                    </option>
                  );
                })}
              </select>
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={sorting.header} onChange={(e) => setSorting({ ...sorting, header: e.target.checked })} className="accent-[var(--color-accent)] size-4" data-testid="sheet-sort-header" />
              {ui.sortHeader}
            </label>
            <span className="flex flex-wrap gap-1">
              <button type="button" className="btn btn-secondary min-h-9 gap-1.5 px-3 text-sm" onClick={() => doSort(false)} disabled={sortBlocked} data-testid="sheet-sort-asc">
                <ArrowDownAZ size={16} aria-hidden="true" /> {ui.sortAsc}
              </button>
              <button type="button" className="btn btn-secondary min-h-9 gap-1.5 px-3 text-sm" onClick={() => doSort(true)} disabled={sortBlocked} data-testid="sheet-sort-desc">
                <ArrowDownZA size={16} aria-hidden="true" /> {ui.sortDesc}
              </button>
              <button type="button" className="btn btn-ghost min-h-9 px-3 text-sm" onClick={closeSort} data-testid="sheet-sort-cancel">
                {common.actions.cancel}
              </button>
            </span>
            {sortBlocked && (
              <span className="text-danger w-full" role="alert" data-testid="sheet-sort-merged">
                {ui.sortMerged}
              </span>
            )}
          </div>
        )}
        <div className="flex items-center gap-2">
          <input
            className="input min-h-9 w-28 shrink-0 font-mono text-sm"
            aria-label={ui.nameBox}
            value={nameDraft ?? selectionName(sel, b)}
            onFocus={(e) => {
              setNameDraft(selectionName(sel, b));
              e.currentTarget.select();
            }}
            onChange={(e) => setNameDraft(e.target.value)}
            onBlur={() => setNameDraft(null)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                goToName(e.currentTarget.value);
              } else if (e.key === "Escape") {
                setNameDraft(null);
                focusGrid();
              }
            }}
            data-testid="sheet-namebox"
          />
          <span className="text-muted font-serif text-sm italic" aria-hidden="true">
            fx
          </span>
          <input
            ref={barRef}
            className="input min-h-9 min-w-0 flex-1 font-mono text-sm"
            aria-label={ui.formulaBar}
            value={editing ? editing.draft : activeRaw}
            onFocus={() => {
              const ed = editRef.current;
              if (ed) setEditing({ ...ed, where: "bar" });
              else setEditing({ sheet, row: sel.row, col: sel.col, draft: activeRaw, mode: "edit", where: "bar" });
            }}
            onChange={(e) => onDraft(e.target.value)}
            onKeyDown={onEditorKey}
            onBlur={(e) => {
              if (e.relatedTarget !== cellInputRef.current) commit();
            }}
            spellCheck={false}
            autoComplete="off"
            data-testid="sheet-formula"
          />
        </div>
        <div className="overflow-hidden rounded-lg border border-[var(--color-border)]">
          <div className="grid" style={{ gridTemplateColumns: `${HEAD_W}px minmax(0,1fr)`, gridTemplateRows: `${ROW_H}px auto` }}>
            <button
              type="button"
              tabIndex={-1}
              className="bg-surface-2 border-e border-b border-[var(--color-border)]"
              aria-label={ui.selectAll}
              onMouseDown={(e) => {
                e.preventDefault();
                commit();
                focusGrid();
                setSel({ row: 0, col: 0, row2: Math.max(0, used.rows - 1), col2: Math.max(0, used.cols - 1) });
              }}
            />
            <div className="bg-surface-2 relative overflow-clip border-b border-[var(--color-border)]" aria-hidden="true">
              <div ref={colHeadRef} className="relative h-full" style={{ width: lefts[cols], transform: `translateX(${-scroll.left}px)` }}>
                {colHeads}
              </div>
            </div>
            <div className="bg-surface-2 relative overflow-clip border-e border-[var(--color-border)]" aria-hidden="true">
              <div ref={rowHeadRef} className="absolute inset-x-0 top-0" style={{ height: rows * ROW_H, transform: `translateY(${-scroll.top}px)` }}>
                {rowHeads}
              </div>
            </div>
            <div
              ref={bodyRef}
              role="grid"
              aria-label={ui.grid}
              aria-rowcount={rows}
              aria-colcount={cols}
              aria-multiselectable="true"
              aria-activedescendant={`sc-${sel.row}-${sel.col}`}
              tabIndex={0}
              className="sheet-paper relative h-[min(62vh,34rem)] touch-pan-x touch-pan-y overflow-auto outline-none select-none focus-visible:ring-1 focus-visible:ring-[var(--color-border-strong)] focus-visible:ring-inset"
              onScroll={onScroll}
              onKeyDown={onGridKey}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={() => (drag.current = false)}
              onPointerCancel={() => (drag.current = false)}
              onClick={onClick}
              onDoubleClick={onDoubleClick}
              onCopy={(e) => onCopy(e)}
              onCut={(e) => onCopy(e, true)}
              onPaste={onPaste}
              data-testid="sheet-grid"
            >
              <div
                className="relative"
                style={{
                  width: lefts[cols],
                  height: rows * ROW_H,
                  backgroundImage: "linear-gradient(to bottom, var(--color-border) 1px, transparent 1px)",
                  backgroundSize: `100% ${ROW_H}px`,
                  backgroundPosition: "0 -1px",
                }}
              >
                {/* Column lines, each at its column's right edge (columns differ in width). */}
                {Array.from({ length: c1 - c0 + 1 }, (_, i) => (
                  <div key={c0 + i} className="pointer-events-none absolute top-0 h-full w-px bg-[var(--color-border)]" style={{ left: lefts[c0 + i + 1]! - 1 }} aria-hidden="true" />
                ))}
                {fillEls}
                {borderEls}
                <div
                  className="pointer-events-none absolute border border-[var(--color-accent)] bg-[color-mix(in_srgb,var(--color-accent)_10%,transparent)]"
                  style={{ top: b.top * ROW_H, left: lefts[b.left], width: lefts[b.right + 1]! - lefts[b.left]!, height: (b.bottom - b.top + 1) * ROW_H }}
                  aria-hidden="true"
                />
                <div
                  className="pointer-events-none absolute border-2 border-[var(--color-accent)]"
                  style={activeMerge ? { top: activeMerge.top * ROW_H, left: lefts[activeMerge.left], width: lefts[activeMerge.right + 1]! - lefts[activeMerge.left]!, height: (activeMerge.bottom - activeMerge.top + 1) * ROW_H } : { top: sel.row * ROW_H, left: lefts[sel.col], width: colW(sel.col), height: ROW_H }}
                  aria-hidden="true"
                />
                {rowEls}
              </div>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label={ui.sheets}>
          {book.sheets.map((s, i) =>
            renaming !== null && i === sheet ? (
              <input
                key={i}
                className="input min-h-9 w-40 text-sm"
                aria-label={ui.sheetName}
                value={renaming}
                autoFocus
                onChange={(e) => setRenaming(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                  else if (e.key === "Escape") setRenaming(null);
                }}
                onBlur={() => {
                  const wanted = renaming.trim();
                  setRenaming(null);
                  if (wanted) apply((bk) => renameSheet(bk, i, wanted));
                }}
                data-testid="sheet-rename-input"
              />
            ) : (
              <button
                key={i}
                type="button"
                aria-current={i === sheet ? "true" : undefined}
                className={`min-h-9 rounded-md px-3 text-sm ${i === sheet ? "bg-accent-soft text-accent-text font-semibold" : "hover:bg-surface-2"}`}
                onClick={() => (i === sheet ? undefined : switchSheet(i))}
                onDoubleClick={() => setRenaming(s.name)}
                data-testid={`sheet-tab-${i}`}
              >
                {s.name}
              </button>
            ),
          )}
          <button
            type="button"
            className="btn btn-ghost min-h-9 px-2"
            title={ui.addSheet}
            aria-label={ui.addSheet}
            onClick={() => {
              commit();
              apply((bk) => addSheet(bk, ui.sheetBase!).book);
              setSheet(book.sheets.length);
              setSel(single(0, 0));
              bodyRef.current?.scrollTo(0, 0);
            }}
            data-testid="sheet-add"
          >
            <Plus size={16} aria-hidden="true" />
          </button>
          <button type="button" className="btn btn-ghost min-h-9 px-2" title={ui.renameSheet} aria-label={ui.renameSheet} onClick={() => setRenaming(book.sheets[sheet]!.name)} data-testid="sheet-rename">
            <Pencil size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn btn-ghost min-h-9 px-2"
            title={ui.deleteSheet}
            aria-label={ui.deleteSheet}
            disabled={book.sheets.length < 2}
            onClick={() => {
              commit();
              apply((bk) => deleteSheet(bk, sheet));
              setSheet(Math.max(0, sheet - 1));
              setSel(single(0, 0));
            }}
            data-testid="sheet-delete"
          >
            <Trash2 size={16} aria-hidden="true" />
          </button>
        </div>
        <p className="text-muted min-h-5 text-sm" aria-live="polite" data-testid="sheet-status">
          {note === "syntax"
            ? ui.noteSyntax
            : note === "circular"
              ? ui.noteCircular
              : note
                ? format(ui.noteUnknown!, { names: note.unknown.join(", ") })
                : stats
                  ? stats.count
                    ? format(ui.stats!, { sum: nf.format(stats.sum), average: nf.format(stats.sum / stats.count), count: nf.format(stats.count) })
                    : format(ui.countOnly!, { count: nf.format(stats.filled) })
                  : ""}
        </p>
        <p className="text-muted text-xs">{ui.keys}</p>
      </div>
      <div className="card space-y-3 p-3 sm:p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="flex flex-col gap-1 text-sm sm:max-w-sm sm:flex-1">
            <span className="font-semibold">{ui.saveAs}</span>
            <select className="input min-h-11" value={saveFormat} onChange={(e) => setSaveFormat(e.target.value as SaveFormat)} data-testid="sheet-format">
              <option value="xlsx">{ui.fmtXlsx}</option>
              <option value="ods">{ui.fmtOds}</option>
              <option value="xls">{ui.fmtXls}</option>
              <option value="csv">{ui.fmtCsv}</option>
            </select>
          </label>
          <button type="button" className="btn btn-primary min-h-11 px-4" onClick={download} data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {ui.download}
          </button>
        </div>
        {xlsWarning && (
          <p className="text-danger text-sm" data-testid="sheet-xls-limit">
            {ui.limitXls}
          </p>
        )}
        <p className="text-muted text-xs">{ui.note}</p>
        <details className="text-sm">
          <summary className="cursor-pointer font-semibold">{format(ui.functionsTitle!, { count: String(FUNCTIONS.length) })}</summary>
          <p className="text-muted mt-2 font-mono text-xs leading-relaxed" data-testid="sheet-functions">
            {FUNCTIONS.join(", ")}
          </p>
          <p className="text-muted mt-2 text-xs">{format(ui.functionsHelp!, { example: spanText({ from: { row: 0, col: 0, absCol: false, absRow: false }, to: { row: 9, col: 0, absCol: false, absRow: false } }) })}</p>
        </details>
      </div>
    </div>
  );
}
