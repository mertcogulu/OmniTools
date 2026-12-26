"use client";

/**
 * PDF to PowerPoint: each page becomes a slide. Text is rebuilt as editable text boxes over a
 * picture of the page drawn without that text, over white with the page's pictures, or the page
 * is kept as a picture only. Written with our own PPTX writer; everything happens on the device.
 */
import { CircleAlert, CircleCheck, Download, FileIcon, Info, LoaderCircle, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError, type ToolErrorCode } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import { writePptx } from "@/tools/office/pptx-writer";
import { PdfJsDocument } from "@/tools/pdf/shared/pdfjs-document";
import type { ToolUiProps } from "@/tools/types";
import { encodeCanvas } from "./encode-canvas";
import { pagesToSlides, type PageInput, type SlideMode, type SlideStats } from "./pdf-to-pptx";

const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
/** Resolution of page pictures: sharp on a projector, small enough for long decks. */
const DPI = 150;
const MODES: SlideMode[] = ["look", "white", "pictures"];
type Ui = Messages["tools"]["pdf-to-powerpoint"]["ui"];
type Done = { url: string; name: string; size: number; stats: SlideStats; rotated: number; mode: SlideMode };
type Busy = { stage: "reading" | "writing"; done: number; total: number };

export function PdfToPptxTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<ToolErrorCode | undefined>();
  const [mode, setMode] = useState<SlideMode>("look");
  const [busy, setBusy] = useState<Busy | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const cancelled = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const pick = useCallback(
    (f: File | undefined) => {
      if (!f) return;
      setFile(f);
      setDone(null);
      setError(f.size === 0 ? "empty_file" : f.size > input.maxFileBytes ? "file_too_large" : undefined);
    },
    [input.maxFileBytes],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => pick(handed));
  }, [slug, pick]);
  useEffect(
    () => () => {
      cancelled.current = true;
    },
    [],
  );

  async function run() {
    if (!file) return;
    cancelled.current = false;
    let doc: PdfJsDocument | null = null;
    try {
      const buf = await file.arrayBuffer();
      const head = new TextDecoder("latin1").decode(new Uint8Array(buf.slice(0, 1024)));
      if (!head.includes("%PDF-")) throw new ToolError("not_pdf");
      try {
        doc = await PdfJsDocument.open(buf);
      } catch (err) {
        throw new ToolError((err as { name?: string })?.name === "PasswordException" ? "encrypted" : "corrupt");
      }
      const total = doc.pageCount;
      const media = new Map<string, Uint8Array>();
      const pages: PageInput[] = [];
      let rotated = 0;
      for (let i = 0; i < total; i++) {
        setBusy({ stage: "reading", done: i, total });
        const page: PageInput = { layout: { width: 0, height: 0, runs: [], images: [] } };
        let hasText = false;
        if (mode !== "pictures") {
          const p = await doc.layoutPage(i, mode === "white");
          if (!p || cancelled.current) return;
          page.layout = p.layout;
          rotated += p.rotatedRuns;
          hasText = p.layout.runs.some((r) => r.str.trim());
          if (mode === "white") {
            page.pictures = new Map();
            for (const [key, canvas] of p.canvases) {
              const box = p.layout.images.find((im) => im.key === key);
              const enc = box ? await encodeCanvas(canvas, box.w) : null;
              canvas.width = 0;
              canvas.height = 0;
              if (!enc) continue;
              media.set(`p${i}-${key}`, enc.bytes);
              page.pictures.set(key, `p${i}-${key}`);
            }
          }
        }
        // The page picture: without its text for "look", whole for "pictures" and for text-less
        // pages on white; on white with text only the colours the text was drawn in are needed.
        const picture = mode !== "white" || !hasText;
        const r = await doc.renderSlide(i, DPI, { text: mode !== "look", encode: picture });
        if (!r || cancelled.current) return;
        if (mode === "pictures") page.layout = { width: r.widthPt, height: r.heightPt, runs: [], images: [] };
        if (mode !== "pictures") page.glyphs = r.glyphs;
        if (r.blob) {
          media.set(`page${i}`, new Uint8Array(await r.blob.arrayBuffer()));
          page.background = `page${i}`;
        }
        pages.push(page);
      }
      setBusy({ stage: "writing", done: 0, total: 1 });
      const result = pagesToSlides(pages, { mode, font: "Arial" });
      const info = await doc.info();
      const base = file.name.replace(/\.pdf$/i, "");
      const bytes = writePptx(result.slides, media, { width: result.width, height: result.height, font: "Arial", title: info?.title || base, lang: { tr: "tr-TR", ru: "ru-RU" }[locale as string] ?? "en-US" });
      const name = sanitizeFileName(base, ".pptx", "presentation");
      setDone({ url: URL.createObjectURL(new Blob([bytes as BlobPart], { type: PPTX_MIME })), name, size: bytes.byteLength, stats: result.stats, rotated, mode });
      recordRecent(slug);
    } catch (err) {
      setError(ToolError.from(err).code);
    } finally {
      setBusy(null);
      void doc?.destroy();
    }
  }

  useEffect(() => {
    if (!done) return;
    heading.current?.focus();
    return () => URL.revokeObjectURL(done.url);
  }, [done]);

  if (done) {
    const s = done.stats;
    return (
      <div className="card space-y-5 p-6 sm:p-8">
        <div className="flex items-start gap-3">
          <CircleCheck size={28} aria-hidden="true" className="text-success shrink-0" />
          <div className="min-w-0">
            <h2 ref={heading} tabIndex={-1} className="text-xl font-bold outline-none">
              {ui.resultTitle}
            </h2>
            <p className="text-muted break-all text-sm" data-testid="pdfppt-summary">
              {done.name} · {formatBytes(done.size, locale)}
            </p>
          </div>
        </div>
        <p className="text-sm" data-testid="pdfppt-stats">
          {format(ui.resultLine, { slides: s.slides, boxes: s.textBoxes, pictures: s.pictures })}
        </p>
        <ul className="text-muted space-y-1 text-sm" data-testid="pdfppt-notes">
          {s.fitted > 0 && <li>{format(ui.fittedNote, { count: s.fitted })}</li>}
          {s.textless > 0 && <li>{format(ui.textlessNote, { count: s.textless })}</li>}
          {done.rotated > 0 && done.mode !== "pictures" && <li>{format(done.mode === "look" ? ui.rotatedLook : ui.rotatedWhite, { count: done.rotated })}</li>}
          <li className="flex items-start gap-2">
            <Info size={16} aria-hidden="true" className="mt-0.5 shrink-0" /> {done.mode === "pictures" ? ui.resultNotePictures : ui.resultNote}
          </li>
        </ul>
        <div className="flex flex-wrap gap-3">
          <a href={done.url} download={done.name} className="btn btn-primary" data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {common.actions.download}
          </a>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setDone(null);
              setFile(null);
            }}
          >
            <RotateCcw size={18} aria-hidden="true" /> {common.actions.startOver}
          </button>
        </div>
      </div>
    );
  }

  const labels: Record<SlideMode, [string, string]> = { look: [ui.modeLook, ui.modeLookHint], white: [ui.modeWhite, ui.modeWhiteHint], pictures: [ui.modePictures, ui.modePicturesHint] };
  return (
    <div className="space-y-5">
      <FileDropzone title={common.pdfMeta.dropTitle} buttonLabel={common.pdfMeta.addFile} hint={common.pdfMeta.hint} accept=".pdf,application/pdf" multiple={false} compact={!!file} disabled={!!busy} onFiles={(f) => pick(f[0])} />
      {file && (
        <p className="flex items-center gap-2 text-sm" data-testid="pdfppt-file">
          <FileIcon size={16} aria-hidden="true" className="text-muted shrink-0" />
          <span className="min-w-0 truncate font-medium">{file.name}</span>
          <span className="text-muted shrink-0">{formatBytes(file.size, locale)}</span>
        </p>
      )}
      {error && (
        <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid="pdfppt-error">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{format(common.errors[error], { size: formatBytes(input.maxFileBytes, locale), max: 1, min: 1, formats: "PDF", pixels: 0 })}</span>
        </div>
      )}
      {file && !error && (
        <div className="card space-y-4 p-4 sm:p-5">
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">{ui.slides}</legend>
            {MODES.map((m) => (
              <label key={m} className="flex items-start gap-2 text-sm">
                <input type="radio" name="pdfppt-mode" className="accent-[var(--color-accent)] mt-0.5 size-4 shrink-0" checked={mode === m} onChange={() => setMode(m)} disabled={!!busy} data-testid={`pdfppt-mode-${m}`} />
                <span>
                  <span className="font-medium">{labels[m][0]}</span>
                  <span className="text-muted block text-xs">{labels[m][1]}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <p className="text-muted flex items-start gap-2 text-xs">
            <Info size={14} aria-hidden="true" className="mt-0.5 shrink-0" /> {ui.note}
          </p>
          <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={!!busy} data-testid="pdfppt-run">
            {busy && <LoaderCircle size={18} aria-hidden="true" className="animate-spin" />}
            {busy ? format(ui.stages[busy.stage], { done: busy.done + 1, total: busy.total }) : ui.run}
          </button>
        </div>
      )}
    </div>
  );
}
