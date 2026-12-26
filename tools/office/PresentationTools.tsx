"use client";

/** PPTX ⇄ ODP (own code): slides with their text, shapes, pictures, tables, backgrounds and notes. */
import { CircleAlert, Download, EyeOff, NotebookPen } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import type { ToolUiProps } from "@/tools/types";
import { isCfb } from "./cfb";
import { ODP_MIME, readOdp, writeOdp } from "./odp";
import { readPpt } from "./ppt";
import { readPptx, type Presentation } from "./pptx";
import { writePptx, type PptxShape, type PptxSlide } from "./pptx-writer";

type Ui = Record<string, string>;
const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const LISTED_SLIDES = 60;

type Direction = { read: (b: Uint8Array) => Presentation; ext: ".odp" | ".pptx"; mime: string; fallbackFont: string };
const DIRECTIONS: Record<string, Direction> = {
  "pptx-to-odp": { read: readPptx, ext: ".odp", mime: ODP_MIME, fallbackFont: "Calibri" },
  "odp-to-pptx": { read: readOdp, ext: ".pptx", mime: PPTX_MIME, fallbackFont: "Liberation Sans" },
  "ppt-to-pptx": { read: readPpt, ext: ".pptx", mime: PPTX_MIME, fallbackFont: "Arial" },
};

const textOf = (s: PptxShape) => (s.type === "text" ? s.paragraphs.map((p) => p.runs.map((r) => r.text).join("")).join(" ").replace(/\s+/g, " ").trim() : "");

/** A slide's title: its title placeholder's text, or else its first text. */
function slideTitle(slide: PptxSlide): string {
  const title = slide.shapes.find((s) => s.type === "text" && s.title && textOf(s));
  const text = title ? textOf(title) : slide.shapes.map(textOf).find((t) => t) ?? "";
  return text.length > 90 ? `${text.slice(0, 89)}…` : text;
}

/** The font most of the deck's text is in: the default for text without one. */
function mainFont(slides: PptxSlide[], fallback: string): string {
  const count = new Map<string, number>();
  const add = (font: string | undefined, n: number) => font && count.set(font, (count.get(font) ?? 0) + n);
  for (const s of slides)
    for (const sh of s.shapes) {
      const paragraphs = sh.type === "text" ? sh.paragraphs : sh.type === "table" ? sh.rows.flatMap((r) => r.cells.flatMap((c) => c.paragraphs)) : [];
      for (const p of paragraphs) for (const r of p.runs) add(r.font, r.text.length);
    }
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? fallback;
}

export function PresentationConvertTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const dir = DIRECTIONS[slug] ?? DIRECTIONS["pptx-to-odp"]!;
  const [file, setFile] = useState<{ name: string; deck: Presentation } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState(true);
  const [hidden, setHidden] = useState(true);
  const nf = new Intl.NumberFormat(locale);

  const load = useCallback(
    async (f: File) => {
      setError(null);
      setFile(null);
      if (f.size > input.maxFileBytes) return setError(format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }));
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        const deck = dir.read(bytes);
        if (!deck.slides.length) return setError(format(ui.err_empty!, { name: f.name }));
        setFile({ name: f.name, deck });
        recordRecent(slug);
      } catch (e) {
        const code = e instanceof ToolError ? e.code : "";
        // PowerPoint 97–2003 (.ppt) decks are compound files too; password-protected ones are told apart above.
        const legacy = code === "wrong_format" && dir.ext === ".odp" && isCfb(new Uint8Array(await f.slice(0, 512).arrayBuffer()));
        const key = code === "encrypted" || code === "encrypted_entry" ? "err_encrypted" : legacy ? "err_legacy" : code === "wrong_format" ? "err_wrong_format" : code === "too_many_entries" ? "err_too_big" : "err_corrupt";
        setError(format(ui[key]!, { name: f.name }));
      }
    },
    [common.errors.file_too_large, input.maxFileBytes, locale, slug, dir, ui],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => void load(handed));
  }, [slug, load]);

  const totals = useMemo(() => {
    if (!file) return null;
    const { slides } = file.deck;
    const shapes = slides.flatMap((s) => s.shapes);
    return {
      slides: slides.length,
      pictures: shapes.filter((s) => s.type === "picture").length + slides.filter((s) => s.background).length,
      tables: shapes.filter((s) => s.type === "table").length,
      notes: slides.filter((s) => s.notes?.some((p) => p.runs.some((r) => r.text.trim()))).length,
      hidden: slides.filter((s) => s.hidden).length,
    };
  }, [file]);

  function download() {
    if (!file) return;
    const { deck } = file;
    const slides = deck.slides.filter((s) => hidden || !s.hidden).map((s) => (notes ? s : { ...s, notes: undefined }));
    const options = { width: deck.width, height: deck.height, font: mainFont(slides, dir.fallbackFont), ...(deck.title ? { title: deck.title } : {}) };
    const bytes = dir.ext === ".odp" ? writeOdp(slides, deck.media, options) : writePptx(slides, deck.media, options);
    const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: dir.mime }));
    const a = document.createElement("a");
    a.href = url;
    a.download = sanitizeFileName(file.name.replace(/\.[^.]+$/, "") + dir.ext, dir.ext, "presentation");
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const skipped = file?.deck.skipped;
  const kept = file ? file.deck.slides.filter((s) => hidden || !s.hidden).length : 0;

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} multiple={false} accept={[...input.extensions, ...input.mimeTypes].join(",")} hint={ui.hint} compact={!!file} onFiles={(fs) => fs[0] && void load(fs[0])} />
      {error && (
        <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="ppt-error">
          <CircleAlert size={18} aria-hidden="true" /> {error}
        </p>
      )}
      {file && totals && (
        <div className="card space-y-3 p-3 sm:p-4">
          <div>
            <p className="font-semibold [overflow-wrap:anywhere]">{file.name}</p>
            <p className="text-muted text-sm" data-testid="ppt-stats">
              {format(ui.stats!, { slides: nf.format(totals.slides), pictures: nf.format(totals.pictures), tables: nf.format(totals.tables), notes: nf.format(totals.notes) })}
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={notes} onChange={(e) => setNotes(e.target.checked)} data-testid="ppt-notes" />
              <span>{ui.keepNotes}</span>
            </label>
            {totals.hidden > 0 && (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={hidden} onChange={(e) => setHidden(e.target.checked)} data-testid="ppt-hidden" />
                <span>{format(ui.keepHidden!, { count: nf.format(totals.hidden) })}</span>
              </label>
            )}
          </div>
          <button type="button" className="btn btn-primary min-h-11 px-4" onClick={download} disabled={!kept} data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {ui.download}
          </button>
          <p className="text-muted text-xs">{ui.note}</p>
          {skipped && (skipped.charts || skipped.media || skipped.objects || skipped.pictures) ? (
            <ul className="text-muted list-disc space-y-1 ps-5 text-xs" data-testid="ppt-skipped">
              {skipped.charts ? <li>{format(ui.skippedCharts!, { count: nf.format(skipped.charts) })}</li> : null}
              {skipped.media ? <li>{format(ui.skippedMedia!, { count: nf.format(skipped.media) })}</li> : null}
              {skipped.objects ? <li>{format(ui.skippedObjects!, { count: nf.format(skipped.objects) })}</li> : null}
              {skipped.pictures ? <li>{format(ui.skippedPictures!, { count: nf.format(skipped.pictures) })}</li> : null}
            </ul>
          ) : null}
          <div>
            <h2 className="mb-1 text-sm font-semibold">{ui.slides}</h2>
            <ol className="max-h-[22rem] divide-y divide-[var(--color-border)] overflow-auto rounded-lg border border-[var(--color-border)] text-sm" tabIndex={0} aria-label={ui.slides} data-testid="ppt-slides">
              {file.deck.slides.slice(0, LISTED_SLIDES).map((s, i) => {
                const left = s.hidden && !hidden;
                return (
                  <li key={i} className={`flex items-center gap-2 px-3 py-2 ${left ? "text-muted line-through" : ""}`}>
                    <span className="text-muted w-8 shrink-0 tabular-nums">{nf.format(i + 1)}</span>
                    <span className="min-w-0 flex-1 truncate">{slideTitle(s) || <span className="text-muted">{ui.untitled}</span>}</span>
                    {s.hidden && <EyeOff size={16} className="text-muted shrink-0" aria-label={ui.hiddenSlide} />}
                    {notes && s.notes?.some((p) => p.runs.some((r) => r.text.trim())) && <NotebookPen size={16} className="text-muted shrink-0" aria-label={ui.hasNotes} />}
                  </li>
                );
              })}
            </ol>
            {file.deck.slides.length > LISTED_SLIDES && <p className="text-muted mt-1 text-xs">{format(ui.moreSlides!, { count: nf.format(file.deck.slides.length - LISTED_SLIDES) })}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
