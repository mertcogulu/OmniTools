"use client";

/**
 * Document editor (own code): a page you type on with headings, bold and italic, lists, links,
 * tables and pictures; opens DOCX, ODT, RTF, DOC, Markdown, HTML and text, and saves DOCX, ODT,
 * HTML or text. What the page shows is exactly what the saved file holds.
 */
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Baseline,
  Bold,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Download,
  Highlighter,
  ImagePlus,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link2,
  List,
  ListOrdered,
  Redo2,
  RemoveFormatting,
  Search,
  Strikethrough,
  Subscript,
  Superscript,
  Table,
  Underline,
  Undo2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import type { ToolUiProps } from "@/tools/types";
import { blocksToEditorHtml, cleanHtml, dataUri, documentStats, editorHtmlToModel, imageMime, loadDocument } from "./doc-editor";
import { findInBlocks, locate } from "./doc-find";
import { docxToText } from "./docx";
import { writeDocx } from "./docx-writer";
import { writeOdt } from "./odt";
import { DOCUMENT_FONT, tidyFont } from "./text-font";
import { FONT_SIZE_STEPS } from "./text-size";
import { escapeHtml } from "./xml";

type Ui = Record<string, string>;
/** Colours offered for text and for highlighting, with the message key of each one's name. */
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
/** Word's own highlight colours, so a saved DOCX keeps them as highlights. */
const HIGHLIGHTS = [
  ["FFFF00", "cYellow"],
  ["00FF00", "cBrightGreen"],
  ["00FFFF", "cTurquoise"],
  ["FF00FF", "cPink"],
  ["C0C0C0", "cLightGray"],
] as const;
type SaveFormat = "docx" | "odt" | "html" | "txt";
type BlockStyle = "p" | "h1" | "h2" | "h3" | "blockquote" | "pre";
interface Formats {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikeThrough: boolean;
  superscript: boolean;
  subscript: boolean;
  insertUnorderedList: boolean;
  insertOrderedList: boolean;
  justifyLeft: boolean;
  justifyCenter: boolean;
  justifyRight: boolean;
  justifyFull: boolean;
  block: BlockStyle;
  inTable: boolean;
  /** The size of the text at the caret as the page draws it, in points. */
  size: number | null;
  /** The font the text at the caret asks for. */
  font: string | null;
}

const FONTS = ["Calibri", "Arial", "Times New Roman", "Georgia", "Verdana", "Courier New"];
const SIZES = [10, 11, 12, 14];
const MIME: Record<SaveFormat, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  odt: "application/vnd.oasis.opendocument.text",
  html: "text/html",
  txt: "text/plain",
};
const MAX_IMAGE = 20 * 1024 * 1024;
const NO_FORMATS: Formats = {
  bold: false,
  italic: false,
  underline: false,
  strikeThrough: false,
  superscript: false,
  subscript: false,
  insertUnorderedList: false,
  insertOrderedList: false,
  justifyLeft: false,
  justifyCenter: false,
  justifyRight: false,
  justifyFull: false,
  block: "p",
  inTable: false,
  size: null,
  font: null,
};
const STATE_COMMANDS = ["bold", "italic", "underline", "strikeThrough", "superscript", "subscript", "insertUnorderedList", "insertOrderedList", "justifyLeft", "justifyCenter", "justifyRight", "justifyFull"] as const;

/** A picture as PNG, JPEG or GIF bytes (other formats are redrawn as PNG). */
async function pictureBytes(file: Blob): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = imageMime(bytes);
  if (mime) return { bytes, mime };
  try {
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    bitmap.close();
    const png = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
    return png ? { bytes: new Uint8Array(await png.arrayBuffer()), mime: "image/png" } : null;
  } catch {
    return null;
  }
}

/** Elements whose text is searched apart from the text around them. */
const FIND_BLOCKS = new Set(["P", "H1", "H2", "H3", "H4", "H5", "H6", "LI", "TD", "TH", "BLOCKQUOTE", "PRE", "DIV", "TABLE", "TR", "UL", "OL"]);

/** The page's text nodes, grouped by the block they are in; a line break or a picture starts a new group. */
function textBlocks(root: HTMLElement): Text[][] {
  const groups: Text[][] = [];
  let group: Text[] | null = null;
  let owner: Node | null = null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  while (walker.nextNode()) {
    const n = walker.currentNode;
    if (n instanceof Text) {
      let b: Node | null = n.parentNode;
      while (b && b !== root && !FIND_BLOCKS.has(b.nodeName)) b = b.parentNode;
      if (!group || b !== owner) {
        group = [];
        groups.push(group);
        owner = b;
      }
      group.push(n);
    } else if (n.nodeName === "BR" || n.nodeName === "IMG" || FIND_BLOCKS.has(n.nodeName)) group = null;
  }
  return groups;
}

/** Shows the matches with the CSS Custom Highlight API, where the browser has it. */
function paintMatches(ranges: Range[], current: number) {
  if (typeof Highlight === "undefined" || !("highlights" in CSS)) return;
  CSS.highlights.set("doc-find", new Highlight(...ranges.filter((_, i) => i !== current)));
  if (ranges[current]) CSS.highlights.set("doc-find-current", new Highlight(ranges[current]));
  else CSS.highlights.delete("doc-find-current");
}

function ToolButton({ label, active, onClick, testId, children }: { label: string; active?: boolean; onClick: () => void; testId: string; children: ReactNode }) {
  return (
    <button
      type="button"
      className={`btn min-h-9 min-w-9 px-2 ${active ? "bg-accent-soft text-accent-text" : "btn-ghost"}`}
      aria-label={label}
      aria-pressed={active === undefined ? undefined : active}
      title={label}
      // Keep the caret in the document while a button is pressed.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      data-testid={testId}
    >
      {children}
    </button>
  );
}
const Sep = () => <span className="mx-0.5 h-6 w-px bg-[var(--color-border)]" aria-hidden="true" />;

export function DocxEditorTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const editorRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const savedRange = useRef<Range | null>(null);
  const [formats, setFormats] = useState<Formats>(NO_FORMATS);
  const [stats, setStats] = useState({ words: 0, characters: 0 });
  const [title, setTitle] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [panel, setPanel] = useState<null | "link" | "table" | "find" | "color" | "highlight">(null);
  const [find, setFind] = useState({ query: "", replacement: "", matchCase: false, wholeWord: false, replacing: false });
  const [found, setFound] = useState<{ count: number; current: number; note: string | null }>({ count: 0, current: -1, note: null });
  const matchRanges = useRef<Range[]>([]);
  const bulkReplace = useRef(false);
  const findRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLInputElement>(null);
  const [linkUrl, setLinkUrl] = useState("");
  const [linkError, setLinkError] = useState(false);
  const [tableSize, setTableSize] = useState({ rows: 3, cols: 3 });
  const [saveFormat, setSaveFormat] = useState<SaveFormat>("docx");
  const [font, setFont] = useState("Calibri");
  const [size, setSize] = useState(11);
  const [dirty, setDirty] = useState(false);
  const lang = { tr: "tr-TR", ru: "ru-RU" }[locale as string] ?? "en-US";

  const refresh = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    setStats(documentStats(el.innerText));
    const sel = document.getSelection();
    if (!sel || !sel.rangeCount || !el.contains(sel.anchorNode)) return;
    const next = { ...NO_FORMATS };
    for (const c of STATE_COMMANDS) next[c] = document.queryCommandState(c);
    const block = String(document.queryCommandValue("formatBlock") || "p").toLowerCase();
    next.block = (["h1", "h2", "h3", "blockquote", "pre"].includes(block) ? block : "p") as BlockStyle;
    let n: Node | null = sel.anchorNode;
    while (n && n !== el && !(n instanceof HTMLTableElement)) n = n.parentNode;
    next.inTable = !!n && n !== el;
    const at = sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement;
    const px = at ? parseFloat(getComputedStyle(at).fontSize) : NaN;
    next.size = Number.isFinite(px) ? Math.round(px * 1.5) / 2 : null;
    next.font = at ? (tidyFont(getComputedStyle(at).fontFamily) ?? null) : null;
    setFormats(next);
  }, []);

  useEffect(() => {
    const el = editorRef.current!;
    el.innerHTML = "<p><br></p>";
    document.execCommand("defaultParagraphSeparator", false, "p");
    document.execCommand("styleWithCSS", false, "false");
    document.addEventListener("selectionchange", refresh);
    return () => document.removeEventListener("selectionchange", refresh);
  }, [refresh]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const findOpen = panel === "find";
  useEffect(() => {
    if (findOpen) {
      findRef.current?.focus();
      findRef.current?.select();
      return;
    }
    matchRanges.current = [];
    if (typeof Highlight !== "undefined" && "highlights" in CSS) {
      CSS.highlights.delete("doc-find");
      CSS.highlights.delete("doc-find-current");
    }
  }, [findOpen]);

  /** Runs an editing command on the page, keeping the browser's own undo history. */
  const run = (command: string, value?: string) => {
    editorRef.current!.focus();
    document.execCommand(command, false, value);
    setDirty(true);
    refresh();
  };
  const rememberSelection = () => {
    const sel = document.getSelection();
    savedRange.current = sel && sel.rangeCount && editorRef.current!.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
  };
  const restoreSelection = () => {
    editorRef.current!.focus();
    const sel = document.getSelection();
    if (savedRange.current && sel) {
      sel.removeAllRanges();
      sel.addRange(savedRange.current);
    }
  };
  const insertHtml = (html: string) => run("insertHTML", html);

  /* ----- find and replace ----- */
  /** Brings a match into view, in the middle of what the sticky toolbar and find bar leave visible. */
  const reveal = (r: Range | undefined) => {
    if (!r) return;
    const box = r.getBoundingClientRect();
    const top = (findRef.current?.closest(".sticky")?.getBoundingClientRect().bottom ?? 120) + 8;
    if (box.top < top || box.bottom > window.innerHeight - 24) window.scrollBy({ top: box.top - (top + window.innerHeight) / 2 });
  };
  /** Finds the matches on the page; the current one is the first at or after `from` (the first of all without it). */
  const search = (opts: typeof find, from: Range | null, note: string | null = null) => {
    const groups = textBlocks(editorRef.current!);
    const matches = findInBlocks(
      groups.map((g) => g.map((t) => t.data).join("")),
      opts.query,
      opts,
    );
    const ranges = matches.map((m) => {
      const lengths = groups[m.block]!.map((t) => t.data.length);
      const a = locate(lengths, m.start, false);
      const b = locate(lengths, m.end, true);
      const r = document.createRange();
      r.setStart(groups[m.block]![a.node]!, a.offset);
      r.setEnd(groups[m.block]![b.node]!, b.offset);
      return r;
    });
    let current = ranges.length ? 0 : -1;
    if (from && ranges.length) {
      const i = ranges.findIndex((r) => r.compareBoundaryPoints(Range.START_TO_START, from) >= 0);
      current = i < 0 ? 0 : i;
    }
    matchRanges.current = ranges;
    paintMatches(ranges, current);
    setFound({ count: ranges.length, current, note });
    return ranges[current];
  };
  const caretRange = () => {
    const sel = document.getSelection();
    return sel && sel.rangeCount && editorRef.current!.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
  };
  const openFind = (replacing: boolean) => {
    rememberSelection();
    const next = { ...find, replacing: find.replacing || replacing };
    setFind(next);
    setPanel("find");
    reveal(search(next, savedRange.current));
    findRef.current?.focus();
    findRef.current?.select();
  };
  const changeFind = (next: typeof find) => {
    setFind(next);
    reveal(search(next, savedRange.current));
  };
  const closeFind = () => {
    const r = matchRanges.current[found.current];
    setPanel(null);
    editorRef.current!.focus();
    const sel = document.getSelection();
    if (r && sel) {
      sel.removeAllRanges();
      sel.addRange(r);
    } else restoreSelection();
  };
  const findStep = (back: boolean) => {
    const ranges = matchRanges.current;
    if (!ranges.length) return;
    const current = (found.current + (back ? ranges.length - 1 : 1)) % ranges.length;
    paintMatches(ranges, current);
    setFound({ count: ranges.length, current, note: null });
    savedRange.current = ranges[current]!.cloneRange();
    reveal(ranges[current]);
  };
  /** Replaces the current match and moves to the next one. */
  const replaceOne = () => {
    const r = matchRanges.current[found.current];
    if (!r) return;
    const sel = document.getSelection()!;
    editorRef.current!.focus();
    sel.removeAllRanges();
    sel.addRange(r);
    if (find.replacement) run("insertText", find.replacement);
    else run("delete");
    savedRange.current = caretRange();
    reveal(search(find, savedRange.current));
    replaceRef.current?.focus();
  };
  /** Replaces every match, last first so the others stay where they are; each is a step of the browser's undo. */
  const replaceAll = () => {
    const ranges = matchRanges.current.slice();
    if (!ranges.length) return;
    const sel = document.getSelection()!;
    editorRef.current!.focus();
    bulkReplace.current = true;
    for (let i = ranges.length - 1; i >= 0; i--) {
      sel.removeAllRanges();
      sel.addRange(ranges[i]!);
      if (find.replacement) document.execCommand("insertText", false, find.replacement);
      else document.execCommand("delete");
    }
    bulkReplace.current = false;
    setDirty(true);
    refresh();
    savedRange.current = caretRange();
    search(find, null, format(ui.findReplaced!, { count: ranges.length }));
    replaceRef.current?.focus();
  };

  const applyLink = () => {
    let url = linkUrl.trim();
    if (url && !/^[a-z][a-z0-9+.-]*:/i.test(url)) url = (url.includes("@") && !url.includes("/") ? "mailto:" : "https://") + url;
    if (!/^(https?:\/\/[^\s]+|mailto:[^\s]+)$/i.test(url)) return setLinkError(true);
    restoreSelection();
    const sel = document.getSelection();
    if (sel && sel.isCollapsed) insertHtml(`<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`);
    else run("createLink", url);
    setPanel(null);
  };
  const removeLink = () => {
    restoreSelection();
    run("unlink");
    setPanel(null);
  };
  const insertTable = () => {
    restoreSelection();
    const rows = Math.min(50, Math.max(1, tableSize.rows));
    const cols = Math.min(20, Math.max(1, tableSize.cols));
    const row = `<tr>${"<td><br></td>".repeat(cols)}</tr>`;
    insertHtml(`<table><tbody>${row.repeat(rows)}</tbody></table><p><br></p>`);
    setPanel(null);
  };
  /** Changes the table around the caret: a row or column added after the caret's, or the caret's removed. */
  const editTable = (change: "addRow" | "addCol" | "delRow" | "delCol") => {
    const sel = document.getSelection();
    let n: Node | null = sel?.anchorNode ?? null;
    let cell: HTMLTableCellElement | null = null;
    while (n && n !== editorRef.current) {
      if (!cell && n instanceof HTMLTableCellElement) cell = n;
      if (n instanceof HTMLTableElement) break;
      n = n.parentNode;
    }
    if (!(n instanceof HTMLTableElement) || !cell) return;
    const table = n;
    const rowIndex = (cell.parentElement as HTMLTableRowElement).rowIndex;
    const colIndex = cell.cellIndex;
    const copy = table.cloneNode(true) as HTMLTableElement;
    const rows = [...copy.rows];
    if (change === "addRow") {
      const width = Math.max(...rows.map((r) => r.cells.length));
      const tr = document.createElement("tr");
      tr.innerHTML = "<td><br></td>".repeat(width);
      rows[rowIndex]!.after(tr);
    } else if (change === "addCol") for (const r of rows) (r.cells[Math.min(colIndex, r.cells.length - 1)] ?? r).insertAdjacentHTML(r.cells.length ? "afterend" : "beforeend", "<td><br></td>");
    else if (change === "delRow") rows[rowIndex]!.remove();
    else for (const r of rows) r.cells[colIndex]?.remove();
    const empty = !copy.rows.length || [...copy.rows].every((r) => !r.cells.length);
    const range = document.createRange();
    range.selectNode(table);
    sel!.removeAllRanges();
    sel!.addRange(range);
    if (empty) run("delete");
    else insertHtml(copy.outerHTML);
  };
  const openLinkPanel = () => {
    rememberSelection();
    const sel = document.getSelection();
    let n: Node | null = sel?.anchorNode ?? null;
    while (n && n !== editorRef.current && !(n instanceof HTMLAnchorElement)) n = n.parentNode;
    setLinkUrl(n instanceof HTMLAnchorElement ? (n.getAttribute("href") ?? "") : "");
    setLinkError(false);
    setPanel(panel === "link" ? null : "link");
  };
  const openTablePanel = () => {
    rememberSelection();
    setPanel(panel === "table" ? null : "table");
  };
  const openColorPanel = (kind: "color" | "highlight") => {
    rememberSelection();
    setPanel(panel === kind ? null : kind);
  };
  /** Colours the selected text (or what is typed next), or takes its colour away (null): one step of undo. */
  const colorText = (kind: "color" | "highlight", hex: string | null) => {
    // The selection the person sees, if it is still on the page; otherwise the one the panel opened with
    // (the custom colour's picker takes the focus).
    const sel = document.getSelection();
    if (sel && sel.rangeCount && editorRef.current!.contains(sel.anchorNode)) savedRange.current = sel.getRangeAt(0).cloneRange();
    restoreSelection();
    // Black is the automatic colour: it is saved without a colour.
    if (kind === "color") run("foreColor", `#${hex ?? "000000"}`);
    else run("hiliteColor", hex ? `#${hex}` : "transparent");
    setPanel(null);
  };
  const insertPictures = async (files: File[]) => {
    for (const f of files) {
      if (!f.type.startsWith("image/") || f.size > MAX_IMAGE) continue;
      const picture = await pictureBytes(f);
      if (picture) insertHtml(`<img src="${dataUri(picture.bytes, picture.mime)}" alt="">`);
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
    const html = e.clipboardData.getData("text/html");
    const text = e.clipboardData.getData("text/plain");
    e.preventDefault();
    if (html) insertHtml(cleanHtml(html));
    else if (files.length) void insertPictures(files);
    else if (text) run("insertText", text);
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const files = [...e.dataTransfer.files];
    // Put the caret where the drop happened.
    const doc = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };
    const range = doc.caretRangeFromPoint?.(e.clientX, e.clientY);
    if (range) {
      const sel = document.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
    }
    if (files.length) void insertPictures(files);
    else {
      const html = e.dataTransfer.getData("text/html");
      const text = e.dataTransfer.getData("text/plain");
      if (html) insertHtml(cleanHtml(html));
      else if (text) run("insertText", text);
    }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (panel !== "link") openLinkPanel();
    } else if (mod && !e.altKey && (e.key.toLowerCase() === "f" || e.key.toLowerCase() === "h")) {
      e.preventDefault();
      openFind(e.key.toLowerCase() === "h");
    } else if (e.key === "Tab" && (formats.insertOrderedList || formats.insertUnorderedList)) {
      e.preventDefault();
      run(e.shiftKey ? "outdent" : "indent");
    }
  };

  /** Puts new content on the page (outside React, which never renders the editable area's children). */
  const showDocument = useCallback((html: string) => {
    const el = editorRef.current!;
    el.innerHTML = html;
    setStats(documentStats(el.innerText));
    setPanel(null);
  }, []);
  const maxBytes = input.maxFileBytes;
  const tooLarge = format(common.errors.file_too_large, { size: formatBytes(maxBytes, locale) });
  const openFile = useCallback(
    async (f: File) => {
      setError(null);
      setOpened(null);
      try {
        if (f.size > maxBytes) throw new ToolError("file_too_large");
        const bytes = new Uint8Array(await f.arrayBuffer());
        const loaded = loadDocument(bytes, f.name);
        showDocument(loaded.html);
        setTitle(loaded.title);
        // The size most of the text has is the document's size; text in other sizes keeps its own.
        if (loaded.size) setSize(loaded.size);
        if (loaded.font) setFont(loaded.font);
        setFileName(f.name);
        setDirty(false);
        setOpened(format(ui.opened!, { name: f.name }));
        recordRecent(slug);
      } catch (e) {
        const code = e instanceof ToolError ? e.code : "";
        const key = code === "encrypted" || code === "encrypted_entry" ? "err_encrypted" : code === "wrong_format" ? "err_wrong_format" : "err_corrupt";
        setError(code === "file_too_large" ? tooLarge : format(ui[key]!, { name: f.name }));
      }
    },
    [maxBytes, tooLarge, showDocument, slug, ui, setTitle, setDirty, setSize, setFont],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => void openFile(handed));
  }, [slug, openFile]);

  function download() {
    const model = editorHtmlToModel(editorRef.current!.innerHTML);
    const docTitle = title.trim() || undefined;
    const base = fileName ? fileName.replace(/\.[^.]+$/, "") : ui.defaultName!;
    let data: Uint8Array | string;
    if (saveFormat === "docx") data = writeDocx(model.blocks, model.media, { font, size, title: docTitle, lang });
    else if (saveFormat === "odt") data = writeOdt(model.blocks, model.media, { font, size, title: docTitle, lang });
    else if (saveFormat === "txt") data = docxToText({ title: docTitle ?? "", blocks: model.blocks, media: [], read: () => null }, { listMarkers: true });
    else {
      const body = blocksToEditorHtml(model.blocks, (p) => model.media.get(p) ?? null);
      data = `<!DOCTYPE html>\n<html lang="${lang}">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${escapeHtml(docTitle ?? base)}</title>\n<style>body{font-family:${font.includes(" ") ? `"${font}"` : font},sans-serif;font-size:${size}pt;line-height:1.5;max-width:46rem;margin:2rem auto;padding:0 1rem}img{max-width:100%;height:auto}table{border-collapse:collapse}td{border:1px solid #999;padding:.3rem .5rem;vertical-align:top}blockquote{border-left:3px solid #ccc;margin-left:0;padding-left:1rem;color:#444}pre{background:#f4f4f5;padding:.75rem;overflow:auto}</style>\n</head>\n<body>\n${body}\n</body>\n</html>\n`;
    }
    const blob = new Blob([typeof data === "string" ? data : (data as Uint8Array<ArrayBuffer>)], { type: typeof data === "string" ? `${MIME[saveFormat]};charset=utf-8` : MIME[saveFormat] });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = sanitizeFileName(`${base}.${saveFormat}`, `.${saveFormat}`, ui.defaultName!);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setDirty(false);
    recordRecent(slug);
  }


  return (
    <div className="space-y-3">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} multiple={false} accept={[...input.extensions, ...input.mimeTypes].join(",")} hint={ui.hint} compact onFiles={(fs) => fs[0] && void openFile(fs[0])} />
      {error && (
        <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="doc-error">
          <CircleAlert size={18} aria-hidden="true" /> {error}
        </p>
      )}
      {opened && (
        <p className="text-muted text-sm" role="status" data-testid="doc-opened">
          {opened}
        </p>
      )}
      <div className="card space-y-2 p-2 sm:p-3">
        {/* The tools stay in view below the site's header while a long document scrolls. */}
        <div className="bg-surface sticky top-[65px] z-20 -mx-2 space-y-2 px-2 py-1 sm:-mx-3 sm:px-3">
          <div role="toolbar" aria-label={ui.toolbar} className="flex flex-wrap items-center gap-1">
            <ToolButton label={ui.undo!} onClick={() => run("undo")} testId="doc-undo">
              <Undo2 size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.redo!} onClick={() => run("redo")} testId="doc-redo">
              <Redo2 size={16} aria-hidden="true" />
            </ToolButton>
            <Sep />
            <select
              className="input min-h-9 w-36 text-sm"
              aria-label={ui.style}
              value={formats.block}
              onChange={(e) => run("formatBlock", e.target.value === "p" ? "p" : e.target.value)}
              data-testid="doc-style"
            >
              <option value="p">{ui.styleNormal}</option>
              <option value="h1">{ui.styleH1}</option>
              <option value="h2">{ui.styleH2}</option>
              <option value="h3">{ui.styleH3}</option>
              <option value="blockquote">{ui.styleQuote}</option>
              <option value="pre">{ui.styleCode}</option>
            </select>
            {/* The browser's own fontName command (one step of its undo) writes <font face>; "inherit" is the document's font. */}
            <select
              className="input min-h-9 w-40 text-sm"
              aria-label={ui.fontName}
              value=""
              onFocus={rememberSelection}
              onChange={(e) => {
                const sel = document.getSelection();
                if (sel && sel.rangeCount && editorRef.current!.contains(sel.anchorNode)) savedRange.current = sel.getRangeAt(0).cloneRange();
                restoreSelection();
                run("fontName", e.target.value);
              }}
              data-testid="doc-font-name"
            >
              <option value="" hidden>
                {formats.font ?? ui.fontName}
              </option>
              <option value={DOCUMENT_FONT}>{format(ui.fontDocument!, { font })}</option>
              {FONTS.filter((f) => f !== font).map((f) => (
                <option key={f} value={f} style={{ fontFamily: f }}>
                  {f}
                </option>
              ))}
            </select>
            {/* The browser's own fontSize command (one step of its undo) writes <font size>, drawn and saved in points (FONT_SIZE_STEPS). */}
            <select
              className="input min-h-9 w-32 text-sm"
              aria-label={ui.fontSize}
              value=""
              onFocus={rememberSelection}
              onChange={(e) => {
                // The selection on the page, if it is still there; otherwise the one the menu was opened with.
                const sel = document.getSelection();
                if (sel && sel.rangeCount && editorRef.current!.contains(sel.anchorNode)) savedRange.current = sel.getRangeAt(0).cloneRange();
                restoreSelection();
                run("fontSize", e.target.value);
              }}
              data-testid="doc-font-size"
            >
              <option value="" hidden>
                {formats.size ? format(ui.points!, { size: String(formats.size) }) : ui.fontSize}
              </option>
              {FONT_SIZE_STEPS.map((pt, i) => (
                <option key={i} value={String(i + 1)}>
                  {pt ? format(ui.points!, { size: String(pt) }) : format(ui.sizeDocument!, { size: String(size) })}
                </option>
              ))}
            </select>
            <Sep />
            <ToolButton label={ui.bold!} active={formats.bold} onClick={() => run("bold")} testId="doc-bold">
              <Bold size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.italic!} active={formats.italic} onClick={() => run("italic")} testId="doc-italic">
              <Italic size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.underline!} active={formats.underline} onClick={() => run("underline")} testId="doc-underline">
              <Underline size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.strike!} active={formats.strikeThrough} onClick={() => run("strikeThrough")} testId="doc-strike">
              <Strikethrough size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.superscript!} active={formats.superscript} onClick={() => run("superscript")} testId="doc-sup">
              <Superscript size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.subscript!} active={formats.subscript} onClick={() => run("subscript")} testId="doc-sub">
              <Subscript size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.link!} active={panel === "link"} onClick={openLinkPanel} testId="doc-link">
              <Link2 size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.textColor!} active={panel === "color"} onClick={() => openColorPanel("color")} testId="doc-color">
              <Baseline size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.highlight!} active={panel === "highlight"} onClick={() => openColorPanel("highlight")} testId="doc-highlight">
              <Highlighter size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.clearFormat!} onClick={() => run("removeFormat")} testId="doc-clear">
              <RemoveFormatting size={16} aria-hidden="true" />
            </ToolButton>
            <Sep />
            <ToolButton label={ui.bullets!} active={formats.insertUnorderedList} onClick={() => run("insertUnorderedList")} testId="doc-bullets">
              <List size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.numbers!} active={formats.insertOrderedList} onClick={() => run("insertOrderedList")} testId="doc-numbers">
              <ListOrdered size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.outdent!} onClick={() => run("outdent")} testId="doc-outdent">
              <IndentDecrease size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.indent!} onClick={() => run("indent")} testId="doc-indent">
              <IndentIncrease size={16} aria-hidden="true" />
            </ToolButton>
            <Sep />
            <ToolButton label={ui.alignLeft!} active={formats.justifyLeft} onClick={() => run("justifyLeft")} testId="doc-align-left">
              <AlignLeft size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.alignCenter!} active={formats.justifyCenter} onClick={() => run("justifyCenter")} testId="doc-align-center">
              <AlignCenter size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.alignRight!} active={formats.justifyRight} onClick={() => run("justifyRight")} testId="doc-align-right">
              <AlignRight size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.alignJustify!} active={formats.justifyFull} onClick={() => run("justifyFull")} testId="doc-align-justify">
              <AlignJustify size={16} aria-hidden="true" />
            </ToolButton>
            <Sep />
            <ToolButton label={ui.table!} active={panel === "table"} onClick={openTablePanel} testId="doc-table">
              <Table size={16} aria-hidden="true" />
            </ToolButton>
            <ToolButton label={ui.image!} onClick={() => imageInputRef.current?.click()} testId="doc-image">
              <ImagePlus size={16} aria-hidden="true" />
            </ToolButton>
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                const files = [...(e.target.files ?? [])];
                e.target.value = "";
                editorRef.current!.focus();
                void insertPictures(files);
              }}
              data-testid="doc-image-input"
            />
            <Sep />
            <ToolButton label={ui.find!} active={findOpen} onClick={() => (findOpen ? closeFind() : openFind(true))} testId="doc-find">
              <Search size={16} aria-hidden="true" />
            </ToolButton>
          </div>
          {formats.inTable && (
            <div className="flex flex-wrap items-center gap-1 text-sm" role="group" aria-label={ui.tableTools}>
              <span className="text-muted me-1">{ui.tableTools}:</span>
              {(["addRow", "addCol", "delRow", "delCol"] as const).map((k) => (
                <button key={k} type="button" className="btn btn-ghost min-h-8 px-2 text-sm" onMouseDown={(e) => e.preventDefault()} onClick={() => editTable(k)} data-testid={`doc-${k}`}>
                  {ui[k]}
                </button>
              ))}
            </div>
          )}
          {findOpen && (
            <div
              role="search"
              aria-label={ui.findTitle}
              className="bg-surface-2 flex items-start gap-2 rounded-lg p-2 text-sm"
              data-testid="doc-find-bar"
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
                  className="input min-h-9 w-48 py-1"
                  aria-label={ui.findWhat}
                  placeholder={ui.findWhat}
                  value={find.query}
                  onChange={(e) => changeFind({ ...find, query: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      findStep(e.shiftKey);
                    }
                  }}
                  data-testid="doc-find-query"
                />
                <span className="flex gap-1">
                  <button type="button" className="btn btn-ghost btn-icon min-h-9 min-w-9" onClick={() => findStep(true)} disabled={!found.count} aria-label={ui.findPrev} title={ui.findPrev} data-testid="doc-find-prev">
                    <ChevronUp size={16} aria-hidden="true" />
                  </button>
                  <button type="button" className="btn btn-ghost btn-icon min-h-9 min-w-9" onClick={() => findStep(false)} disabled={!found.count} aria-label={ui.findNext} title={ui.findNext} data-testid="doc-find-next">
                    <ChevronDown size={16} aria-hidden="true" />
                  </button>
                </span>
                <span className="text-muted tabular-nums" role="status" data-testid="doc-find-status">
                  {found.note ?? (find.query ? (found.count ? format(ui.findCount!, { at: found.current + 1, count: found.count }) : ui.findNone) : "")}
                </span>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={find.matchCase} onChange={(e) => changeFind({ ...find, matchCase: e.target.checked })} className="accent-[var(--color-accent)] size-4" data-testid="doc-find-case" />
                  {ui.findCase}
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={find.wholeWord} onChange={(e) => changeFind({ ...find, wholeWord: e.target.checked })} className="accent-[var(--color-accent)] size-4" data-testid="doc-find-whole" />
                  {ui.findWhole}
                </label>
                {find.replacing && (
                  <span className="flex w-full flex-wrap items-center gap-2">
                    <input
                      ref={replaceRef}
                      className="input min-h-9 w-48 py-1"
                      aria-label={ui.replaceWith}
                      placeholder={ui.replaceWith}
                      value={find.replacement}
                      onChange={(e) => setFind({ ...find, replacement: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          replaceOne();
                        }
                      }}
                      data-testid="doc-replace-with"
                    />
                    <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={replaceOne} disabled={!found.count} data-testid="doc-replace">
                      {ui.replace}
                    </button>
                    <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={replaceAll} disabled={!found.count} data-testid="doc-replace-all">
                      {ui.replaceAll}
                    </button>
                  </span>
                )}
              </div>
              <button type="button" className="btn btn-ghost btn-icon min-h-9 min-w-9 shrink-0" onClick={closeFind} aria-label={ui.findClose} title={ui.findClose} data-testid="doc-find-close">
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          )}
          {(panel === "color" || panel === "highlight") && (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={panel === "color" ? ui.textColor : ui.highlight} data-testid="doc-color-panel">
              <span className="mr-1 text-sm font-semibold">{panel === "color" ? ui.textColor : ui.highlight}</span>
              <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onMouseDown={(e) => e.preventDefault()} onClick={() => colorText(panel, null)} data-testid="doc-color-none">
                {panel === "color" ? ui.colorAuto : ui.noHighlight}
              </button>
              {(panel === "color" ? TEXT_COLORS : HIGHLIGHTS).map(([hex, name]) => (
                <button
                  key={hex}
                  type="button"
                  className="h-8 w-8 rounded-md border border-[var(--color-border-strong)]"
                  style={{ background: `#${hex}` }}
                  aria-label={ui[name]}
                  title={ui[name]}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => colorText(panel, hex)}
                  data-testid={`doc-swatch-${hex}`}
                />
              ))}
              <label className="btn btn-ghost min-h-9 cursor-pointer gap-1.5 px-2 text-sm">
                {ui.customColor}
                <input
                  key={panel}
                  type="color"
                  className="h-6 w-7 cursor-pointer border-0 bg-transparent p-0"
                  defaultValue={panel === "color" ? "#c00000" : "#ffff00"}
                  // Applied when the picker closes (change), not on every colour passed on the way (input).
                  ref={(el) => {
                    if (!el) return;
                    const kind = panel;
                    const apply = () => colorText(kind, el.value.slice(1).toUpperCase());
                    el.addEventListener("change", apply);
                    return () => el.removeEventListener("change", apply);
                  }}
                  data-testid="doc-color-custom"
                />
              </label>
            </div>
          )}
          {panel === "link" && (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                applyLink();
              }}
            >
              <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
                <span className="font-semibold">{ui.linkUrl}</span>
                <input
                  className="input min-h-9"
                  type="text"
                  inputMode="url"
                  autoFocus
                  value={linkUrl}
                  onChange={(e) => {
                    setLinkUrl(e.target.value);
                    setLinkError(false);
                  }}
                  aria-invalid={linkError}
                  placeholder="https://"
                  data-testid="doc-link-url"
                />
              </label>
              <button type="submit" className="btn btn-primary min-h-9 px-3" data-testid="doc-link-apply">
                {ui.linkApply}
              </button>
              <button type="button" className="btn btn-secondary min-h-9 px-3" onClick={removeLink}>
                {ui.linkRemove}
              </button>
              {linkError && (
                <p className="text-danger w-full text-sm" role="alert" data-testid="doc-link-error">
                  {ui.linkInvalid}
                </p>
              )}
            </form>
          )}
          {panel === "table" && (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                insertTable();
              }}
            >
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-semibold">{ui.rows}</span>
                <input className="input min-h-9 w-20" type="number" min={1} max={50} value={tableSize.rows} onChange={(e) => setTableSize((s) => ({ ...s, rows: Number(e.target.value) || 1 }))} data-testid="doc-table-rows" />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-semibold">{ui.cols}</span>
                <input className="input min-h-9 w-20" type="number" min={1} max={20} value={tableSize.cols} onChange={(e) => setTableSize((s) => ({ ...s, cols: Number(e.target.value) || 1 }))} data-testid="doc-table-cols" />
              </label>
              <button type="submit" className="btn btn-primary min-h-9 px-3" data-testid="doc-table-insert">
                {ui.tableInsert}
              </button>
            </form>
          )}
        </div>
        <div className="bg-surface-2 rounded-lg p-2 sm:p-4">
          <div
            ref={editorRef}
            contentEditable
            suppressContentEditableWarning
            role="textbox"
            aria-multiline="true"
            aria-label={ui.editor}
            spellCheck
            lang={lang}
            className="doc-editor bg-surface mx-auto min-h-[24rem] max-w-[46rem] rounded-md px-5 py-6 shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] sm:px-10 sm:py-10"
            // The document's font and size; text in the size menu's "document size" (and headings' own) follows --doc-size.
            style={{ fontFamily: `${font.includes(" ") ? `"${font}"` : font}, sans-serif`, fontSize: `${size}pt`, ["--doc-size" as string]: `${size}pt`, ["--doc-font" as string]: `${font.includes(" ") ? `"${font}"` : font}, sans-serif` }}
            onInput={() => {
              setDirty(true);
              refresh();
              if (findOpen && !bulkReplace.current) search(find, caretRange());
            }}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            onDrop={onDrop}
            data-testid="doc-editor"
          />
        </div>
        <p className="text-muted text-sm" aria-live="polite" data-testid="doc-stats">
          {format(ui.stats!, { words: new Intl.NumberFormat(locale).format(stats.words), characters: new Intl.NumberFormat(locale).format(stats.characters) })}
        </p>
        <p className="text-muted text-xs">{ui.keys}</p>
      </div>
      <div className="card space-y-3 p-3 sm:p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">{ui.docTitle}</span>
            <input className="input min-h-11" value={title} onChange={(e) => setTitle(e.target.value)} data-testid="doc-title" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">{ui.saveAs}</span>
            <select className="input min-h-11" value={saveFormat} onChange={(e) => setSaveFormat(e.target.value as SaveFormat)} data-testid="doc-format">
              <option value="docx">{ui.fmtDocx}</option>
              <option value="odt">{ui.fmtOdt}</option>
              <option value="html">{ui.fmtHtml}</option>
              <option value="txt">{ui.fmtTxt}</option>
            </select>
          </label>
          {(saveFormat === "docx" || saveFormat === "odt" || saveFormat === "html") && (
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-semibold">{ui.font}</span>
              <select className="input min-h-11" value={font} onChange={(e) => setFont(e.target.value)} data-testid="doc-font">
                {(FONTS.includes(font) ? FONTS : [font, ...FONTS]).map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(saveFormat === "docx" || saveFormat === "odt" || saveFormat === "html") && (
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-semibold">{ui.size}</span>
              <select className="input min-h-11" value={size} onChange={(e) => setSize(Number(e.target.value))} data-testid="doc-size">
                {(SIZES.includes(size) ? SIZES : [...SIZES, size].sort((a, b) => a - b)).map((s) => (
                  <option key={s} value={s}>
                    {format(ui.points!, { size: String(s) })}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <button type="button" className="btn btn-primary min-h-11 px-4" onClick={download} data-testid="download-link">
          <Download size={18} aria-hidden="true" /> {ui.download}
        </button>
        <p className="text-muted text-xs">{ui.note}</p>
      </div>
    </div>
  );
}
