"use client";

/**
 * PDF to Word, PDF to HTML and PDF to EPUB: pages are read with PDF.js, the layout is rebuilt
 * as headings, paragraphs, lists, tables and pictures, and written with our own DOCX writer,
 * HTML renderer or EPUB packager. Everything happens on the device.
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
import { PdfJsDocument } from "@/tools/pdf/shared/pdfjs-document";
import type { ToolUiProps } from "@/tools/types";
import { analyzeLayout, type LayoutPage, type LayoutStats } from "./layout";
import { layoutToDocx, layoutToEpub, layoutToHtml } from "./pdf-to-doc";

type Format = "docx" | "html" | "epub";
const OUT: Record<Format, { ext: string; mime: string }> = {
  docx: { ext: ".docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  html: { ext: ".html", mime: "text/html" },
  epub: { ext: ".epub", mime: "application/epub+zip" },
};
type Ui = Messages["tools"]["pdf-to-word"]["ui"];
type Done = { url: string; name: string; size: number; stats: LayoutStats; rotated: number };
type Busy = { stage: "reading" | "writing"; done: number; total: number };

/** A canvas as PNG, or as JPEG when it is large and opaque; scaled down to about 220 DPI at its size on the page. */
async function encodeCanvas(canvas: HTMLCanvasElement, widthPt: number): Promise<{ bytes: Uint8Array; ext: "png" | "jpg" } | null> {
  let src = canvas;
  const scale = Math.min(1, ((widthPt / 72) * 220) / canvas.width);
  if (scale < 0.9) {
    src = document.createElement("canvas");
    src.width = Math.max(1, Math.round(canvas.width * scale));
    src.height = Math.max(1, Math.round(canvas.height * scale));
    src.getContext("2d")?.drawImage(canvas, 0, 0, src.width, src.height);
  }
  let opaque = true;
  const big = src.width * src.height > 250_000;
  if (big) {
    const data = src.getContext("2d")?.getImageData(0, 0, src.width, src.height).data;
    for (let i = 3; data && i < data.length; i += 4 * 13) {
      if (data[i]! < 250) {
        opaque = false;
        break;
      }
    }
  }
  const type = big && opaque ? "image/jpeg" : "image/png";
  const blob = await new Promise<Blob | null>((resolve) => src.toBlob(resolve, type, 0.88));
  if (src !== canvas) {
    src.width = 0;
    src.height = 0;
  }
  if (!blob) return null;
  return { bytes: new Uint8Array(await blob.arrayBuffer()), ext: type === "image/jpeg" ? "jpg" : "png" };
}

function PdfToDocTool({ slug, input, messages, format: kind }: ToolUiProps<FileInputSpec> & { format: Format }) {
  const ui = (messages as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<ToolErrorCode | "no_text" | undefined>();
  const [images, setImages] = useState(true);
  const [dropRepeated, setDropRepeated] = useState(true);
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
      const pages: LayoutPage[] = [];
      // Pictures are decoded while each page is open and kept encoded until the layout says which stay.
      const encoded = new Map<string, { bytes: Uint8Array; ext: "png" | "jpg" }>();
      let rotated = 0;
      for (let i = 0; i < total; i++) {
        setBusy({ stage: "reading", done: i, total });
        const p = await doc.layoutPage(i, images);
        if (!p || cancelled.current) return;
        pages.push(p.layout);
        rotated += p.rotatedRuns;
        for (const [key, canvas] of p.canvases) {
          const box = p.layout.images.find((im) => im.key === key);
          const enc = box ? await encodeCanvas(canvas, box.w) : null;
          canvas.width = 0;
          canvas.height = 0;
          if (enc) encoded.set(`${i}|${key}`, enc);
        }
      }
      const result = analyzeLayout(pages, { images, dropRepeated });
      if (!result.blocks.length) {
        setError("no_text");
        return;
      }
      // The pictures the layout keeps, named by their format.
      const media = new Map<string, Uint8Array>();
      const rename = new Map<string, string>();
      for (const pic of result.pictures) {
        const enc = encoded.get(`${pic.page}|${pic.key}`);
        if (!enc) continue;
        const path = pic.path.replace(/\.png$/, `.${enc.ext}`);
        rename.set(pic.path, path);
        media.set(path, enc.bytes);
      }
      encoded.clear();
      // Pictures that couldn't be decoded are left out; JPEG ones get their own name.
      for (const b of result.blocks) {
        if (b.type !== "p") continue;
        b.runs = b.runs.filter((r) => !r.image || rename.has(r.image.path));
        for (const r of b.runs) if (r.image) r.image = { ...r.image, path: rename.get(r.image.path)! };
      }
      result.blocks = result.blocks.filter((b) => b.type !== "p" || b.runs.length);
      result.stats.pictures = media.size;
      setBusy({ stage: "writing", done: 0, total: 1 });
      const info = await doc.info();
      const base = file.name.replace(/\.pdf$/i, "");
      const firstHeading = result.blocks.find((b) => b.type === "p" && b.heading);
      const title = info?.title || (firstHeading?.type === "p" ? firstHeading.runs.map((r) => r.text).join("").trim() : "") || base;
      const meta = { title, author: info?.author };
      const bytes = kind === "docx" ? layoutToDocx(result, media, meta) : kind === "html" ? new TextEncoder().encode(layoutToHtml(result, media, meta)) : layoutToEpub(result, media, { ...meta, labels: { contents: ui.contents, cover: ui.cover } });
      const name = sanitizeFileName(base, OUT[kind].ext, "document");
      setDone({ url: URL.createObjectURL(new Blob([bytes as BlobPart], { type: OUT[kind].mime })), name, size: bytes.byteLength, stats: result.stats, rotated });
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
            <p className="text-muted break-all text-sm" data-testid="pdfdoc-summary">
              {done.name} · {formatBytes(done.size, locale)}
            </p>
          </div>
        </div>
        <p className="text-sm" data-testid="pdfdoc-stats">
          {format(ui.resultLine, { pages: s.pages, headings: s.headings, paragraphs: s.paragraphs, lists: s.listItems, tables: s.tables, pictures: s.pictures })}
        </p>
        <ul className="text-muted space-y-1 text-sm" data-testid="pdfdoc-notes">
          {s.removedLines > 0 && <li>{format(ui.removedNote, { count: s.removedLines })}</li>}
          {s.textlessPages > 0 && <li>{format(ui.textlessNote, { count: s.textlessPages })}</li>}
          {done.rotated > 0 && <li>{format(ui.rotatedNote, { count: done.rotated })}</li>}
          <li className="flex items-start gap-2">
            <Info size={16} aria-hidden="true" className="mt-0.5 shrink-0" /> {ui.resultNote}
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

  const errorText = (code: ToolErrorCode | "no_text") => (code === "no_text" ? common.pageTool.warnings.no_text : format(common.errors[code], { size: formatBytes(input.maxFileBytes, locale), max: 1, min: 1, formats: "PDF", pixels: 0 }));
  return (
    <div className="space-y-5">
      <FileDropzone title={common.pdfMeta.dropTitle} buttonLabel={common.pdfMeta.addFile} hint={common.pdfMeta.hint} accept=".pdf,application/pdf" multiple={false} compact={!!file} disabled={!!busy} onFiles={(f) => pick(f[0])} />
      {file && (
        <p className="flex items-center gap-2 text-sm" data-testid="pdfdoc-file">
          <FileIcon size={16} aria-hidden="true" className="text-muted shrink-0" />
          <span className="min-w-0 truncate font-medium">{file.name}</span>
          <span className="text-muted shrink-0">{formatBytes(file.size, locale)}</span>
        </p>
      )}
      {error && (
        <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid="pdfdoc-error">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{errorText(error)}</span>
        </div>
      )}
      {file && !error && (
        <div className="card space-y-4 p-4 sm:p-5">
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">{ui.options}</legend>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="accent-[var(--color-accent)] mt-0.5 size-4 shrink-0" checked={images} onChange={(e) => setImages(e.target.checked)} data-testid="pdfdoc-images" />
              {ui.images}
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="accent-[var(--color-accent)] mt-0.5 size-4 shrink-0" checked={dropRepeated} onChange={(e) => setDropRepeated(e.target.checked)} data-testid="pdfdoc-repeated" />
              {ui.dropRepeated}
            </label>
          </fieldset>
          <p className="text-muted flex items-start gap-2 text-xs">
            <Info size={14} aria-hidden="true" className="mt-0.5 shrink-0" /> {ui.note}
          </p>
          <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={!!busy} data-testid="pdfdoc-run">
            {busy && <LoaderCircle size={18} aria-hidden="true" className="animate-spin" />}
            {busy ? format(ui.stages[busy.stage], { done: busy.done + 1, total: busy.total }) : ui.run}
          </button>
        </div>
      )}
    </div>
  );
}

export const PdfToWordTool = (p: ToolUiProps<FileInputSpec>) => <PdfToDocTool {...p} format="docx" />;
export const PdfToHtmlTool = (p: ToolUiProps<FileInputSpec>) => <PdfToDocTool {...p} format="html" />;
export const PdfToEpubTool = (p: ToolUiProps<FileInputSpec>) => <PdfToDocTool {...p} format="epub" />;
