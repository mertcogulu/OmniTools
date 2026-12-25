"use client";

/**
 * Shared UI for the single-file PDF page tools: Split, Extract, Delete,
 * Reorder and Rotate, plus PDF to PNG, PDF to JPG and PDF to text. One file is loaded, its
 * pages are shown as thumbnails (rendered locally with PDF.js), and the mode
 * decides how pages can be changed and what runs: the page-operations worker
 * (pdf-lib) or, for the conversions, PDF.js itself.
 */
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleAlert,
  ClipboardCopy,
  CircleCheck,
  Download,
  FileText,
  LoaderCircle,
  RotateCcw,
  RotateCw,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import { recordRecent } from "@/lib/storage/local-prefs";
import {
  ToolError,
  throwIfAborted,
  type ToolErrorCode,
} from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import { sniffBlob } from "@/lib/validation/signatures";
import { WorkerClient } from "@/lib/workers/client";
import {
  EXPORT_DPI,
  pageFileName,
  type ExportDpi,
} from "@/tools/pdf/convert/render-scale";
import { hasNoText, joinPages } from "@/tools/pdf/convert/text";
import {
  PdfJsDocument,
  type Thumbnail,
} from "@/tools/pdf/shared/pdfjs-document";
import { zipFiles, type ZipEntry } from "@/tools/pdf/shared/zip";
import type { ToolUiProps } from "@/tools/types";
import {
  normalizeRotation,
  type PageOpsWarningCode,
  type Rotation,
} from "./engine";
import {
  formatPageRanges,
  parsePageRanges,
  rangesToPages,
  rangesToParts,
  splitEvery,
  type ParseResult,
} from "./ranges";
import type { PageOpsOutput, PageOpsWorkerMethods } from "./worker-api";

export type PageToolMode =
  | "split"
  | "extract"
  | "delete"
  | "reorder"
  | "rotate"
  | "to-png"
  | "to-jpg"
  | "to-text";

type ResultWarning = PageOpsWarningCode | "no_text" | "downscaled";

/** Characters shown in the PDF to text preview; the download has everything. */
const TEXT_PREVIEW_CHARS = 50_000;

/** All page tools share the same `ui` keys (checked by a unit test). */
type PageToolMessages = Messages["tools"]["extract-pdf-pages"];

interface PageItem {
  /** 0-based index in the source document; stable identity of the page. */
  source: number;
  rotation: Rotation;
  selected: boolean;
}

interface LoadedDoc {
  file: File;
  pageCount: number;
}

type Phase =
  | { kind: "idle"; notice?: string }
  | { kind: "working"; done: number; total: number }
  | {
      kind: "done";
      url: string;
      name: string;
      size: number;
      pageCount: number;
      fileCount: number;
      warnings: ResultWarning[];
      /** Extracted text (PDF to text only), for the preview and copy button. */
      text?: string;
    }
  | { kind: "error"; code: ToolErrorCode };

type SplitMode = "each" | "every" | "ranges";

const THUMB_SIZE = 160;

function createClient() {
  if (!WorkerClient.isSupported()) return null;
  return new WorkerClient<PageOpsWorkerMethods>(
    () =>
      new Worker(new URL("./page-ops.worker.ts", import.meta.url), {
        type: "module",
        name: "pdf-page-ops",
      }),
  );
}

const initialPages = (count: number, selected = false): PageItem[] =>
  Array.from({ length: count }, (_, source) => ({
    source,
    rotation: 0,
    selected,
  }));

const fileStem = (name: string) =>
  name.replace(/\.pdf$/i, "").trim() || "document";

/** Default output name, e.g. "report-split". */
const outputBase = (fileName: string, suffix: string) =>
  `${fileStem(fileName)}-${suffix}`;

export function PdfPageTool({
  mode,
  slug,
  input,
  messages,
}: ToolUiProps & { mode: PageToolMode }) {
  const { locale, common } = useI18n();
  const t = common.pageTool;
  const ui = (messages as PageToolMessages).ui;
  /** PDF to PNG / text: pages are selected for conversion, all by default. */
  const imageMode = mode === "to-png" || mode === "to-jpg";
  const imageExt = mode === "to-jpg" ? ".jpg" : ".png";
  const imageType = mode === "to-jpg" ? "image/jpeg" : "image/png";
  const converts = imageMode || mode === "to-text";

  const [doc, setDoc] = useState<LoadedDoc | null>(null);
  const [loadState, setLoadState] = useState<
    | { kind: "none" }
    | { kind: "checking"; name: string }
    | { kind: "error"; code: ToolErrorCode; name: string }
  >({
    kind: "none",
  });
  const [pages, setPages] = useState<PageItem[]>([]);
  const [thumbs, setThumbs] = useState<Record<number, Thumbnail>>({});
  const [thumbsFailed, setThumbsFailed] = useState(false);
  const [thumbsReady, setThumbsReady] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [outputName, setOutputName] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [rangeText, setRangeText] = useState("");
  const [splitMode, setSplitMode] = useState<SplitMode>("each");
  const [everyN, setEveryN] = useState("2");
  const [splitRanges, setSplitRanges] = useState("");
  const [dragSource, setDragSource] = useState<number | null>(null);
  const [dpi, setDpi] = useState<ExportDpi>(150);
  const [pageMarkers, setPageMarkers] = useState(true);
  const [copied, setCopied] = useState(false);

  const clientRef = useRef<ReturnType<typeof createClient>>(null);
  const thumbnailerRef = useRef<PdfJsDocument | null>(null);
  /** The PDF.js document of the loaded file; the conversions need it to run. */
  const pdfjsRef = useRef<Promise<PdfJsDocument> | null>(null);
  const requested = useRef(new Set<number>());
  const abortRef = useRef<AbortController | null>(null);
  const loadToken = useRef(0);
  const resultHeadingRef = useRef<HTMLHeadingElement>(null);
  const focusAfterMove = useRef<string | null>(null);
  const moveButtons = useRef(new Map<string, HTMLButtonElement>());
  const nameId = useId();
  const rangeId = useId();
  const rangeHintId = useId();
  const everyId = useId();
  const previewId = useId();

  useEffect(() => {
    const client = createClient();
    clientRef.current = client;
    client?.warm();
    return () => {
      client?.dispose();
      void thumbnailerRef.current?.destroy();
    };
  }, []);

  const resultUrl = phase.kind === "done" ? phase.url : null;
  useEffect(() => {
    if (!resultUrl) return;
    return () => URL.revokeObjectURL(resultUrl);
  }, [resultUrl]);

  useEffect(() => {
    if (phase.kind === "done") resultHeadingRef.current?.focus();
  }, [phase.kind]);

  useEffect(() => {
    const key = focusAfterMove.current;
    if (!key) return;
    focusAfterMove.current = null;
    moveButtons.current.get(key)?.focus();
  }, [pages]);

  const clearDocument = useCallback(() => {
    abortRef.current?.abort();
    loadToken.current++;
    void thumbnailerRef.current?.destroy();
    thumbnailerRef.current = null;
    pdfjsRef.current?.then((d) => d.destroy()).catch(() => {});
    pdfjsRef.current = null;
    requested.current.clear();
    setDoc(null);
    setPages([]);
    setThumbs({});
    setThumbsFailed(false);
    setThumbsReady(false);
    setRangeText("");
    setSplitRanges("");
    setLoadState({ kind: "none" });
    setPhase({ kind: "idle" });
  }, []);

  const loadFile = useCallback(
    async (file: File, notice?: string) => {
      clearDocument();
      const token = loadToken.current;
      const stale = () => token !== loadToken.current;
      setOutputName(outputBase(file.name, ui.suffix));
      setPhase({ kind: "idle", notice });
      try {
        if (file.size === 0) throw new ToolError("empty_file");
        if (file.size > input.maxFileBytes)
          throw new ToolError("file_too_large");
        setLoadState({ kind: "checking", name: file.name });
        if ((await sniffBlob(file)) !== "pdf") throw new ToolError("not_pdf");
        const buffer = await file.arrayBuffer();
        const client = clientRef.current;
        const info = client
          ? await client.call("inspect", { buffer: buffer.slice(0) })
          : await (await import("./run")).inspect({ buffer: buffer.slice(0) });
        if (stale()) return;
        setDoc({ file, pageCount: info.pageCount });
        setPages(initialPages(info.pageCount, converts));
        if (converts)
          setRangeText(
            formatPageRanges(Array.from({ length: info.pageCount }, (_, i) => i)),
          );
        setLoadState({ kind: "none" });
        setAnnouncement(
          `${file.name}: ${plural(locale, info.pageCount, common.counts.pages)}`,
        );
        // Previews are optional for the page tools: they keep working if
        // PDF.js can't render. The conversions report the failure when run.
        const opening = PdfJsDocument.open(buffer);
        pdfjsRef.current = opening;
        opening.then(
          (pdf) => {
            if (stale()) void pdf.destroy();
            else {
              thumbnailerRef.current = pdf;
              setThumbsReady(true);
            }
          },
          () => !stale() && setThumbsFailed(true),
        );
      } catch (err) {
        if (stale()) return;
        const code = ToolError.from(err).code;
        if (code === "aborted") return;
        setLoadState({ kind: "error", code, name: file.name });
      }
    },
    [clearDocument, common.counts.pages, converts, input.maxFileBytes, locale, ui.suffix],
  );

  const onFiles = useCallback(
    (files: File[]) => {
      if (!files.length) return;
      void loadFile(
        files[0],
        files.length > 1
          ? format(t.oneFileOnly, { file: files[0].name })
          : undefined,
      );
    },
    [loadFile, t.oneFileOnly],
  );

  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    // Deferred so loading (which resets state) doesn't run inside the effect body.
    if (handed.length) queueMicrotask(() => onFiles(handed));
  }, [slug, onFiles]);

  const requestThumb = useCallback((source: number) => {
    const thumbnailer = thumbnailerRef.current;
    if (!thumbnailer || requested.current.has(source)) return;
    requested.current.add(source);
    thumbnailer.render(source, THUMB_SIZE).then(
      (thumb) => thumb && setThumbs((m) => ({ ...m, [source]: thumb })),
      () => {},
    );
  }, []);

  // ── Derived state ────────────────────────────────────────────────────────
  const pageCount = doc?.pageCount ?? 0;
  const selected = pages.filter((p) => p.selected);
  const rangeParse: ParseResult | null = rangeText.trim()
    ? parsePageRanges(rangeText, pageCount)
    : null;

  const splitPlan = useMemo(():
    { parts: number[][] } | { error: ParseResult & { ok: false } } | null => {
    if (mode !== "split" || !pageCount) return null;
    if (splitMode === "each")
      return { parts: rangesToParts(splitEvery(pageCount, 1)) };
    if (splitMode === "every")
      return {
        parts: rangesToParts(
          splitEvery(pageCount, Math.max(1, Number(everyN) || 1)),
        ),
      };
    const parsed = parsePageRanges(splitRanges, pageCount);
    return parsed.ok
      ? { parts: rangesToParts(parsed.ranges) }
      : { error: parsed };
  }, [mode, pageCount, splitMode, everyN, splitRanges]);

  const partOfPage = useMemo(() => {
    const map = new Map<number, number>();
    if (splitPlan && "parts" in splitPlan)
      splitPlan.parts.forEach((part, i) =>
        part.forEach((p) => !map.has(p) && map.set(p, i + 1)),
      );
    return map;
  }, [splitPlan]);

  const changed = pages.some((p, i) => p.source !== i || p.rotation !== 0);
  let blockedReason: string | null = null;
  if ((mode === "extract" || converts) && selected.length === 0)
    blockedReason = ui.blocked;
  if (mode === "delete")
    blockedReason =
      selected.length === 0
        ? ui.blocked
        : selected.length === pageCount
          ? t.cantDeleteAll
          : null;
  if ((mode === "reorder" || mode === "rotate") && !changed)
    blockedReason = ui.blocked;
  if (mode === "split" && (!splitPlan || "error" in splitPlan))
    blockedReason = ui.blocked;
  const working = phase.kind === "working";
  const canRun = !!doc && !blockedReason && !working;

  // ── Page actions ─────────────────────────────────────────────────────────
  function setSelection(next: (p: PageItem) => boolean) {
    const updated = pages.map((p) => ({ ...p, selected: next(p) }));
    setPages(updated);
    setRangeText(
      formatPageRanges(updated.filter((p) => p.selected).map((p) => p.source)),
    );
  }

  function onRangeInput(text: string) {
    setRangeText(text);
    const parsed = parsePageRanges(text, pageCount);
    if (parsed.ok) {
      const chosen = new Set(rangesToPages(parsed.ranges));
      setPages((list) =>
        list.map((p) => ({ ...p, selected: chosen.has(p.source) })),
      );
    } else if (parsed.error === "empty") {
      setPages((list) => list.map((p) => ({ ...p, selected: false })));
    }
  }

  function rotate(source: number | "all", delta: 90 | -90) {
    setPages((list) =>
      list.map((p) =>
        source === "all" || p.source === source
          ? { ...p, rotation: normalizeRotation(p.rotation + delta) }
          : p,
      ),
    );
  }

  function move(source: number, delta: -1 | 1) {
    setPages((list) => {
      const i = list.findIndex((p) => p.source === source);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= list.length) return list;
      const next = [...list];
      [next[i], next[j]] = [next[j], next[i]];
      const atEdge = j === 0 || j === list.length - 1;
      const dir = atEdge
        ? delta < 0
          ? "later"
          : "earlier"
        : delta < 0
          ? "earlier"
          : "later";
      focusAfterMove.current = `${source}:${dir}`;
      setAnnouncement(
        format(t.movedAnnouncement, {
          page: source + 1,
          position: j + 1,
          total: list.length,
        }),
      );
      return next;
    });
  }

  function onPageDrop(e: DragEvent, target: number) {
    e.preventDefault();
    if (dragSource === null || dragSource === target) return;
    setPages((list) => {
      const from = list.findIndex((p) => p.source === dragSource);
      const to = list.findIndex((p) => p.source === target);
      if (from < 0 || to < 0) return list;
      const next = [...list];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      setAnnouncement(
        format(t.movedAnnouncement, {
          page: moved.source + 1,
          position: to + 1,
          total: list.length,
        }),
      );
      return next;
    });
    setDragSource(null);
  }

  // ── Run ──────────────────────────────────────────────────────────────────
  async function run() {
    if (!canRun || !doc) return;
    if (converts) return convert();
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase({ kind: "working", done: 0, total: 1 });
    // Sanitize as a .pdf name, then drop the extension: Split may produce a .zip.
    const base = sanitizeFileName(
      outputName.replace(/\.zip$/i, ""),
      ".pdf",
      `${fileStem(doc.file.name)}-${ui.suffix}`,
    ).slice(0, -".pdf".length);
    try {
      const buffer = await doc.file.arrayBuffer();
      if (controller.signal.aborted) throw new ToolError("aborted");
      const onProgress = (done: number, total: number) =>
        setPhase({ kind: "working", done, total });
      const opts = {
        signal: controller.signal,
        onProgress,
        transfer: [buffer],
      };
      const client = clientRef.current;
      const local = client ? null : await import("./run");
      let out: PageOpsOutput;

      if (mode === "split") {
        const parts = splitPlan && "parts" in splitPlan ? splitPlan.parts : [];
        const payload = { buffer, parts, baseName: base };
        out = client
          ? await client.call("split", payload, opts)
          : await local!.split(payload, opts);
      } else if (mode === "rotate") {
        const rotations = Array.from(
          { length: pageCount },
          (_, i) => pages.find((p) => p.source === i)?.rotation ?? 0,
        );
        out = client
          ? await client.call("rotate", { buffer, rotations }, opts)
          : await local!.rotate({ buffer, rotations }, opts);
      } else {
        const kept =
          mode === "extract"
            ? selected
            : mode === "delete"
              ? pages.filter((p) => !p.selected)
              : pages;
        const plan = kept.map((p) => ({ source: p.source }));
        out = client
          ? await client.call("assemble", { buffer, plan }, opts)
          : await local!.assemble({ buffer, plan }, opts);
      }

      const type = out.kind === "zip" ? "application/zip" : "application/pdf";
      const blob = new Blob([out.buffer], { type });
      setPhase({
        kind: "done",
        url: URL.createObjectURL(blob),
        name: `${base}.${out.kind}`,
        size: blob.size,
        pageCount: out.pageCount,
        fileCount: out.parts?.length ?? 1,
        warnings: out.warnings,
      });
      recordRecent(slug);
    } catch (err) {
      const e = ToolError.from(err);
      if (e.code === "aborted")
        setPhase({ kind: "idle", notice: common.errors.aborted });
      else {
        if (e.code === "unknown") console.error(`[${slug}]`, e.detail);
        setPhase({ kind: "error", code: e.code });
      }
    } finally {
      abortRef.current = null;
    }
  }

  /** PDF to PNG or JPG / PDF to text: render or read the selected pages with PDF.js. */
  async function convert() {
    if (!doc || !pdfjsRef.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    abortRef.current = controller;
    const chosen = selected.map((p) => p.source).sort((a, b) => a - b);
    const total = chosen.length + 1; // one step per page, plus packaging
    setPhase({ kind: "working", done: 0, total });
    const ext = imageMode ? imageExt : ".txt";
    const base = sanitizeFileName(
      outputName.replace(/\.(zip|png|jpe?g|txt)$/i, ""),
      ext,
      outputBase(doc.file.name, ui.suffix),
    ).slice(0, -ext.length);
    try {
      let pdf: PdfJsDocument;
      try {
        pdf = await pdfjsRef.current;
      } catch (err) {
        throw new ToolError("corrupt", { detail: String(err) });
      }
      const warnings: ResultWarning[] = [];
      let blob: Blob;
      let name: string;
      let text: string | undefined;
      if (imageMode) {
        const files: ZipEntry[] = [];
        for (const [i, source] of chosen.entries()) {
          throwIfAborted(signal);
          const image = await pdf.renderImage(source, dpi, imageType);
          if (!image) throw new ToolError("aborted");
          if (image.downscaled && !warnings.includes("downscaled"))
            warnings.push("downscaled");
          files.push({
            name: pageFileName(base, source + 1, pageCount, imageExt),
            bytes: new Uint8Array(await image.blob.arrayBuffer()),
          });
          setPhase({ kind: "working", done: i + 1, total });
        }
        throwIfAborted(signal);
        if (files.length === 1) {
          blob = new Blob([files[0].bytes as Uint8Array<ArrayBuffer>], {
            type: imageType,
          });
          name = `${base}${imageExt}`;
        } else {
          blob = new Blob([zipFiles(files) as Uint8Array<ArrayBuffer>], {
            type: "application/zip",
          });
          name = `${base}.zip`;
        }
      } else {
        const entries = [];
        for (const [i, source] of chosen.entries()) {
          throwIfAborted(signal);
          const pageText = await pdf.text(source);
          if (pageText === null) throw new ToolError("aborted");
          entries.push({ page: source + 1, text: pageText });
          setPhase({ kind: "working", done: i + 1, total });
        }
        throwIfAborted(signal);
        if (hasNoText(entries)) warnings.push("no_text");
        text = joinPages(
          entries,
          pageMarkers ? (page) => format(t.pageMarker, { page }) : undefined,
        );
        blob = new Blob([text], { type: "text/plain;charset=utf-8" });
        name = `${base}.txt`;
      }
      setPhase({
        kind: "done",
        url: URL.createObjectURL(blob),
        name,
        size: blob.size,
        pageCount: chosen.length,
        fileCount: imageMode ? chosen.length : 1,
        warnings,
        text,
      });
      recordRecent(slug);
    } catch (err) {
      const e = ToolError.from(err);
      if (e.code === "aborted")
        setPhase({ kind: "idle", notice: common.errors.aborted });
      else {
        if (e.code === "unknown") console.error(`[${slug}]`, e.detail);
        setPhase({ kind: "error", code: e.code });
      }
    } finally {
      abortRef.current = null;
    }
  }

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard access denied: the text stays selectable in the preview.
    }
  }

  const errorText = (code: ToolErrorCode) =>
    format(common.errors[code], {
      size: formatBytes(input.maxFileBytes, locale),
      min: input.minFiles,
      max: input.maxFiles,
    });

  const rangeErrorText = (r: ParseResult & { ok: false }) =>
    format(t.rangeErrors[r.error], { token: r.token ?? "", max: pageCount });

  // ── Result view ──────────────────────────────────────────────────────────
  if (phase.kind === "done") {
    return (
      <div className="card p-6 sm:p-8">
        <div className="flex items-start gap-3">
          <CircleCheck
            size={28}
            aria-hidden="true"
            className="text-success shrink-0"
          />
          <div className="min-w-0">
            <h2
              ref={resultHeadingRef}
              tabIndex={-1}
              className="text-xl font-bold outline-none"
            >
              {ui.resultTitle}
            </h2>
            <p
              className="text-muted mt-1 break-all"
              data-testid="result-summary"
            >
              <span className="text-fg font-medium">{phase.name}</span> ·{" "}
              {phase.fileCount > 1
                ? format(t.resultFiles, {
                    files: plural(locale, phase.fileCount, common.counts.files),
                    pages: plural(locale, phase.pageCount, common.counts.pages),
                    size: formatBytes(phase.size, locale),
                  })
                : format(t.resultSummary, {
                    pages: plural(locale, phase.pageCount, common.counts.pages),
                    size: formatBytes(phase.size, locale),
                  })}
            </p>
            {phase.name.endsWith(".zip") && (
              <p className="text-muted mt-1 text-sm">{t.zipNote}</p>
            )}
          </div>
        </div>
        <div className="mt-6 flex flex-wrap gap-3">
          <a
            href={phase.url}
            download={phase.name}
            className="btn btn-primary"
            data-testid="download-link"
          >
            <Download size={18} aria-hidden="true" /> {common.actions.download}
          </a>
          {phase.text !== undefined && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => copyText(phase.text!)}
              aria-live="polite"
            >
              {copied ? (
                <Check size={18} aria-hidden="true" />
              ) : (
                <ClipboardCopy size={18} aria-hidden="true" />
              )}{" "}
              {copied ? t.copied : t.copyText}
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setPhase({ kind: "idle" })}
          >
            {t.backToEditing}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={clearDocument}
          >
            <RotateCcw size={18} aria-hidden="true" />{" "}
            {common.actions.startOver}
          </button>
        </div>
        {phase.warnings.length > 0 && (
          <div className="bg-warning-soft mt-6 rounded-xl p-4" role="note">
            <h3 className="text-warning flex items-center gap-2 text-sm font-semibold">
              <TriangleAlert size={18} aria-hidden="true" /> {t.notices}
            </h3>
            <ul className="mt-2 space-y-1 text-sm">
              {phase.warnings.map((w) => (
                <li key={w}>{t.warnings[w]}</li>
              ))}
            </ul>
          </div>
        )}
        {phase.text !== undefined && phase.text.trim() !== "" && (
          <div className="mt-6">
            <label htmlFor={previewId} className="text-sm font-semibold">
              {t.textPreview}
            </label>
            <textarea
              id={previewId}
              readOnly
              className="input mt-1 h-72 font-mono text-sm leading-relaxed"
              value={phase.text.slice(0, TEXT_PREVIEW_CHARS)}
              data-testid="text-preview"
            />
            {phase.text.length > TEXT_PREVIEW_CHARS && (
              <p className="text-muted mt-1 text-xs">
                {format(t.previewTruncated, {
                  count: TEXT_PREVIEW_CHARS.toLocaleString(locale),
                })}
              </p>
            )}
          </div>
        )}
      </div>
    );
  }

  // ── Input / editing view ─────────────────────────────────────────────────
  const selectable = mode === "extract" || mode === "delete" || converts;
  return (
    <div className="space-y-5">
      <p className="sr-only" aria-live="polite" role="status">
        {announcement}
      </p>

      {!doc && (
        <FileDropzone
          accept={[...input.extensions, ...input.mimeTypes].join(",")}
          multiple={false}
          title={t.dropTitle}
          buttonLabel={t.addFile}
          hint={format(common.dropzone.accepted, { formats: "PDF" })}
          disabled={loadState.kind === "checking"}
          onFiles={onFiles}
        />
      )}

      {phase.kind === "idle" && phase.notice && (
        <p
          role="status"
          className="bg-surface-2 flex items-center gap-2 rounded-xl px-4 py-3 text-sm"
        >
          <CircleAlert size={18} aria-hidden="true" className="shrink-0" />{" "}
          {phase.notice}
        </p>
      )}

      {loadState.kind === "checking" && (
        <p role="status" className="text-muted flex items-center gap-2 text-sm">
          <LoaderCircle size={16} aria-hidden="true" className="animate-spin" />{" "}
          <span className="break-all">{loadState.name}</span> · {t.checking}
        </p>
      )}

      {loadState.kind === "error" && (
        <div
          role="alert"
          className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm"
        >
          <CircleAlert
            size={18}
            aria-hidden="true"
            className="mt-0.5 shrink-0"
          />
          <span>
            <strong className="break-all">{loadState.name}: </strong>
            {errorText(loadState.code)}
          </span>
        </div>
      )}

      {doc && (
        <>
          <div className="card flex flex-wrap items-center gap-3 px-4 py-3">
            <FileText
              size={22}
              aria-hidden="true"
              className="text-accent-text shrink-0"
            />
            <div className="min-w-0 flex-1">
              <p
                className="truncate font-medium"
                title={doc.file.name}
                data-testid="file-name"
              >
                {doc.file.name}
              </p>
              <p className="text-muted text-xs" data-testid="file-summary">
                {format(t.fileSummary, {
                  pages: plural(locale, doc.pageCount, common.counts.pages),
                  size: formatBytes(doc.file.size, locale),
                })}
              </p>
            </div>
            <button
              type="button"
              className="btn btn-ghost min-h-9 px-2.5 text-sm"
              onClick={clearDocument}
              disabled={working}
            >
              {t.changeFile}
            </button>
          </div>

          {mode === "split" && (
            <fieldset className="card space-y-3 p-4 sm:p-5" disabled={working}>
              <legend className="sr-only">{t.splitMode}</legend>
              <p className="text-sm font-semibold" aria-hidden="true">
                {t.splitMode}
              </p>
              {(["each", "every", "ranges"] as const).map((m) => (
                <label key={m} className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="split-mode"
                    value={m}
                    checked={splitMode === m}
                    onChange={() => setSplitMode(m)}
                    className="accent-[var(--color-accent)] size-4"
                  />
                  {m === "each"
                    ? t.splitEach
                    : m === "every"
                      ? t.splitEvery
                      : t.splitRanges}
                </label>
              ))}
              {splitMode === "every" && (
                <div className="max-w-40">
                  <label htmlFor={everyId} className="text-sm font-medium">
                    {t.everyLabel}
                  </label>
                  <input
                    id={everyId}
                    className="input mt-1"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={pageCount}
                    value={everyN}
                    onChange={(e) => setEveryN(e.target.value)}
                  />
                </div>
              )}
              {splitMode === "ranges" && (
                <div className="max-w-md">
                  <label htmlFor={rangeId} className="text-sm font-medium">
                    {t.rangesLabel}
                  </label>
                  <input
                    id={rangeId}
                    className="input mt-1"
                    value={splitRanges}
                    placeholder="1-3, 4-8, 9"
                    aria-describedby={rangeHintId}
                    aria-invalid={
                      !!splitPlan &&
                      "error" in splitPlan &&
                      splitRanges.trim() !== ""
                    }
                    onChange={(e) => setSplitRanges(e.target.value)}
                  />
                  <p
                    id={rangeHintId}
                    className={`mt-1 text-xs ${splitPlan && "error" in splitPlan && splitRanges.trim() ? "text-danger font-medium" : "text-muted"}`}
                  >
                    {splitPlan && "error" in splitPlan && splitRanges.trim()
                      ? rangeErrorText(splitPlan.error)
                      : t.rangesHint}
                  </p>
                </div>
              )}
              {splitPlan && "parts" in splitPlan && (
                <p className="text-sm font-medium" data-testid="parts-preview">
                  {format(t.partsPreview, {
                    files: plural(
                      locale,
                      splitPlan.parts.length,
                      common.counts.files,
                    ),
                  })}
                  {splitPlan.parts.length > 1 && (
                    <span className="text-muted font-normal">
                      {" "}
                      · {t.zipNote}
                    </span>
                  )}
                </p>
              )}
            </fieldset>
          )}

          {imageMode && (
            <fieldset className="card space-y-3 p-4 sm:p-5" disabled={working}>
              <legend className="sr-only">{t.resolution}</legend>
              <p className="text-sm font-semibold" aria-hidden="true">
                {t.resolution}
              </p>
              {EXPORT_DPI.map((d) => (
                <label key={d} className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="dpi"
                    value={d}
                    checked={dpi === d}
                    onChange={() => setDpi(d)}
                    className="accent-[var(--color-accent)] size-4"
                  />
                  {t.dpi[String(d) as "72" | "150" | "300"]}
                </label>
              ))}
            </fieldset>
          )}

          {mode === "to-text" && (
            <div className="card p-4 sm:p-5">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={pageMarkers}
                  disabled={working}
                  onChange={(e) => setPageMarkers(e.target.checked)}
                  className="accent-[var(--color-accent)] size-4"
                />
                {t.pageMarkers}
              </label>
            </div>
          )}

          <div className="card">
            <div className="border-border flex flex-wrap items-center gap-2 border-b px-4 py-3">
              <p className="text-muted text-sm">{ui.gridHint}</p>
              <div className="ml-auto flex flex-wrap gap-1">
                {selectable && (
                  <>
                    <button
                      type="button"
                      className="btn btn-ghost min-h-9 px-2.5 text-sm"
                      onClick={() => setSelection(() => true)}
                      disabled={working}
                    >
                      {t.selectAll}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost min-h-9 px-2.5 text-sm"
                      onClick={() => setSelection((p) => !p.selected)}
                      disabled={working}
                    >
                      {t.invert}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost min-h-9 px-2.5 text-sm"
                      onClick={() => setSelection(() => false)}
                      disabled={working || !selected.length}
                    >
                      {t.selectNone}
                    </button>
                  </>
                )}
                {mode === "rotate" && (
                  <>
                    <button
                      type="button"
                      className="btn btn-ghost min-h-9 px-2.5 text-sm"
                      onClick={() => rotate("all", -90)}
                      disabled={working}
                    >
                      <RotateCcw size={16} aria-hidden="true" />{" "}
                      {t.rotateAllLeft}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost min-h-9 px-2.5 text-sm"
                      onClick={() => rotate("all", 90)}
                      disabled={working}
                    >
                      <RotateCw size={16} aria-hidden="true" />{" "}
                      {t.rotateAllRight}
                    </button>
                  </>
                )}
                {mode === "reorder" && (
                  <button
                    type="button"
                    className="btn btn-ghost min-h-9 px-2.5 text-sm"
                    onClick={() => setPages((l) => [...l].reverse())}
                    disabled={working}
                  >
                    {t.reverse}
                  </button>
                )}
                {(mode === "reorder" || mode === "rotate") && (
                  <button
                    type="button"
                    className="btn btn-ghost min-h-9 px-2.5 text-sm"
                    onClick={() => setPages(initialPages(pageCount))}
                    disabled={working || !changed}
                  >
                    {t.reset}
                  </button>
                )}
              </div>
            </div>

            {selectable && (
              <div className="border-border flex flex-wrap items-end gap-x-4 gap-y-2 border-b px-4 py-3">
                <div className="max-w-sm min-w-48 flex-1">
                  <label htmlFor={rangeId} className="text-sm font-semibold">
                    {t.pagesInput}
                  </label>
                  <input
                    id={rangeId}
                    className="input mt-1"
                    value={rangeText}
                    placeholder="1-3, 5, 8-"
                    disabled={working}
                    aria-describedby={rangeHintId}
                    aria-invalid={!!rangeParse && !rangeParse.ok}
                    onChange={(e) => onRangeInput(e.target.value)}
                  />
                  <p
                    id={rangeHintId}
                    className={`mt-1 text-xs ${rangeParse && !rangeParse.ok ? "text-danger font-medium" : "text-muted"}`}
                  >
                    {rangeParse && !rangeParse.ok
                      ? rangeErrorText(rangeParse)
                      : t.pagesHint}
                  </p>
                </div>
                <p
                  className="pb-6 text-sm font-medium"
                  data-testid="selection-count"
                  aria-live="polite"
                >
                  {format(t.selectedCount, {
                    selected: selected.length,
                    total: pageCount,
                  })}
                </p>
              </div>
            )}

            {thumbsFailed && (
              <p className="text-muted px-4 pt-3 text-xs">
                {t.previewUnavailable}
              </p>
            )}

            <div className="@container">
              <ol
                className="grid grid-cols-2 gap-3 p-3 @sm:grid-cols-3 @xl:grid-cols-4 @3xl:grid-cols-5 @sm:gap-4 @sm:p-4"
                data-testid="page-grid"
              >
                {pages.map((page, index) => {
                  const label = format(t.pageLabel, { page: page.source + 1 });
                  const part = partOfPage.get(page.source);
                  const excluded =
                    mode === "split" &&
                    part === undefined &&
                    !!splitPlan &&
                    "parts" in splitPlan;
                  const marked = selectable && page.selected;
                  const thumbNode = (
                    <PageThumb
                      source={page.source}
                      thumb={thumbs[page.source]}
                      rotation={page.rotation}
                      dimmed={(mode === "delete" && page.selected) || excluded}
                      onVisible={requestThumb}
                      ready={thumbsReady}
                      overlay={
                        marked ? (
                          <span
                            className={`absolute top-1.5 right-1.5 flex size-7 items-center justify-center rounded-full text-white shadow ${mode === "delete" ? "bg-danger" : "bg-accent"}`}
                          >
                            {mode === "delete" ? (
                              <Trash2 size={16} aria-hidden="true" />
                            ) : (
                              <Check size={16} aria-hidden="true" />
                            )}
                          </span>
                        ) : null
                      }
                    />
                  );
                  const ring = marked
                    ? mode === "delete"
                      ? "ring-danger ring-2"
                      : "ring-accent ring-2"
                    : "";
                  return (
                    <li
                      key={page.source}
                      data-testid="page"
                      data-page={page.source + 1}
                      draggable={mode === "reorder" && !working}
                      onDragStart={
                        mode === "reorder"
                          ? (e) => {
                              setDragSource(page.source);
                              e.dataTransfer.effectAllowed = "move";
                            }
                          : undefined
                      }
                      onDragOver={
                        mode === "reorder"
                          ? (e) => dragSource !== null && e.preventDefault()
                          : undefined
                      }
                      onDrop={
                        mode === "reorder"
                          ? (e) => onPageDrop(e, page.source)
                          : undefined
                      }
                      onDragEnd={
                        mode === "reorder"
                          ? () => setDragSource(null)
                          : undefined
                      }
                      className={`${dragSource === page.source ? "opacity-50" : ""} ${mode === "reorder" ? "cursor-grab" : ""}`}
                    >
                      {selectable ? (
                        <button
                          type="button"
                          aria-pressed={page.selected}
                          disabled={working}
                          onClick={() =>
                            setSelection((p) =>
                              p.source === page.source
                                ? !p.selected
                                : p.selected,
                            )
                          }
                          className={`bg-surface-2 hover:border-accent block w-full rounded-xl border border-transparent p-2 text-left transition ${ring}`}
                        >
                          {thumbNode}
                          <span className="mt-1.5 block text-center text-sm font-medium">
                            {label}
                          </span>
                        </button>
                      ) : (
                        <div className="bg-surface-2 rounded-xl p-2">
                          <div className="relative">
                            {thumbNode}
                            {mode === "split" && (
                              <span
                                className={`absolute top-1.5 left-1.5 rounded-md px-1.5 py-0.5 text-xs font-semibold shadow ${part ? "bg-accent text-white" : "bg-surface text-muted"}`}
                              >
                                {part
                                  ? format(t.partBadge, { n: part })
                                  : excluded
                                    ? t.notIncluded
                                    : ""}
                              </span>
                            )}
                          </div>
                          <p className="mt-1.5 text-center text-sm font-medium">
                            {label}
                            {mode === "reorder" && page.source !== index && (
                              <span className="sr-only">, {index + 1}</span>
                            )}
                          </p>
                          {mode === "rotate" && (
                            <div className="mt-1 flex items-center justify-center gap-1">
                              <button
                                type="button"
                                className="btn btn-ghost btn-icon min-h-10 min-w-10"
                                disabled={working}
                                onClick={() => rotate(page.source, -90)}
                                aria-label={format(t.rotateLeft, {
                                  page: page.source + 1,
                                })}
                              >
                                <RotateCcw size={18} aria-hidden="true" />
                              </button>
                              <span
                                className="text-muted w-10 text-center text-xs tabular-nums"
                                aria-hidden="true"
                              >
                                {page.rotation ? `${page.rotation}°` : ""}
                              </span>
                              <button
                                type="button"
                                className="btn btn-ghost btn-icon min-h-10 min-w-10"
                                disabled={working}
                                onClick={() => rotate(page.source, 90)}
                                aria-label={format(t.rotateRight, {
                                  page: page.source + 1,
                                })}
                              >
                                <RotateCw size={18} aria-hidden="true" />
                              </button>
                            </div>
                          )}
                          {mode === "reorder" && (
                            <div className="mt-1 flex items-center justify-center gap-1">
                              {(["earlier", "later"] as const).map((dir) => (
                                <button
                                  key={dir}
                                  type="button"
                                  ref={(el) => {
                                    const key = `${page.source}:${dir}`;
                                    if (el) moveButtons.current.set(key, el);
                                    else moveButtons.current.delete(key);
                                  }}
                                  className="btn btn-ghost btn-icon min-h-10 min-w-10"
                                  disabled={
                                    working ||
                                    (dir === "earlier"
                                      ? index === 0
                                      : index === pages.length - 1)
                                  }
                                  onClick={() =>
                                    move(
                                      page.source,
                                      dir === "earlier" ? -1 : 1,
                                    )
                                  }
                                  aria-label={format(
                                    dir === "earlier"
                                      ? t.moveEarlier
                                      : t.moveLater,
                                    { page: page.source + 1 },
                                  )}
                                >
                                  {dir === "earlier" ? (
                                    <ArrowLeft size={18} aria-hidden="true" />
                                  ) : (
                                    <ArrowRight size={18} aria-hidden="true" />
                                  )}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            </div>
          </div>

          {phase.kind === "error" && (
            <div
              role="alert"
              className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm"
            >
              <CircleAlert
                size={18}
                aria-hidden="true"
                className="mt-0.5 shrink-0"
              />
              <span>{errorText(phase.code)}</span>
            </div>
          )}

          <div className="card space-y-4 p-4 sm:p-5">
            <div className="max-w-sm">
              <label htmlFor={nameId} className="text-sm font-semibold">
                {t.outputName}
              </label>
              <div className="mt-1 flex items-center gap-2">
                <input
                  id={nameId}
                  className="input"
                  value={outputName}
                  maxLength={120}
                  disabled={working}
                  onChange={(e) => setOutputName(e.target.value)}
                />
                <span className="text-muted text-sm">
                  {mode === "to-text"
                    ? ".txt"
                    : imageMode
                      ? selected.length > 1
                        ? ".zip"
                        : imageExt
                      : mode === "split" &&
                          splitPlan &&
                          "parts" in splitPlan &&
                          splitPlan.parts.length > 1
                        ? ".zip"
                        : ".pdf"}
                </span>
              </div>
            </div>

            {working ? (
              <div className="space-y-3">
                <div
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={phase.total}
                  aria-valuenow={phase.done}
                  aria-valuetext={t.working}
                  className="bg-surface-2 h-2.5 overflow-hidden rounded-full"
                >
                  <div
                    className="bg-accent h-full rounded-full transition-[width]"
                    style={{
                      width: `${(phase.done / Math.max(1, phase.total)) * 100}%`,
                    }}
                  />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <p
                    className="text-muted flex items-center gap-2 text-sm"
                    aria-live="polite"
                  >
                    <LoaderCircle
                      size={16}
                      aria-hidden="true"
                      className="animate-spin"
                    />
                    {converts && phase.total > 1
                      ? phase.done < phase.total - 1
                        ? format(t.convertProgress, {
                            done: phase.done + 1,
                            total: phase.total - 1,
                          })
                        : t.writing
                      : mode === "split" && phase.total > 1
                        ? phase.done < phase.total - 1
                          ? format(t.progress, {
                              done: phase.done + 1,
                              total: phase.total - 1,
                            })
                          : t.writing
                        : t.working}
                  </p>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => abortRef.current?.abort()}
                  >
                    {common.actions.cancel}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  className="btn btn-primary px-6"
                  onClick={run}
                  disabled={!canRun}
                >
                  {ui.action}
                  {selectable &&
                    selected.length > 0 &&
                    ` (${selected.length})`}
                </button>
                {blockedReason && (
                  <p className="text-muted text-sm">{blockedReason}</p>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** One page preview; asks for its thumbnail when it scrolls into view. */
function PageThumb({
  source,
  thumb,
  rotation,
  dimmed,
  ready,
  overlay,
  onVisible,
}: {
  source: number;
  thumb?: Thumbnail;
  rotation: Rotation;
  dimmed: boolean;
  ready: boolean;
  overlay: React.ReactNode;
  onVisible: (source: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(
    () => typeof IntersectionObserver === "undefined",
  );

  useEffect(() => {
    const el = ref.current;
    if (!el || thumb || visible) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "300px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [thumb, visible]);

  // Ask again once the thumbnailer is ready (it opens after the page list shows).
  useEffect(() => {
    if (visible && ready && !thumb) onVisible(source);
  }, [visible, ready, thumb, source, onVisible]);

  return (
    <div
      ref={ref}
      className="bg-surface relative flex aspect-square items-center justify-center overflow-hidden rounded-lg"
    >
      {thumb ? (
        // eslint-disable-next-line @next/next/no-img-element -- local blob: preview, not an optimizable asset
        <img
          src={thumb.url}
          alt=""
          width={thumb.width}
          height={thumb.height}
          draggable={false}
          className={`max-h-[88%] max-w-[88%] object-contain shadow-sm transition-transform duration-200 ${dimmed ? "opacity-35" : ""}`}
          style={{ transform: rotation ? `rotate(${rotation}deg)` : undefined }}
        />
      ) : (
        <span
          className="text-muted text-2xl font-semibold tabular-nums"
          aria-hidden="true"
          style={{ transform: rotation ? `rotate(${rotation}deg)` : undefined }}
        >
          {source + 1}
        </span>
      )}
      {overlay}
    </div>
  );
}
