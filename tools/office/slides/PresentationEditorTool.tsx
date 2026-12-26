"use client";

/**
 * Presentation editor (own code): slides drawn by the shared slide renderer, with text edited in
 * place, shapes and pictures moved and resized, and slides added, copied, reordered and hidden.
 * Opens PPTX, ODP and PPT, saves PPTX or ODP.
 */
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  BetweenVerticalEnd,
  BetweenVerticalStart,
  BringToFront,
  Bold,
  Circle,
  CircleAlert,
  Columns2,
  Copy,
  Download,
  EyeOff,
  ImagePlus,
  Italic,
  List,
  ListOrdered,
  Minus,
  PaintBucket,
  Plus,
  Redo2,
  Rows2,
  SendToBack,
  Square,
  Table,
  TableCellsMerge,
  TableCellsSplit,
  Trash2,
  Type,
  Underline,
  Undo2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import type { ToolUiProps } from "@/tools/types";
import { writeOdp, readOdp } from "../odp";
import { readPpt } from "../ppt";
import { pictureFormat, readPptx, type Presentation } from "../pptx";
import { writePptx, type PptxShape, type PptxSlide, type PptxTable, type PptxTextBox } from "../pptx-writer";
import { canvasMeasure, CELL_INSETS, decodePictures, drawSlide, slidePictures, tableLayout, type CellBox, type Measure, type Pictures } from "../slide-render";
import {
  addShape,
  alignBox,
  boxHas,
  boxSize,
  cellOf,
  colorBox,
  copySlide,
  deckFrom,
  deleteShape,
  deleteSlide,
  freeMediaKey,
  htmlToParagraphs,
  insertSlide,
  isEmptyText,
  layoutSlide,
  mainFont,
  moveBy,
  moveSlide,
  newDeck,
  paragraphsToHtml,
  pictureAt,
  plainText,
  replaceCell,
  replaceShape,
  replaceSlide,
  resize,
  restack,
  shapeAt,
  stepSize,
  textBoxAt,
  toggleBox,
  toggleBullets,
  visibleShapes,
  type EditDeck,
  type Handle,
  type SlideLayout,
} from "./deck-edit";
import { anchorOf, deleteColumn, deleteRow, fillCell, insertColumn, insertRow, mergeCells, splitCell, tableAt } from "./table-edit";

type Ui = Record<string, string>;
type SaveFormat = "pptx" | "odp";
interface History {
  decks: EditDeck[];
  at: number;
}
/** A move or resize in progress: shown at once, recorded in the history when the pointer is let go. */
interface Drag {
  index: number;
  handle: Handle | null;
  startX: number;
  startY: number;
  start: PptxShape;
  moved: boolean;
  /** The shape was already selected: a click without moving starts editing its text. */
  wasSelected: boolean;
}
/** The table cell selected for typing and the text tools, by the grid column it starts at. */
interface CellRef {
  slide: number;
  shape: number;
  row: number;
  col: number;
}

let measureCtx: CanvasRenderingContext2D | null = null;
/** Text measuring for placing cell editors where the slide renderer draws the cells. */
function textMeasure(): Measure {
  measureCtx ??= document.createElement("canvas").getContext("2d");
  return measureCtx ? canvasMeasure(measureCtx) : (t) => t.length * 8;
}

const HISTORY = 100;
const THUMB_W = 136;
const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const HANDLE_POS: Record<Handle, [number, number]> = { nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5], se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5] };
const MIME: Record<SaveFormat, string> = {
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odp: "application/vnd.oasis.opendocument.presentation",
};
const MAX_PICTURE = 20 * 1024 * 1024;

/** A picture as PNG, JPEG or GIF bytes with its size in pixels (other formats are redrawn as PNG). */
async function pictureOf(file: Blob): Promise<{ bytes: Uint8Array; ext: string; w: number; h: number } | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const { width: w, height: h } = bitmap;
    let bytes = new Uint8Array(await file.arrayBuffer());
    let ext: string | null = pictureFormat(bytes);
    if (!ext) {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
      const png = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
      if (!png) return null;
      bytes = new Uint8Array(await png.arrayBuffer());
      ext = "png";
    }
    bitmap.close();
    return { bytes, ext, w, h };
  } catch {
    return null;
  }
}

function ToolButton({ label, active, disabled, onClick, testId, children }: { label: string; active?: boolean; disabled?: boolean; onClick: () => void; testId: string; children: ReactNode }) {
  return (
    <button
      type="button"
      className={`btn min-h-9 min-w-9 px-2 ${active ? "bg-accent-soft text-accent-text" : "btn-ghost"}`}
      aria-label={label}
      aria-pressed={active === undefined ? undefined : active}
      title={label}
      disabled={disabled}
      // Keep the caret in the text being edited while a button is pressed.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      data-testid={testId}
    >
      {children}
    </button>
  );
}
const Sep = () => <span className="mx-0.5 h-6 w-px bg-[var(--color-border)]" aria-hidden="true" />;

/** A slide drawn small, as a button that opens it. */
function Thumb({ deck, slide, index, current, pics, version, font, label, onSelect }: { deck: EditDeck; slide: PptxSlide; index: number; current: boolean; pics: Pictures; version: number; font: string; label: string; onSelect: (i: number) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = THUMB_W * dpr;
    c.width = Math.round(w);
    c.height = Math.max(1, Math.round((w * deck.height) / deck.width));
    const ctx = c.getContext("2d");
    if (ctx) drawSlide(ctx, deck as unknown as Presentation, slide, w, pics, font);
  }, [deck, slide, pics, version, font]);
  return (
    <li>
      <button
        type="button"
        className={`flex w-full items-start gap-2 rounded-md p-1 text-start ${current ? "bg-accent-soft ring-2 ring-[var(--color-accent)]" : "hover:bg-surface-2"}`}
        aria-current={current ? "true" : undefined}
        aria-label={label}
        onClick={() => onSelect(index)}
        data-testid={`slide-thumb-${index}`}
      >
        <span className="text-muted w-5 shrink-0 text-end text-xs tabular-nums">{index + 1}</span>
        <canvas ref={ref} className={`border-border w-full rounded-sm border ${slide.hidden ? "opacity-50" : ""}`} style={{ aspectRatio: `${deck.width} / ${deck.height}` }} aria-hidden="true" />
      </button>
    </li>
  );
}

/** The in-place editor over a table cell; Tab and Shift+Tab move to the next or previous cell. */
function CellEditor({ editRef, box, table, scale, background, label, lang, onCommit, onTab }: { editRef: React.RefObject<HTMLDivElement | null>; box: CellBox; table: PptxTable; scale: number; background: string; label: string; lang: string; onCommit: () => void; onTab: (step: 1 | -1) => void }) {
  const [l, t, r, b] = CELL_INSETS.map((v) => v * scale);
  const anchor = table.rows[box.row]?.cells[box.col]?.anchor;
  return (
    <div
      ref={editRef}
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-multiline="true"
      aria-label={label}
      lang={lang}
      spellCheck
      className={`slide-edit absolute flex cursor-text flex-col text-black outline-none ${anchor === "ctr" ? "justify-center" : anchor === "b" ? "justify-end" : "justify-start"}`}
      style={{ left: box.x, top: box.y, width: box.w, minHeight: box.h, padding: `${t}px ${r}px ${b}px ${l}px`, whiteSpace: "pre-wrap", lineHeight: 1.2, background: /^[0-9a-f]{6}$/i.test(background) ? `#${background}` : "#ffffff" }}
      onPointerDown={(e) => e.stopPropagation()}
      onBlur={onCommit}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onCommit();
          (e.currentTarget.parentElement as HTMLElement).focus();
        } else if (e.key === "Tab") {
          e.preventDefault();
          onTab(e.shiftKey ? -1 : 1);
        }
        e.stopPropagation();
      }}
      data-testid="slides-text-editor"
    />
  );
}

export function PresentationEditorTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const [history, setHistory] = useState<History>(() => ({ decks: [newDeck()], at: 0 }));
  const deck = history.decks[history.at]!;
  const [current, setCurrent] = useState(0);
  const [selected, setSelected] = useState(-1);
  const [editing, setEditing] = useState(false);
  const [cell, setCell] = useState<CellRef | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [draft, setDraft] = useState<PptxShape | null>(null);
  const [stageW, setStageW] = useState(0);
  const [version, setVersion] = useState(0);
  const [fileName, setFileName] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saveFormat, setSaveFormat] = useState<SaveFormat>("pptx");
  const [pics] = useState<Pictures>(() => new Map());
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const editRef = useRef<HTMLDivElement>(null);
  const pictureInputRef = useRef<HTMLInputElement>(null);
  const lang = { tr: "tr-TR", ru: "ru-RU" }[locale as string] ?? "en-US";

  const slideIndex = Math.min(current, deck.slides.length - 1);
  const slide = deck.slides[slideIndex]!;
  const font = useMemo(() => mainFont(deck.slides), [deck.slides]);
  const scale = stageW / deck.width;
  const shapes = slide.shapes.map((s, i) => (draft && drag?.index === i ? draft : s));
  const sel = selected >= 0 && selected < shapes.length ? shapes[selected]! : null;
  const selText = sel?.type === "text" ? sel : null;
  const selTable = sel?.type === "table" ? sel : null;
  const selCell = selTable && cell && cell.slide === slideIndex && cell.shape === selected && cellOf(selTable, cell.row, cell.col) ? cell : null;
  // The selected cell's text, as a text box for the text tools.
  const cellText: PptxTextBox | null = selTable && selCell ? { type: "text", x: 0, y: 0, w: 0, h: 0, paragraphs: cellOf(selTable, selCell.row, selCell.col)!.paragraphs } : null;
  const target = selText ?? cellText;
  const cellBoxes: CellBox[] = selTable && scale > 0 ? tableLayout(selTable, scale, textMeasure(), font) : [];

  /** Records a new version of the deck. */
  const apply = useCallback((f: (d: EditDeck) => EditDeck) => {
    setHistory((h) => {
      const cur = h.decks[h.at]!;
      const next = f(cur);
      if (next === cur) return h;
      const decks = [...h.decks.slice(0, h.at + 1), next].slice(-HISTORY);
      return { decks, at: decks.length - 1 };
    });
    setDirty(true);
  }, []);
  const updateSlide = (f: (s: PptxSlide) => PptxSlide) => apply((d) => replaceSlide(d, slideIndex, f(d.slides[slideIndex]!)));
  const updateShape = (i: number, f: (s: PptxShape) => PptxShape) => updateSlide((s) => replaceShape(s, i, f(s.shapes[i]!)));
  const updateText = (f: (s: PptxTextBox) => PptxTextBox) => {
    if (selText) updateShape(selected, (s) => (s.type === "text" ? f(s) : s));
    else if (cellText && selCell)
      updateShape(selected, (s) => (s.type === "table" ? replaceCell(s, selCell.row, selCell.col, (c) => ({ ...c, paragraphs: f({ ...cellText, paragraphs: c.paragraphs }).paragraphs })) : s));
  };

  // The stage follows the width of its column.
  useEffect(() => {
    const el = stageRef.current!;
    const ro = new ResizeObserver(() => setStageW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Pictures are decoded once, as slides need them.
  useEffect(() => {
    const keys = [...new Set(deck.slides.flatMap(slidePictures))].filter((k) => !pics.has(k));
    if (keys.length) void decodePictures(deck as unknown as Presentation, keys, pics).then(() => setVersion((v) => v + 1));
  }, [deck, pics]);
  // The slide being edited, without the text that is being typed over it.
  const shown = useMemo<PptxSlide>(() => {
    const list = slide.shapes.map((s, i) => (draft && drag?.index === i ? draft : s));
    return { ...slide, shapes: editing && selected >= 0 ? list.map((s, i) => (i === selected && s.type === "text" ? { ...s, paragraphs: [] } : s)) : list };
  }, [slide, draft, drag, editing, selected]);
  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !stageW) return;
    const dpr = window.devicePixelRatio || 1;
    const w = stageW * dpr;
    c.width = Math.round(w);
    c.height = Math.max(1, Math.round((w * deck.height) / deck.width));
    const ctx = c.getContext("2d");
    if (ctx) drawSlide(ctx, deck as unknown as Presentation, shown, w, pics, font);
  }, [deck, shown, stageW, pics, version, font]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  /* ---------- text editing ---------- */

  const startEdit = (i: number) => {
    const s = slide.shapes[i];
    if (s?.type === "table") {
      setSelected(i);
      if (!(cell && cell.slide === slideIndex && cell.shape === i && cellOf(s, cell.row, cell.col))) setCell({ slide: slideIndex, shape: i, row: 0, col: 0 });
      setEditing(true);
      return;
    }
    if (s?.type !== "text") return;
    setSelected(i);
    setEditing(true);
  };
  /** What is being edited: a text box ("3") or a table cell ("3:1:2"); empty when nothing is. */
  const editKey = !editing ? "" : selText ? String(selected) : selCell ? `${selected}:${selCell.row}:${selCell.col}` : "";
  /** The text put in the editor: typing must not redraw the text under the caret, and a commit happens once. */
  const editingShape = useRef("");
  useLayoutEffect(() => {
    const el = editRef.current;
    if (!editKey || !el) {
      editingShape.current = "";
      return;
    }
    if (editingShape.current === editKey) return;
    const s = slide.shapes[selected];
    const paragraphs = s?.type === "text" ? s.paragraphs : s?.type === "table" && selCell ? cellOf(s, selCell.row, selCell.col)?.paragraphs : undefined;
    if (!paragraphs) return;
    editingShape.current = editKey;
    el.innerHTML = paragraphsToHtml(paragraphs, scale, font);
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  }, [editKey, selected, selCell, slide.shapes, scale, font]);
  /** The edited shape with the editor's text put back; the shape itself when nothing changed. */
  const fromEditor = (): PptxShape | null => {
    const el = editRef.current;
    const s = slide.shapes[selected];
    if (!editing || !el || !s || !editingShape.current) return null;
    if (s.type === "text") {
      const paragraphs = htmlToParagraphs(el.innerHTML, s.paragraphs, scale);
      return JSON.stringify(paragraphs) === JSON.stringify(s.paragraphs) ? s : { ...s, paragraphs };
    }
    const c = s.type === "table" && selCell ? cellOf(s, selCell.row, selCell.col) : null;
    if (!c || s.type !== "table" || !selCell) return null;
    const paragraphs = htmlToParagraphs(el.innerHTML, c.paragraphs, scale);
    return JSON.stringify(paragraphs) === JSON.stringify(c.paragraphs) ? s : replaceCell(s, selCell.row, selCell.col, (x) => ({ ...x, paragraphs }));
  };
  const commitEdit = () => {
    if (!editing || !editingShape.current) return;
    const next = fromEditor();
    editingShape.current = "";
    setEditing(false);
    if (next && next !== slide.shapes[selected]) updateShape(selected, () => next);
  };
  /** Tab and Shift+Tab in a table: the text is kept and the next or previous cell edited. */
  const moveCell = (step: 1 | -1) => {
    if (!selCell) return;
    const at = cellBoxes.findIndex((b) => b.row === selCell.row && b.col === selCell.col);
    const to = cellBoxes[at + step];
    if (at < 0 || !to) return;
    const next = fromEditor();
    if (next && next !== slide.shapes[selected]) updateShape(selected, () => next);
    setCell({ ...selCell, row: to.row, col: to.col });
  };
  const runCommand = (command: string, value?: string) => {
    editRef.current?.focus();
    document.execCommand(command, false, value);
  };

  /* ---------- moving and resizing ---------- */

  const startDrag = (e: PointerEvent<HTMLElement>, index: number, handle: Handle | null) => {
    if (e.button !== 0) return;
    // A click on another cell of the table being edited moves the editor there.
    if (editing && !(handle === null && index === selected && slide.shapes[index]?.type === "table")) return;
    commitEdit();
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    (e.currentTarget.closest("[data-shape]") as HTMLElement | null)?.focus({ preventScroll: true });
    setDrag({ index, handle, startX: e.clientX, startY: e.clientY, start: slide.shapes[index]!, moved: false, wasSelected: selected === index });
    setSelected(index);
  };
  const moveDrag = (e: PointerEvent<HTMLElement>) => {
    if (!drag || !scale) return;
    const dx = (e.clientX - drag.startX) / scale;
    const dy = (e.clientY - drag.startY) / scale;
    if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 3) return;
    if (!drag.moved) setDrag({ ...drag, moved: true });
    setDraft(drag.handle ? resize(drag.start, drag.handle, dx, dy, e.shiftKey || drag.start.type === "picture") : moveBy(drag.start, dx, dy));
  };
  const endDrag = (e: PointerEvent<HTMLElement>) => {
    if (!drag) return;
    const s = slide.shapes[drag.index];
    if (drag.moved && draft) updateShape(drag.index, () => draft);
    else if (!drag.handle && drag.wasSelected && s?.type === "text") startEdit(drag.index);
    else if (!drag.handle && drag.wasSelected && s?.type === "table" && !s.rotation && scale > 0) {
      // The cell under the pointer.
      const r = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      const hit = tableLayout(s, scale, textMeasure(), font).find((b) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h);
      if (hit) {
        setCell({ slide: slideIndex, shape: drag.index, row: hit.row, col: hit.col });
        setEditing(true);
      }
    }
    setDrag(null);
    setDraft(null);
  };

  /* ---------- slides and shapes ---------- */

  const centre = () => ({ cx: deck.width / 2, cy: deck.height / 2 });
  const addSlide = (layout: SlideLayout) => {
    commitEdit();
    apply((d) => insertSlide(d, slideIndex + 1, layoutSlide(d, layout)));
    setCurrent(slideIndex + 1);
    setSelected(-1);
  };
  const openSlide = (i: number) => {
    commitEdit();
    setCurrent(i);
    setSelected(-1);
  };
  const removeSlide = () => {
    commitEdit();
    if (deck.slides.length === 1) apply((d) => replaceSlide(d, 0, layoutSlide(d, "blank")));
    else apply((d) => deleteSlide(d, slideIndex));
    setCurrent(Math.max(0, slideIndex - (slideIndex === deck.slides.length - 1 ? 1 : 0)));
    setSelected(-1);
  };
  const shiftSlide = (step: 1 | -1) => {
    const to = slideIndex + step;
    if (to < 0 || to >= deck.slides.length) return;
    apply((d) => moveSlide(d, slideIndex, to));
    setCurrent(to);
  };
  const insertShape = (s: PptxShape, edit = false) => {
    commitEdit();
    updateSlide((x) => addShape(x, s));
    setSelected(slide.shapes.length);
    if (edit) setEditing(true);
  };
  const insertPictures = async (files: File[]) => {
    for (const f of files) {
      if (!f.type.startsWith("image/") || f.size > MAX_PICTURE) continue;
      const p = await pictureOf(f);
      if (!p) continue;
      const { cx, cy } = centre();
      let key = "";
      apply((d) => {
        key = freeMediaKey(d.media, p.ext);
        const media = new Map(d.media).set(key, p.bytes);
        return replaceSlide({ ...d, media }, slideIndex, addShape(d.slides[slideIndex]!, pictureAt(d, key, p.w, p.h, cx, cy, f.name.replace(/\.[^.]+$/, ""))));
      });
      setSelected(slide.shapes.length);
    }
  };
  /** Rows and columns around the selected cell, or after the last ones when no cell is selected. */
  const tableOp = (op: "rowAbove" | "rowBelow" | "colLeft" | "colRight" | "deleteRow" | "deleteCol") => {
    if (!selTable) return;
    commitEdit();
    const lastRow = selTable.rows.length - 1;
    const lastCol = selTable.columns.length - 1;
    const at = selCell ?? anchorOf(selTable, lastRow, lastCol);
    const c = selTable.rows[at.row]!.cells[at.col]!;
    const index = selected;
    let row = at.row;
    let col = at.col;
    let f: (t: PptxTable) => PptxTable;
    if (op === "rowAbove") {
      f = (t) => insertRow(t, at.row);
      row = at.row + 1;
    } else if (op === "rowBelow") f = (t) => insertRow(t, at.row + (c.rowSpan ?? 1));
    else if (op === "colLeft") {
      f = (t) => insertColumn(t, at.col, deck.width);
      col = at.col + 1;
    } else if (op === "colRight") f = (t) => insertColumn(t, at.col + (c.span ?? 1), deck.width);
    else if (op === "deleteRow") {
      f = (t) => deleteRow(t, at.row);
      row = Math.min(at.row, lastRow - 1);
    } else {
      f = (t) => deleteColumn(t, at.col);
      col = Math.min(at.col, lastCol - 1);
    }
    const next = f(selTable);
    if (next === selTable) return;
    updateShape(index, (s) => (s.type === "table" ? f(s) : s));
    const anchor = anchorOf(next, Math.max(0, row), Math.max(0, col));
    if (selCell) setCell({ slide: slideIndex, shape: index, row: anchor.row, col: anchor.col });
  };
  /** Merges, splits or fills the selected cell; the selection stays on it. */
  const cellOp = (f: (t: PptxTable, row: number, col: number) => PptxTable) => {
    if (!selTable || !selCell) return;
    commitEdit();
    const { row, col } = selCell;
    updateShape(selected, (s) => (s.type === "table" ? f(s, row, col) : s));
  };
  const removeShape = () => {
    if (selected < 0) return;
    updateSlide((s) => deleteShape(s, selected));
    setSelected(-1);
    setEditing(false);
  };
  const stack = (step: 1 | -1) => {
    const r = restack(slide, selected, step);
    if (r.slide === slide) return;
    updateSlide(() => r.slide);
    setSelected(r.index);
  };
  const undo = () => {
    setEditing(false);
    setSelected(-1);
    setHistory((h) => ({ ...h, at: Math.max(0, h.at - 1) }));
  };
  const redo = () => {
    setEditing(false);
    setSelected(-1);
    setHistory((h) => ({ ...h, at: Math.min(h.decks.length - 1, h.at + 1) }));
  };

  const onShapeKey = (e: KeyboardEvent<HTMLElement>, i: number) => {
    if (editing) return;
    const step = (e.shiftKey ? 10 : 1) / (scale || 1);
    const nudge = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (nudge) {
      e.preventDefault();
      updateShape(i, (s) => moveBy(s, nudge[0]!, nudge[1]!));
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      removeShape();
    } else if (e.key === "Enter" || e.key === "F2") {
      e.preventDefault();
      startEdit(i);
    } else if (e.key === "Escape") setSelected(-1);
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
      e.preventDefault();
      const copy = moveBy(structuredClone(slide.shapes[i]!), deck.width / 50, deck.height / 50);
      updateSlide((s) => addShape(s, copy));
      setSelected(slide.shapes.length);
    }
  };
  const onRootKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (editing || !(e.ctrlKey || e.metaKey) || (e.target as HTMLElement).closest("input, textarea, select")) return;
    const k = e.key.toLowerCase();
    if (k === "z" && !e.shiftKey) {
      e.preventDefault();
      undo();
    } else if (k === "y" || (k === "z" && e.shiftKey)) {
      e.preventDefault();
      redo();
    }
  };
  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    if (editing || (e.target as HTMLElement).closest("input, textarea, select")) return;
    const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
    if (files.length) {
      e.preventDefault();
      void insertPictures(files);
    }
  };

  /* ---------- files ---------- */

  const maxBytes = input.maxFileBytes;
  const tooLarge = format(common.errors.file_too_large, { size: formatBytes(maxBytes, locale) });
  const openFile = useCallback(
    async (f: File) => {
      setError(null);
      setOpened(null);
      try {
        if (f.size > maxBytes) throw new ToolError("file_too_large");
        const bytes = new Uint8Array(await f.arrayBuffer());
        let p: Presentation;
        if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
          const odp = /\.odp$/i.test(f.name);
          try {
            p = odp ? readOdp(bytes) : readPptx(bytes);
          } catch (e) {
            if (!(e instanceof ToolError && e.code === "wrong_format")) throw e;
            p = odp ? readPptx(bytes) : readOdp(bytes);
          }
        } else if (bytes[0] === 0xd0 && bytes[1] === 0xcf) p = readPpt(bytes);
        else throw new ToolError("wrong_format");
        const next = deckFrom(p);
        if (!next.slides.length) next.slides = [layoutSlide(next, "title")];
        pics.clear();
        setHistory({ decks: [next], at: 0 });
        setCurrent(0);
        setSelected(-1);
        setEditing(false);
        setTitle(p.title ?? "");
        setFileName(f.name);
        setDirty(false);
        setOpened(format(ui.opened!, { name: f.name, slides: new Intl.NumberFormat(locale).format(next.slides.length) }));
        recordRecent(slug);
      } catch (e) {
        const code = e instanceof ToolError ? e.code : "";
        const key = code === "encrypted" || code === "encrypted_entry" ? "err_encrypted" : code === "wrong_format" ? "err_wrong_format" : "err_corrupt";
        setError(code === "file_too_large" ? tooLarge : format(ui[key]!, { name: f.name }));
      }
    },
    [maxBytes, tooLarge, pics, slug, ui, locale, setHistory, setTitle, setDirty],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => void openFile(handed));
  }, [slug, openFile]);

  function download() {
    // The text being edited is committed in the same tick: read it straight from the page.
    const edited = fromEditor();
    commitEdit();
    const slides = edited && edited !== slide.shapes[selected] ? replaceSlide(deck, slideIndex, replaceShape(slide, selected, edited)).slides : deck.slides;
    const out = slides.map(visibleShapes);
    const o = { width: deck.width, height: deck.height, title: title.trim() || undefined, font, lang };
    const data = saveFormat === "pptx" ? writePptx(out, deck.media, o) : writeOdp(out, deck.media, o);
    const base = fileName ? fileName.replace(/\.[^.]+$/, "") : ui.defaultName!;
    const url = URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>], { type: MIME[saveFormat] }));
    const a = document.createElement("a");
    a.href = url;
    a.download = sanitizeFileName(`${base}.${saveFormat}`, `.${saveFormat}`, ui.defaultName!);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setDirty(false);
    recordRecent(slug);
  }

  const shapeLabel = (s: PptxShape, i: number) => {
    const full = s.type === "text" ? plainText(s.paragraphs).trim() : "";
    const text = full.length > 60 ? `${full.slice(0, 60)}\u2026` : full;
    if (s.type === "picture") return format(ui.shapePicture!, { name: s.descr || s.name || String(i + 1) });
    if (s.type === "table") return ui.shapeTable!;
    if (s.type === "line") return ui.shapeLine!;
    // An empty box's name includes the prompt shown in it.
    const plain = !s.geometry && !s.fill;
    const empty = plain ? (s.title ? ui.promptTitle! : ui.promptText!) : ui.empty!;
    if (s.title) return format(ui.shapeTitle!, { text: text || empty });
    return format(plain ? ui.shapeText! : ui.shapeShape!, { text: text || empty });
  };
  const notes = plainText(slide.notes ?? []);

  return (
    <div className="space-y-3" onKeyDown={onRootKey} onPaste={onPaste}>
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} multiple={false} accept={[...input.extensions, ...input.mimeTypes].join(",")} hint={ui.hint} compact onFiles={(fs) => fs[0] && void openFile(fs[0])} />
      {error && (
        <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="slides-error">
          <CircleAlert size={18} aria-hidden="true" /> {error}
        </p>
      )}
      {opened && (
        <p className="text-muted text-sm" role="status" data-testid="slides-opened">
          {opened}
        </p>
      )}
      <div className="card space-y-2 p-2 sm:p-3">
        <div className="bg-surface sticky top-[65px] z-20 -mx-2 px-2 py-1 sm:-mx-3 sm:px-3">
          <div role="toolbar" aria-label={ui.toolbar} className="flex flex-wrap items-center gap-1">
            <ToolButton label={ui.undo!} disabled={history.at === 0} onClick={undo} testId="slides-undo">
              <Undo2 size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.redo!} disabled={history.at === history.decks.length - 1} onClick={redo} testId="slides-redo">
              <Redo2 size={16} aria-hidden="true" />
            </ToolButton>
            <Sep />
            <select
              className="input min-h-9 w-40 text-sm"
              aria-label={ui.newSlide}
              value=""
              onChange={(e) => {
                if (e.target.value) addSlide(e.target.value as SlideLayout);
              }}
              data-testid="slides-new"
            >
              <option value="">{ui.newSlide}…</option>
              <option value="content">{ui.layoutContent}</option>
              <option value="title">{ui.layoutTitle}</option>
              <option value="blank">{ui.layoutBlank}</option>
            </select>
            <ToolButton
              label={ui.duplicateSlide!}
              onClick={() => {
                commitEdit();
                apply((d) => insertSlide(d, slideIndex + 1, copySlide(d.slides[slideIndex]!)));
                setCurrent(slideIndex + 1);
                setSelected(-1);
              }}
              testId="slides-duplicate"
            >
              <Copy size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.moveUp!} disabled={slideIndex === 0} onClick={() => shiftSlide(-1)} testId="slides-up">
              <ArrowUp size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.moveDown!} disabled={slideIndex === deck.slides.length - 1} onClick={() => shiftSlide(1)} testId="slides-down">
              <ArrowDown size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.hideSlide!} active={!!slide.hidden} onClick={() => updateSlide((s) => ({ ...s, hidden: !s.hidden || undefined }))} testId="slides-hide">
              <EyeOff size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.deleteSlide!} onClick={removeSlide} testId="slides-delete">
              <Trash2 size={16} aria-hidden="true" />
            </ToolButton>
            <Sep />
            <ToolButton label={ui.addText!} onClick={() => insertShape(textBoxAt(deck, centre().cx, centre().cy), true)} testId="slides-add-text">
              <Type size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.addPicture!} onClick={() => pictureInputRef.current?.click()} testId="slides-add-picture">
              <ImagePlus size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.addRect!} onClick={() => insertShape(shapeAt(deck, "rect", centre().cx, centre().cy))} testId="slides-add-rect">
              <Square size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.addEllipse!} onClick={() => insertShape(shapeAt(deck, "ellipse", centre().cx, centre().cy))} testId="slides-add-ellipse">
              <Circle size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.addTable!} onClick={() => insertShape(tableAt(centre().cx, centre().cy, 3, 3, Math.round(deck.width * 0.6)))} testId="slides-add-table">
              <Table size={16} aria-hidden="true" />
            </ToolButton>
            <input
              ref={pictureInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                const files = [...(e.target.files ?? [])];
                e.target.value = "";
                void insertPictures(files);
              }}
              data-testid="slides-picture-input"
            />
            <Sep />
            <ToolButton label={ui.bringForward!} disabled={!sel || selected === shapes.length - 1} onClick={() => stack(1)} testId="slides-forward">
              <BringToFront size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.sendBackward!} disabled={!sel || selected === 0} onClick={() => stack(-1)} testId="slides-backward">
              <SendToBack size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.deleteShape!} disabled={!sel} onClick={removeShape} testId="slides-delete-shape">
              <Trash2 size={16} aria-hidden="true" className="text-danger" />
            </ToolButton>
          </div>
          <div role="toolbar" aria-label={ui.textTools} className="mt-1 flex flex-wrap items-center gap-1" data-testid="slides-text-tools">
            <ToolButton
              label={ui.smaller!}
              disabled={!target}
              onClick={() => {
                commitEdit();
                updateText((s) => stepSize(s, -1));
              }}
              testId="slides-smaller"
            >
              <Minus size={16} aria-hidden="true" />
            </ToolButton>
            <span className="text-muted min-w-10 text-center text-sm tabular-nums" data-testid="slides-size">
              {target ? format(ui.points!, { size: String(boxSize(target)) }) : "\u2013"}
            </span>
            <ToolButton
              label={ui.bigger!}
              disabled={!target}
              onClick={() => {
                commitEdit();
                updateText((s) => stepSize(s, 1));
              }}
              testId="slides-bigger"
            >
              <Plus size={16} aria-hidden="true" />
            </ToolButton>
            <Sep />
            <ToolButton label={ui.bold!} disabled={!target} active={!!target && !editing && boxHas(target, "bold")} onClick={() => (editing ? runCommand("bold") : updateText((s) => toggleBox(s, "bold")))} testId="slides-bold">
              <Bold size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.italic!} disabled={!target} active={!!target && !editing && boxHas(target, "italic")} onClick={() => (editing ? runCommand("italic") : updateText((s) => toggleBox(s, "italic")))} testId="slides-italic">
              <Italic size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.underline!} disabled={!target} active={!!target && !editing && boxHas(target, "underline")} onClick={() => (editing ? runCommand("underline") : updateText((s) => toggleBox(s, "underline")))} testId="slides-underline">
              <Underline size={16} aria-hidden="true" />
            </ToolButton>
            <label className={`btn btn-ghost min-h-9 min-w-9 px-2 ${target ? "cursor-pointer" : "opacity-50"}`} title={ui.color}>
              <span className="sr-only">{ui.color}</span>
              <input
                type="color"
                className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0"
                disabled={!target}
                value={`#${target?.paragraphs.flatMap((p) => p.runs)[0]?.color ?? "000000"}`}
                onChange={(e) => {
                  commitEdit();
                  updateText((s) => colorBox(s, e.target.value.slice(1).toUpperCase()));
                }}
                data-testid="slides-color"
              />
            </label>
            <Sep />
            {(["l", "ctr", "r"] as const).map((a) => (
              <ToolButton
                key={a}
                label={ui[`align_${a}`]!}
                disabled={!target}
                active={!!target && target.paragraphs.every((p) => (p.align ?? "l") === a)}
                onClick={() => {
                  commitEdit();
                  updateText((s) => alignBox(s, a));
                }}
                testId={`slides-align-${a}`}
              >
                {a === "l" ? <AlignLeft size={16} aria-hidden="true" /> : a === "ctr" ? <AlignCenter size={16} aria-hidden="true" /> : <AlignRight size={16} aria-hidden="true" />}
              </ToolButton>
            ))}
            <ToolButton
              label={ui.bullets!}
              disabled={!target}
              active={!!target && target.paragraphs.every((p) => !!p.bullet && "char" in p.bullet)}
              onClick={() => {
                commitEdit();
                updateText((s) => toggleBullets(s, false));
              }}
              testId="slides-bullets"
            >
              <List size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton
              label={ui.numbers!}
              disabled={!target}
              active={!!target && target.paragraphs.every((p) => !!p.bullet && "numbered" in p.bullet)}
              onClick={() => {
                commitEdit();
                updateText((s) => toggleBullets(s, true));
              }}
              testId="slides-numbers"
            >
              <ListOrdered size={16} aria-hidden="true" />
            </ToolButton>
            {selTable && (
              <>
                <Sep />
                <span role="group" aria-label={ui.tableTools} className="flex flex-wrap items-center gap-1" data-testid="slides-table-tools">
                  <ToolButton label={ui.rowAbove!} onClick={() => tableOp("rowAbove")} testId="slides-row-above">
                    <BetweenHorizontalStart size={16} aria-hidden="true" />
                  </ToolButton>
                  <ToolButton label={ui.rowBelow!} onClick={() => tableOp("rowBelow")} testId="slides-row-below">
                    <BetweenHorizontalEnd size={16} aria-hidden="true" />
                  </ToolButton>
                  <ToolButton label={ui.colLeft!} onClick={() => tableOp("colLeft")} testId="slides-col-left">
                    <BetweenVerticalStart size={16} aria-hidden="true" />
                  </ToolButton>
                  <ToolButton label={ui.colRight!} onClick={() => tableOp("colRight")} testId="slides-col-right">
                    <BetweenVerticalEnd size={16} aria-hidden="true" />
                  </ToolButton>
                  <ToolButton label={ui.deleteRow!} disabled={selTable.rows.length < 2} onClick={() => tableOp("deleteRow")} testId="slides-delete-row">
                    <Rows2 size={16} aria-hidden="true" className="text-danger" />
                  </ToolButton>
                  <ToolButton label={ui.deleteCol!} disabled={selTable.columns.length < 2} onClick={() => tableOp("deleteCol")} testId="slides-delete-col">
                    <Columns2 size={16} aria-hidden="true" className="text-danger" />
                  </ToolButton>
                  <ToolButton
                    label={ui.mergeRight!}
                    disabled={!selCell || mergeCells(selTable, selCell.row, selCell.col, "right") === selTable}
                    onClick={() => cellOp((t, r, c) => mergeCells(t, r, c, "right"))}
                    testId="slides-merge-right"
                  >
                    <TableCellsMerge size={16} aria-hidden="true" />
                  </ToolButton>
                  <ToolButton
                    label={ui.mergeDown!}
                    disabled={!selCell || mergeCells(selTable, selCell.row, selCell.col, "down") === selTable}
                    onClick={() => cellOp((t, r, c) => mergeCells(t, r, c, "down"))}
                    testId="slides-merge-down"
                  >
                    <TableCellsMerge size={16} aria-hidden="true" className="rotate-90" />
                  </ToolButton>
                  <ToolButton label={ui.splitCell!} disabled={!selCell || splitCell(selTable, selCell.row, selCell.col) === selTable} onClick={() => cellOp(splitCell)} testId="slides-split-cell">
                    <TableCellsSplit size={16} aria-hidden="true" />
                  </ToolButton>
                  <label className={`btn btn-ghost min-h-9 min-w-9 gap-1 px-2 ${selCell ? "cursor-pointer" : "opacity-50"}`} title={ui.cellFill}>
                    <span className="sr-only">{ui.cellFill}</span>
                    <PaintBucket size={16} aria-hidden="true" />
                    <input
                      type="color"
                      className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0"
                      disabled={!selCell}
                      value={`#${(selCell && selTable.rows[selCell.row]?.cells[selCell.col]?.fill) || "FFFFFF"}`}
                      onChange={(e) => cellOp((t, r, c) => fillCell(t, r, c, e.target.value.slice(1).toUpperCase()))}
                      data-testid="slides-cell-fill"
                    />
                  </label>
                  <ToolButton
                    label={ui.noFill!}
                    disabled={!selCell || !selTable.rows[selCell.row]?.cells[selCell.col]?.fill}
                    onClick={() => cellOp((t, r, c) => fillCell(t, r, c, null))}
                    testId="slides-no-fill"
                  >
                    <PaintBucket size={16} aria-hidden="true" className="opacity-60" />
                    <X size={10} aria-hidden="true" className="-ml-1.5 self-end" />
                  </ToolButton>
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-3">
          <nav aria-label={ui.slides}>
            <ol className="flex gap-1 overflow-x-auto pb-1 [&>li]:w-36 [&>li]:shrink-0">
              {deck.slides.map((s, i) => (
                <Thumb key={i} deck={deck} slide={s} index={i} current={i === slideIndex} pics={pics} version={version} font={font} label={format(s.hidden ? ui.slideHidden! : ui.slideN!, { n: String(i + 1) })} onSelect={openSlide} />
              ))}
            </ol>
          </nav>
          <div className="min-w-0 flex-1 space-y-2">
            <div
              ref={stageRef}
              className="border-border relative w-full touch-none overflow-hidden rounded-md border bg-white shadow-sm select-none"
              style={{ aspectRatio: `${deck.width} / ${deck.height}` }}
              onPointerDown={(e) => {
                if (e.target === e.currentTarget || e.target === canvasRef.current) {
                  commitEdit();
                  setSelected(-1);
                }
              }}
              data-testid="slides-stage"
            >
              <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden="true" />
              {scale > 0 &&
                shapes.map((s, i) => {
                  const isSel = i === selected;
                  const w = Math.max(s.w * scale, 8);
                  const h = Math.max(s.h * scale, 8);
                  const left = s.x * scale - (w - s.w * scale) / 2;
                  const top = s.y * scale - (h - s.h * scale) / 2;
                  const rotation = s.type === "line" ? 0 : (s.rotation ?? 0);
                  const editingThis = editing && isSel && s.type === "text";
                  const editingCell = editing && isSel && s.type === "table" && selCell ? cellBoxes.find((b) => b.row === selCell.row && b.col === selCell.col) : undefined;
                  const shownCell = isSel && s.type === "table" && selCell && !editing ? cellBoxes.find((b) => b.row === selCell.row && b.col === selCell.col) : undefined;
                  const insets = s.type === "text" ? (s.insets ?? [0, 0, 0, 0]) : [0, 0, 0, 0];
                  return (
                    <div
                      key={i}
                      data-shape={i}
                      role="button"
                      tabIndex={0}
                      aria-label={shapeLabel(s, i)}
                      aria-pressed={isSel}
                      className={`absolute outline-none ${isSel ? "ring-2 ring-[var(--color-accent)]" : "hover:ring-1 hover:ring-[var(--color-accent)] focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"} ${editingThis ? "" : s.type === "table" && isSel ? "cursor-text" : "cursor-move"}`}
                      style={{ left, top, width: w, height: h, transform: rotation ? `rotate(${rotation}deg)` : undefined }}
                      onPointerDown={(e) => startDrag(e, i, null)}
                      onPointerMove={moveDrag}
                      onPointerUp={endDrag}
                      onPointerCancel={endDrag}
                      onDoubleClick={() => startEdit(i)}
                      onFocus={() => {
                        if (!editing) setSelected(i);
                      }}
                      onKeyDown={(e) => onShapeKey(e, i)}
                      data-testid={`slides-shape-${i}`}
                    >
                      {s.type === "text" && isEmptyText(s) && !s.fill && !s.geometry && !editingThis && (
                        <span className="text-muted pointer-events-none absolute inset-0 flex items-center justify-center p-1 text-center text-sm italic opacity-80">{s.title ? ui.promptTitle : ui.promptText}</span>
                      )}
                      {editingThis && (
                        <div
                          ref={editRef}
                          contentEditable
                          suppressContentEditableWarning
                          role="textbox"
                          aria-multiline="true"
                          aria-label={ui.editText}
                          lang={lang}
                          spellCheck
                          className={`slide-edit absolute inset-0 flex cursor-text flex-col overflow-visible text-black outline-none ${s.anchor === "ctr" ? "justify-center" : s.anchor === "b" ? "justify-end" : "justify-start"}`}
                          style={{
                            padding: insets.map((v) => `${v * scale}px`).join(" ").replace(/^(\S+) (\S+) (\S+) (\S+)$/, "$2 $3 $4 $1"),
                            whiteSpace: s.wrap ? "pre-wrap" : "pre",
                            lineHeight: 1.2,
                          }}
                          onPointerDown={(e) => e.stopPropagation()}
                          onBlur={commitEdit}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              e.preventDefault();
                              commitEdit();
                              (e.currentTarget.parentElement as HTMLElement).focus();
                            }
                            e.stopPropagation();
                          }}
                          data-testid="slides-text-editor"
                        />
                      )}
                      {shownCell && <span className="pointer-events-none absolute ring-2 ring-[var(--color-accent)] ring-offset-1" style={{ left: shownCell.x, top: shownCell.y, width: shownCell.w, height: shownCell.h }} aria-hidden="true" data-testid="slides-cell" />}
                      {editingCell && s.type === "table" && (
                        <CellEditor
                          editRef={editRef}
                          box={editingCell}
                          table={s}
                          scale={scale}
                          background={cellOf(s, editingCell.row, editingCell.col)?.fill ?? slide.backgroundColor ?? "FFFFFF"}
                          label={format(ui.cellText!, { row: editingCell.row + 1, col: editingCell.col + 1 })}
                          lang={lang}
                          onCommit={commitEdit}
                          onTab={moveCell}
                        />
                      )}
                      {isSel &&
                        !editingThis &&
                        !editingCell &&
                        !rotation &&
                        HANDLES.map((hd) => (
                          <span
                            key={hd}
                            className="border-accent bg-surface absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-sm border-2"
                            style={{ left: `${HANDLE_POS[hd][0] * 100}%`, top: `${HANDLE_POS[hd][1] * 100}%`, cursor: `${hd}-resize` }}
                            onPointerDown={(e) => startDrag(e, i, hd)}
                            onPointerMove={moveDrag}
                            onPointerUp={endDrag}
                            onPointerCancel={endDrag}
                            aria-hidden="true"
                            data-testid={`slides-handle-${hd}`}
                          />
                        ))}
                    </div>
                  );
                })}
            </div>
            <p className="text-muted text-xs">{ui.keys}</p>
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-semibold">{ui.notes}</span>
              <textarea
                key={`${slideIndex}:${history.at}`}
                className="input min-h-20 text-sm"
                defaultValue={notes}
                onBlur={(e) => {
                  const text = e.target.value;
                  if (text === notes) return;
                  updateSlide((s) => ({ ...s, notes: text ? text.split(/\r?\n/).map((line) => ({ runs: line ? [{ text: line, size: 12 }] : [], size: 12 })) : undefined }));
                }}
                data-testid="slides-notes"
              />
            </label>
          </div>
        </div>
      </div>
      <div className="card space-y-3 p-3 sm:p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">{ui.docTitle}</span>
            <input className="input min-h-11" value={title} onChange={(e) => setTitle(e.target.value)} data-testid="slides-title" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">{ui.saveAs}</span>
            <select className="input min-h-11" value={saveFormat} onChange={(e) => setSaveFormat(e.target.value as SaveFormat)} data-testid="slides-format">
              <option value="pptx">{ui.fmtPptx}</option>
              <option value="odp">{ui.fmtOdp}</option>
            </select>
          </label>
        </div>
        <button type="button" className="btn btn-primary min-h-11 px-4" onClick={download} data-testid="download-link">
          <Download size={18} aria-hidden="true" /> {ui.download}
        </button>
        <p className="text-muted text-xs">{ui.note}</p>
      </div>
    </div>
  );
}
