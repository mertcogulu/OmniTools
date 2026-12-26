"use client";

/** PPTX → PNG (own renderer): each slide drawn on a canvas in the browser and saved as a PNG picture. */
import { CircleAlert, Download, EyeOff, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import { pageFileName } from "@/tools/pdf/convert/render-scale";
import { zipFiles } from "@/tools/pdf/shared/zip";
import type { ToolUiProps } from "@/tools/types";
import { isCfb } from "./cfb";
import { readPptx, type Presentation } from "./pptx";
import type { PptxSlide } from "./pptx-writer";
import { decodePictures, drawSlide, slidePictures, type Pictures } from "./slide-render";

type Ui = Record<string, string>;
/** Picture widths offered, in pixels. */
export const SLIDE_WIDTHS = [1280, 1920, 2560, 3840] as const;
const THUMB_WIDTH = 360;
const LISTED_SLIDES = 60;

/** The font most of the deck's text is in: the default for text without one. */
function mainFont(slides: PptxSlide[]): string {
  const count = new Map<string, number>();
  for (const s of slides)
    for (const sh of s.shapes) {
      const paragraphs = sh.type === "text" ? sh.paragraphs : sh.type === "table" ? sh.rows.flatMap((r) => r.cells.flatMap((c) => c.paragraphs)) : [];
      for (const p of paragraphs) for (const r of p.runs) if (r.font) count.set(r.font, (count.get(r.font) ?? 0) + r.text.length);
    }
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "Calibri";
}

/** Draws a slide `width` pixels wide and saves it as PNG. */
async function slidePng(deck: Presentation, slide: PptxSlide, width: number, pics: Pictures, font: string): Promise<Blob> {
  await decodePictures(deck, slidePictures(slide), pics);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = Math.max(1, Math.round((width * deck.height) / deck.width));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new ToolError("unknown", { detail: "no 2d context" });
  drawSlide(ctx, deck, slide, width, pics, font);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  canvas.width = 0;
  canvas.height = 0;
  if (!blob) throw new ToolError("unknown", { detail: "toBlob failed" });
  return blob;
}

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function SlideImagesTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const [file, setFile] = useState<{ name: string; deck: Presentation; font: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [width, setWidth] = useState<number>(1920);
  const [hidden, setHidden] = useState(false);
  const [thumbs, setThumbs] = useState<(string | null)[]>([]);
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const pics = useRef<Pictures>(new Map());
  const nf = new Intl.NumberFormat(locale);

  const load = useCallback(
    async (f: File) => {
      setError(null);
      setFile(null);
      if (f.size > input.maxFileBytes) return setError(format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }));
      try {
        const deck = readPptx(new Uint8Array(await f.arrayBuffer()));
        if (!deck.slides.length) return setError(format(ui.err_empty!, { name: f.name }));
        for (const p of pics.current.values()) p?.close();
        pics.current = new Map();
        setFile({ name: f.name, deck, font: mainFont(deck.slides) });
        recordRecent(slug);
      } catch (e) {
        const code = e instanceof ToolError ? e.code : "";
        // PowerPoint 97–2003 (.ppt) decks are compound files; password-protected ones are told apart in the reader.
        const legacy = code === "wrong_format" && isCfb(new Uint8Array(await f.slice(0, 512).arrayBuffer()));
        const key = code === "encrypted" || code === "encrypted_entry" ? "err_encrypted" : legacy ? "err_legacy" : code === "wrong_format" ? "err_wrong_format" : code === "too_many_entries" ? "err_too_big" : "err_corrupt";
        setError(format(ui[key]!, { name: f.name }));
      }
    },
    [common.errors.file_too_large, input.maxFileBytes, locale, slug, ui],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => void load(handed));
  }, [slug, load]);

  // Previews of the first slides, drawn one after another.
  useEffect(() => {
    if (!file) return;
    let stop = false;
    const urls: string[] = [];
    void (async () => {
      const list: (string | null)[] = [];
      for (const slide of file.deck.slides.slice(0, LISTED_SLIDES)) {
        let url: string | null = null;
        try {
          url = URL.createObjectURL(await slidePng(file.deck, slide, THUMB_WIDTH, pics.current, file.font));
          urls.push(url);
        } catch {
          // A slide that can't be drawn keeps an empty preview; saving it reports the error.
        }
        if (stop) return;
        list.push(url);
        setThumbs([...list]);
      }
    })();
    return () => {
      stop = true;
      setTimeout(() => urls.forEach((u) => URL.revokeObjectURL(u)), 0);
      queueMicrotask(() => setThumbs([]));
    };
  }, [file]);

  const chosen = useMemo(() => (file ? file.deck.slides.map((s, i) => ({ s, i })).filter(({ s }) => hidden || !s.hidden) : []), [file, hidden]);
  const hiddenCount = file ? file.deck.slides.filter((s) => s.hidden).length : 0;
  const base = file ? sanitizeFileName(file.name.replace(/\.[^.]+$/, ""), ".png", "slides").slice(0, -4) : "slides";
  const height = file ? Math.round((width * file.deck.height) / file.deck.width) : 0;

  async function saveOne(i: number) {
    if (!file || busy) return;
    setBusy({ done: 0, total: 1 });
    try {
      save(await slidePng(file.deck, file.deck.slides[i]!, width, pics.current, file.font), pageFileName(`${base}-slide`, i + 1, file.deck.slides.length, ".png"));
    } catch {
      setError(format(ui.err_draw!, { name: file.name }));
    } finally {
      setBusy(null);
    }
  }

  async function saveAll() {
    if (!file || busy || !chosen.length) return;
    if (chosen.length === 1) return saveOne(chosen[0]!.i);
    setBusy({ done: 0, total: chosen.length });
    try {
      const entries = [];
      for (const [k, { s, i }] of chosen.entries()) {
        const blob = await slidePng(file.deck, s, width, pics.current, file.font);
        entries.push({ name: pageFileName(`${base}-slide`, i + 1, file.deck.slides.length, ".png"), bytes: new Uint8Array(await blob.arrayBuffer()) });
        setBusy({ done: k + 1, total: chosen.length });
      }
      save(new Blob([zipFiles(entries) as Uint8Array<ArrayBuffer>], { type: "application/zip" }), `${base}-slides.zip`);
    } catch {
      setError(format(ui.err_draw!, { name: file.name }));
    } finally {
      setBusy(null);
    }
  }

  const skipped = file?.deck.skipped;

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} multiple={false} accept={[...input.extensions, ...input.mimeTypes].join(",")} hint={ui.hint} compact={!!file} onFiles={(fs) => fs[0] && void load(fs[0])} />
      {error && (
        <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="ppt-error">
          <CircleAlert size={18} aria-hidden="true" /> {error}
        </p>
      )}
      {file && (
        <div className="card space-y-3 p-3 sm:p-4">
          <div>
            <p className="font-semibold [overflow-wrap:anywhere]">{file.name}</p>
            <p className="text-muted text-sm" data-testid="ppt-stats">
              {format(ui.stats!, { slides: nf.format(file.deck.slides.length), width: String(width), height: String(height) })}
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="mb-1 block font-medium">{ui.width}</span>
              <select className="input min-h-11 w-full" value={width} onChange={(e) => setWidth(Number(e.target.value))} data-testid="ppt-width">
                {SLIDE_WIDTHS.map((w) => (
                  <option key={w} value={w}>
                    {format(ui.widthOption!, { width: String(w), height: String(Math.round((w * file.deck.height) / file.deck.width)) })}
                  </option>
                ))}
              </select>
            </label>
            {hiddenCount > 0 && (
              <label className="flex items-start gap-2 self-end text-sm sm:pb-3">
                <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={hidden} onChange={(e) => setHidden(e.target.checked)} data-testid="ppt-hidden" />
                <span>{format(ui.keepHidden!, { count: nf.format(hiddenCount) })}</span>
              </label>
            )}
          </div>
          <button type="button" className="btn btn-primary min-h-11 px-4" onClick={() => void saveAll()} disabled={!!busy || !chosen.length} data-testid="download-link">
            {busy ? <LoaderCircle size={18} className="animate-spin" aria-hidden="true" /> : <Download size={18} aria-hidden="true" />}{" "}
            {busy ? format(ui.working!, { done: nf.format(busy.done), total: nf.format(busy.total) }) : chosen.length === 1 ? ui.downloadOne : format(ui.downloadAll!, { count: nf.format(chosen.length) })}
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
            <h2 className="mb-2 text-sm font-semibold">{ui.slides}</h2>
            <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="ppt-previews">
              {file.deck.slides.slice(0, LISTED_SLIDES).map((s, i) => {
                const left = s.hidden && !hidden;
                const label = format(ui.slideLabel!, { n: nf.format(i + 1) });
                return (
                  <li key={i} className="space-y-1">
                    <div className={`overflow-hidden rounded-md border border-[var(--color-border)] bg-white ${left ? "opacity-40" : ""}`} style={{ aspectRatio: `${file.deck.width} / ${file.deck.height}` }}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- a blob: URL drawn here */}
                      {thumbs[i] ? <img src={thumbs[i]!} alt={label} className="block size-full" data-testid="ppt-thumb" /> : null}
                    </div>
                    <div className="flex items-center gap-1 text-xs">
                      <span className="text-muted min-w-0 flex-1 truncate tabular-nums">{label}</span>
                      {s.hidden && <EyeOff size={14} className="text-muted shrink-0" aria-label={ui.hiddenSlide} />}
                      <button type="button" className="btn btn-secondary min-h-8 px-2 py-1 text-xs" onClick={() => void saveOne(i)} disabled={!!busy} aria-label={format(ui.downloadSlide!, { n: nf.format(i + 1) })} data-testid={`ppt-save-${i + 1}`}>
                        <Download size={14} aria-hidden="true" /> PNG
                      </button>
                    </div>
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
