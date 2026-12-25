"use client";

/**
 * PDF text search, PDF page thumbnails (contact sheet) and Extract PDF images. The file is opened
 * with PDF.js in its worker on this device; nothing is uploaded.
 */
import { CircleAlert, Download, FileIcon, LoaderCircle, Search } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError, type ToolErrorCode } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import { sniffBlob } from "@/lib/validation/signatures";
import { writeCsv } from "@/tools/data/csv";
import { CopyButton } from "@/tools/math/fields";
import type { PdfJsDocument } from "@/tools/pdf/shared/pdfjs-document";
import { zipFiles, type ZipEntry } from "@/tools/pdf/shared/zip";
import type { ToolUiProps } from "@/tools/types";
import { MAX_MATCHES, pagesWithMatches, searchPages, sheetLayout, type SearchOptions } from "./inspect";

type Ui = Record<string, string>;
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;

type LoadState = { kind: "idle"; error?: ToolErrorCode } | { kind: "reading" } | { kind: "ready"; pdf: PdfJsDocument };

/** One PDF opened with PDF.js; the previous document is destroyed when another is picked or on unmount. */
function usePdf(slug: string, input: FileInputSpec) {
  const [file, setFile] = useState<File | null>(null);
  const [state, setState] = useState<LoadState>({ kind: "idle" });
  const current = useRef<PdfJsDocument | null>(null);
  const token = useRef(0);
  const pick = useCallback(
    async (f: File | undefined) => {
      if (!f) return;
      const my = ++token.current;
      void current.current?.destroy();
      current.current = null;
      setFile(f);
      if (f.size === 0) return setState({ kind: "idle", error: "empty_file" });
      if (f.size > input.maxFileBytes) return setState({ kind: "idle", error: "file_too_large" });
      setState({ kind: "reading" });
      try {
        if ((await sniffBlob(f)) !== "pdf") throw new ToolError("not_pdf");
        const { PdfJsDocument } = await import("@/tools/pdf/shared/pdfjs-document");
        let pdf: PdfJsDocument;
        try {
          pdf = await PdfJsDocument.open(await f.arrayBuffer());
        } catch (err) {
          throw new ToolError((err as { name?: string })?.name === "PasswordException" ? "encrypted" : "corrupt", { detail: String(err) });
        }
        if (my !== token.current) return void pdf.destroy();
        current.current = pdf;
        setState({ kind: "ready", pdf });
        recordRecent(slug);
      } catch (err) {
        if (my === token.current) setState({ kind: "idle", error: ToolError.from(err).code });
      }
    },
    [input.maxFileBytes, slug],
  );
  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed[0]) queueMicrotask(() => void pick(handed[0]));
  }, [slug, pick]);
  useEffect(
    () => () => {
      token.current++;
      void current.current?.destroy();
    },
    [],
  );
  return { file, state, pick };
}

function PickArea({ ui, file, state, onFiles, extra }: { ui: Ui; file: File | null; state: LoadState; onFiles: (f: File | undefined) => void; extra?: string }) {
  const { common, locale } = useI18n();
  const errorText = (code: ToolErrorCode) => format(common.errors[code], { size: formatBytes(200 * 1024 * 1024, locale), max: 1, min: 1, formats: "PDF", pixels: 0 });
  return (
    <>
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} hint={ui.hint!} accept=".pdf,application/pdf" multiple={false} compact={!!file} disabled={state.kind === "reading"} onFiles={(f) => onFiles(f[0])} />
      {file && (
        <p className="flex items-center gap-2 text-sm" data-testid="pi-file">
          <FileIcon size={16} aria-hidden="true" className="text-muted shrink-0" />
          <span className="min-w-0 truncate font-medium">{file.name}</span>
          <span className="text-muted shrink-0">{formatBytes(file.size, locale)}</span>
          {extra && <span className="text-muted shrink-0">· {extra}</span>}
        </p>
      )}
      {state.kind === "idle" && state.error && (
        <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid="pi-error">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{errorText(state.error)}</span>
        </div>
      )}
      {state.kind === "reading" && (
        <p role="status" className="text-muted flex items-center gap-2 text-sm">
          <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> {ui.reading}
        </p>
      )}
    </>
  );
}

function Progress({ label, done, total }: { label: string; done: number; total: number }) {
  return (
    <div role="status" className="space-y-1 text-sm" data-testid="pi-progress">
      <p className="text-muted flex items-center gap-2">
        <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> {format(label, { done, total })}
      </p>
      <progress className="w-full" max={total} value={done} aria-hidden="true" />
    </div>
  );
}

function save(data: BlobPart, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const stem = (file: File | null, fallback: string) => (file ? file.name.replace(/\.pdf$/i, "") : fallback) || fallback;

function Check({ label, checked, onChange, testId, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; testId: string; disabled?: boolean }) {
  return (
    <label className="flex min-h-10 items-center gap-2 text-sm">
      <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      {label}
    </label>
  );
}

function Choice<T extends string | number>({ label, value, options, onChange, testId, disabled }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; testId: string; disabled?: boolean }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <select id={id} className="input mt-1 w-full" value={String(value)} disabled={disabled} onChange={(e) => onChange(options.find((o) => String(o.value) === e.target.value)!.value)} data-testid={testId}>
        {options.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/* ---------- T033 PDF text search ---------- */

export function PdfTextSearchTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const { file, state, pick } = usePdf(slug, input);
  const pdf = state.kind === "ready" ? state.pdf : null;
  const [pages, setPages] = useState<{ page: number; text: string }[] | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [query, setQuery] = useState("");
  const [opts, setOpts] = useState<SearchOptions>({ matchCase: false, wholeWord: false, ignoreAccents: true });
  const queryId = useId();

  useEffect(() => {
    if (!pdf) return;
    let alive = true;
    queueMicrotask(() => {
      setPages(null);
      setProgress({ done: 0, total: pdf.pageCount });
    });
    void (async () => {
      const out: { page: number; text: string }[] = [];
      for (let i = 0; i < pdf.pageCount; i++) {
        const text = await pdf.text(i).catch(() => "");
        if (!alive || text === null) return;
        out.push({ page: i + 1, text });
        if (i % 5 === 4 || i === pdf.pageCount - 1) setProgress({ done: i + 1, total: pdf.pageCount });
      }
      setPages(out);
      setProgress(null);
    })();
    return () => {
      alive = false;
    };
  }, [pdf]);

  const noText = pages !== null && pages.every((p) => !p.text.trim());
  const { matches, truncated } = pages && query.trim() ? searchPages(pages, query, opts) : { matches: [], truncated: false };
  const byPage = pagesWithMatches(matches);
  const base = stem(file, "search");
  const csv = () => writeCsv([[ui.colPage!, ui.colLine!, ui.colMatch!, ui.colContext!], ...matches.map((m) => [String(m.page), String(m.line), m.text, `${m.before}${m.text}${m.after}`])], { delimiter: ",", protectFormulas: true });
  const listText = matches.map((m) => `${format(ui.pageLine!, { page: m.page, line: m.line })}: ${m.before}${m.text}${m.after}`).join("\n");

  return (
    <div className="space-y-5">
      <PickArea ui={ui} file={file} state={state} onFiles={(f) => void pick(f)} extra={pdf ? format(ui.pages!, { n: pdf.pageCount }) : undefined} />
      {pdf && progress && <Progress label={ui.readingPages!} done={progress.done} total={progress.total} />}
      {pdf && pages && (
        <div className="card space-y-4 p-4 sm:p-5">
          <div>
            <label htmlFor={queryId} className="block text-sm font-semibold">
              {ui.query}
            </label>
            <div className="relative mt-1">
              <Search size={16} aria-hidden="true" className="text-muted pointer-events-none absolute top-1/2 left-3 -translate-y-1/2" />
              <input id={queryId} type="search" className="input w-full pl-9" value={query} maxLength={200} onChange={(e) => setQuery(e.target.value)} data-testid="pi-query" autoComplete="off" />
            </div>
          </div>
          <div className="flex flex-wrap gap-x-5">
            <Check label={ui.matchCase!} checked={opts.matchCase} onChange={(v) => setOpts({ ...opts, matchCase: v })} testId="pi-case" />
            <Check label={ui.wholeWord!} checked={opts.wholeWord} onChange={(v) => setOpts({ ...opts, wholeWord: v })} testId="pi-word" />
            <Check label={ui.ignoreAccents!} checked={opts.ignoreAccents} onChange={(v) => setOpts({ ...opts, ignoreAccents: v })} testId="pi-accents" />
          </div>
          {noText && (
            <p className="text-warning text-sm" data-testid="pi-no-text">
              {ui.noText}
            </p>
          )}
          {query.trim() && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold" aria-live="polite" data-testid="pi-summary">
                  {matches.length ? format(ui.found!, { n: matches.length, pages: byPage.length }) : ui.none}
                </h2>
                {matches.length > 0 && (
                  <span className="ml-auto flex flex-wrap gap-2">
                    <CopyButton text={listText} />
                    <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => save("﻿" + csv(), sanitizeFileName(`${base}-search`, ".csv", "search"), "text/csv;charset=utf-8")} data-testid="download-link">
                      <Download size={16} aria-hidden="true" /> CSV
                    </button>
                  </span>
                )}
              </div>
              {truncated && <p className="text-warning text-sm">{format(ui.truncated!, { n: MAX_MATCHES })}</p>}
              {byPage.length > 0 && (
                <p className="text-muted text-sm" data-testid="pi-pages">
                  {ui.onPages} {byPage.map((p) => `${p.page} (${p.count})`).join(", ")}
                </p>
              )}
              {matches.length > 0 && (
                <div className="max-h-[32rem] overflow-auto" tabIndex={0} role="region" aria-label={ui.results}>
                  <ol className="space-y-1 text-sm" data-testid="pi-matches">
                    {matches.slice(0, 1000).map((m, i) => (
                      <li key={i} className="border-t border-[var(--color-border)] py-1.5">
                        <span className="text-muted mr-2 text-xs whitespace-nowrap">{format(ui.pageLine!, { page: m.page, line: m.line })}</span>
                        <span className="break-words">
                          {m.before}
                          <mark className="rounded bg-yellow-200 px-0.5 text-black">{m.text}</mark>
                          {m.after}
                        </span>
                      </li>
                    ))}
                  </ol>
                  {matches.length > 1000 && <p className="text-muted mt-2 text-xs">{format(ui.moreInCsv!, { n: matches.length - 1000 })}</p>}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------- T032 PDF page thumbnails (contact sheet) ---------- */

type Fmt = "png" | "jpg";
const MIME: Record<Fmt, string> = { png: "image/png", jpg: "image/jpeg" };
const toBlob = (c: HTMLCanvasElement, fmt: Fmt) => new Promise<Blob | null>((r) => c.toBlob(r, MIME[fmt], fmt === "jpg" ? 0.9 : undefined));
const free = (c: HTMLCanvasElement) => (c.width = c.height = 0);

export function PdfPageThumbnailsTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const { file, state, pick } = usePdf(slug, input);
  const pdf = state.kind === "ready" ? state.pdf : null;
  const [columns, setColumns] = useState(4);
  const [cell, setCell] = useState(240);
  const [perSheet, setPerSheet] = useState(24);
  const [labels, setLabels] = useState(true);
  const [title, setTitle] = useState(true);
  const [fmt, setFmt] = useState<Fmt>("png");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<{ url: string; name: string; size: number; preview: string; sheets: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);
  useEffect(() => {
    queueMicrotask(() => setResult(null));
  }, [pdf, columns, cell, perSheet, labels, title, fmt]);

  async function make() {
    if (!pdf || !file) return;
    setError(null);
    setResult(null);
    urls.current.forEach((u) => URL.revokeObjectURL(u));
    urls.current = [];
    const total = pdf.pageCount;
    const sheets = Math.ceil(total / perSheet);
    const base = stem(file, "thumbnails");
    const label = labels ? Math.round(cell * 0.12) + 8 : 0;
    const header = title ? Math.round(cell * 0.2) + 16 : 0;
    const gap = Math.round(cell * 0.08);
    const entries: ZipEntry[] = [];
    let preview: Blob | null = null;
    setProgress({ done: 0, total });
    try {
      for (let s = 0; s < sheets; s++) {
        const first = s * perSheet;
        const count = Math.min(perSheet, total - first);
        const canvases: HTMLCanvasElement[] = [];
        for (let i = 0; i < count; i++) {
          const c = await pdf.canvas(first + i, cell);
          if (!c) return;
          canvases.push(c);
          setProgress({ done: first + i + 1, total });
        }
        const layout = sheetLayout(
          canvases.map((c) => [c.width, c.height]),
          { columns, cell, gap, label, header },
        );
        const sheet = document.createElement("canvas");
        sheet.width = layout.width;
        sheet.height = layout.height;
        const ctx = sheet.getContext("2d")!;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, sheet.width, sheet.height);
        ctx.fillStyle = "#1f2328";
        ctx.textBaseline = "middle";
        if (header) {
          ctx.font = `600 ${Math.round(header * 0.42)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
          const pagesText = sheets > 1 ? format(ui.sheetRange!, { from: first + 1, to: first + count, total }) : format(ui.pages!, { n: total });
          ctx.fillText(`${file.name} · ${pagesText}`, gap, header / 2 + gap / 2, layout.width - 2 * gap);
        }
        ctx.font = `${Math.max(11, Math.round(label * 0.6))}px system-ui, -apple-system, "Segoe UI", sans-serif`;
        ctx.textAlign = "center";
        layout.cells.forEach((r, i) => {
          ctx.drawImage(canvases[i]!, r.x, r.y, r.w, r.h);
          ctx.strokeStyle = "#d0d7de";
          ctx.lineWidth = 1;
          ctx.strokeRect(r.x - 0.5, r.y - 0.5, r.w + 1, r.h + 1);
          if (label) ctx.fillText(new Intl.NumberFormat(locale).format(first + i + 1), r.x + r.w / 2, r.y + r.h + label / 2 + 2);
          free(canvases[i]!);
        });
        ctx.textAlign = "start";
        const blob = await toBlob(sheet, fmt);
        free(sheet);
        if (!blob) throw new ToolError("output_too_large");
        if (s === 0) preview = blob;
        entries.push({ name: sheets > 1 ? `${base}-thumbnails-${String(s + 1).padStart(String(sheets).length, "0")}.${fmt}` : `${base}-thumbnails.${fmt}`, bytes: new Uint8Array(await blob.arrayBuffer()) });
      }
      const out = entries.length === 1 ? new Blob([entries[0]!.bytes as Uint8Array<ArrayBuffer>], { type: MIME[fmt] }) : new Blob([zipFiles(entries) as Uint8Array<ArrayBuffer>], { type: "application/zip" });
      const url = URL.createObjectURL(out);
      const previewUrl = URL.createObjectURL(preview!);
      urls.current.push(url, previewUrl);
      setResult({ url, name: entries.length === 1 ? entries[0]!.name : sanitizeFileName(`${base}-thumbnails`, ".zip", "thumbnails"), size: out.size, preview: previewUrl, sheets });
    } catch (err) {
      setError(ui[`err_${ToolError.from(err).code}`] ?? ui.failed!);
    } finally {
      setProgress(null);
    }
  }

  const busy = !!progress;
  return (
    <div className="space-y-5">
      <PickArea ui={ui} file={file} state={state} onFiles={(f) => void pick(f)} extra={pdf ? format(ui.pages!, { n: pdf.pageCount }) : undefined} />
      {pdf && (
        <div className="card space-y-4 p-4 sm:p-5">
          <div className="grid gap-4 sm:grid-cols-4">
            <Choice label={ui.columns!} value={columns} disabled={busy} options={[2, 3, 4, 5, 6, 8].map((n) => ({ value: n, label: String(n) }))} onChange={setColumns} testId="pi-columns" />
            <Choice label={ui.size!} value={cell} disabled={busy} options={[160, 240, 360].map((n, i) => ({ value: n, label: format([ui.small!, ui.medium!, ui.large!][i]!, { px: n }) }))} onChange={setCell} testId="pi-size" />
            <Choice label={ui.perSheet!} value={perSheet} disabled={busy} options={[12, 24, 48, 96].map((n) => ({ value: n, label: format(ui.perSheetN!, { n }) }))} onChange={setPerSheet} testId="pi-per-sheet" />
            <Choice label={ui.format!} value={fmt} disabled={busy} options={[{ value: "png" as Fmt, label: "PNG" }, { value: "jpg" as Fmt, label: "JPG" }]} onChange={setFmt} testId="pi-format" />
          </div>
          <div className="flex flex-wrap gap-x-5">
            <Check label={ui.labels!} checked={labels} disabled={busy} onChange={setLabels} testId="pi-labels" />
            <Check label={ui.title!} checked={title} disabled={busy} onChange={setTitle} testId="pi-title" />
          </div>
          <p className="text-muted text-sm">{format(ui.willMake!, { n: Math.ceil(pdf.pageCount / perSheet) })}</p>
          <button type="button" className="btn btn-primary min-h-11 px-4" disabled={busy} onClick={() => void make()} data-testid="pi-make">
            {ui.make}
          </button>
          {progress && <Progress label={ui.drawing!} done={progress.done} total={progress.total} />}
          {error && (
            <p role="alert" className="text-danger text-sm">
              {error}
            </p>
          )}
        </div>
      )}
      {result && (
        <div className="card space-y-3 p-4 sm:p-5" data-testid="pi-result">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-sm font-semibold">{format(ui.ready!, { n: result.sheets })}</h2>
            <span className="text-muted text-sm">{formatBytes(result.size, locale)}</span>
            <a href={result.url} download={result.name} className="btn btn-primary ml-auto min-h-10 px-4" data-testid="download-link">
              <Download size={16} aria-hidden="true" /> {result.name.endsWith(".zip") ? ui.downloadZip : ui.download}
            </a>
          </div>
          <div className="max-h-[70vh] overflow-auto rounded-lg border border-[var(--color-border)]" tabIndex={0} role="region" aria-label={ui.preview}>
            {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL */}
            <img src={result.preview} alt={ui.previewAlt} className="h-auto max-w-full" />
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- T029 Extract PDF images ---------- */

interface Found {
  page: number;
  width: number;
  height: number;
  name: string;
  blob: Blob;
  url: string;
}

async function digest(blob: Blob): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
  return Array.from(d.subarray(0, 12), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function ExtractPdfImagesTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const { file, state, pick } = usePdf(slug, input);
  const pdf = state.kind === "ready" ? state.pdf : null;
  const [fmt, setFmt] = useState<Fmt>("png");
  const [skipSmall, setSkipSmall] = useState(true);
  const [unique, setUnique] = useState(true);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [found, setFound] = useState<{ items: Found[]; skipped: number; dupes: number } | null>(null);
  const [zip, setZip] = useState<{ url: string; name: string; size: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const urls = useRef<string[]>([]);
  const release = () => {
    urls.current.forEach((u) => URL.revokeObjectURL(u));
    urls.current = [];
  };
  useEffect(() => release, []);
  useEffect(() => {
    queueMicrotask(() => {
      release();
      setFound(null);
      setZip(null);
    });
  }, [pdf, fmt, skipSmall, unique]);

  async function extract() {
    if (!pdf || !file) return;
    release();
    setError(null);
    setFound(null);
    setZip(null);
    const base = stem(file, "images");
    const items: Found[] = [];
    const hashes = new Set<string>();
    let skipped = 0;
    let dupes = 0;
    const total = pdf.pageCount;
    setProgress({ done: 0, total });
    try {
      for (let i = 0; i < total; i++) {
        const images = await pdf.images(i);
        if (!images) return;
        let n = 0;
        for (const img of images) {
          try {
            if (skipSmall && (img.width < 32 || img.height < 32)) {
              skipped++;
              continue;
            }
            let src = img.canvas;
            if (fmt === "jpg") {
              // JPEG has no transparency: flatten onto white.
              const flat = document.createElement("canvas");
              flat.width = img.width;
              flat.height = img.height;
              const ctx = flat.getContext("2d")!;
              ctx.fillStyle = "#ffffff";
              ctx.fillRect(0, 0, flat.width, flat.height);
              ctx.drawImage(img.canvas, 0, 0);
              src = flat;
            }
            const blob = await toBlob(src, fmt);
            if (src !== img.canvas) free(src);
            if (!blob) continue;
            if (unique) {
              const h = await digest(blob);
              if (hashes.has(h)) {
                dupes++;
                continue;
              }
              hashes.add(h);
            }
            n++;
            const url = URL.createObjectURL(blob);
            urls.current.push(url);
            items.push({ page: i + 1, width: img.width, height: img.height, name: `${base}-p${String(i + 1).padStart(String(total).length, "0")}-${n}.${fmt}`, blob, url });
          } finally {
            free(img.canvas);
          }
        }
        setProgress({ done: i + 1, total });
      }
      setFound({ items, skipped, dupes });
      if (items.length > 1) {
        const entries: ZipEntry[] = [];
        for (const it of items) entries.push({ name: it.name, bytes: new Uint8Array(await it.blob.arrayBuffer()) });
        const out = new Blob([zipFiles(entries) as Uint8Array<ArrayBuffer>], { type: "application/zip" });
        const url = URL.createObjectURL(out);
        urls.current.push(url);
        setZip({ url, name: sanitizeFileName(`${base}-images`, ".zip", "images"), size: out.size });
      }
    } catch (err) {
      setError(ui[`err_${ToolError.from(err).code}`] ?? ui.failed!);
    } finally {
      setProgress(null);
    }
  }

  const busy = !!progress;
  return (
    <div className="space-y-5">
      <PickArea ui={ui} file={file} state={state} onFiles={(f) => void pick(f)} extra={pdf ? format(ui.pages!, { n: pdf.pageCount }) : undefined} />
      {pdf && (
        <div className="card space-y-4 p-4 sm:p-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <Choice label={ui.format!} value={fmt} disabled={busy} options={[{ value: "png" as Fmt, label: ui.fmtPng! }, { value: "jpg" as Fmt, label: ui.fmtJpg! }]} onChange={setFmt} testId="pi-format" />
          </div>
          <div className="flex flex-wrap gap-x-5">
            <Check label={ui.skipSmall!} checked={skipSmall} disabled={busy} onChange={setSkipSmall} testId="pi-skip-small" />
            <Check label={ui.unique!} checked={unique} disabled={busy} onChange={setUnique} testId="pi-unique" />
          </div>
          <button type="button" className="btn btn-primary min-h-11 px-4" disabled={busy} onClick={() => void extract()} data-testid="pi-extract">
            {ui.extract}
          </button>
          {progress && <Progress label={ui.scanning!} done={progress.done} total={progress.total} />}
          {error && (
            <p role="alert" className="text-danger text-sm">
              {error}
            </p>
          )}
        </div>
      )}
      {found && (
        <div className="card space-y-3 p-4 sm:p-5" data-testid="pi-result">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-sm font-semibold" data-testid="pi-count">
              {found.items.length ? format(ui.foundImages!, { n: found.items.length }) : ui.noImages}
            </h2>
            {(found.skipped > 0 || found.dupes > 0) && <span className="text-muted text-sm">{format(ui.skippedInfo!, { small: found.skipped, dupes: found.dupes })}</span>}
            {zip && (
              <a href={zip.url} download={zip.name} className="btn btn-primary ml-auto min-h-10 px-4" data-testid="download-link">
                <Download size={16} aria-hidden="true" /> {format(ui.downloadAll!, { size: formatBytes(zip.size, locale) })}
              </a>
            )}
            {!zip && found.items.length === 1 && (
              <a href={found.items[0]!.url} download={found.items[0]!.name} className="btn btn-primary ml-auto min-h-10 px-4" data-testid="download-link">
                <Download size={16} aria-hidden="true" /> {ui.download}
              </a>
            )}
          </div>
          {found.items.length > 0 && (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="pi-images">
              {found.items.slice(0, 200).map((it) => (
                <li key={it.name} className="space-y-1 rounded-lg border border-[var(--color-border)] p-2 text-xs">
                  <div className="flex aspect-square items-center justify-center bg-[repeating-conic-gradient(#e5e7eb_0%_25%,#fff_0%_50%)] bg-[length:16px_16px]">
                    {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL */}
                    <img src={it.url} alt={format(ui.imageAlt!, { page: it.page, w: it.width, h: it.height })} className="max-h-full max-w-full object-contain" loading="lazy" />
                  </div>
                  <p className="text-muted">{format(ui.imageInfo!, { page: it.page, w: it.width, h: it.height })}</p>
                  <a href={it.url} download={it.name} className="underline">
                    {ui.save}
                  </a>
                </li>
              ))}
            </ul>
          )}
          {found.items.length > 200 && <p className="text-muted text-xs">{format(ui.moreInZip!, { n: found.items.length - 200 })}</p>}
        </div>
      )}
    </div>
  );
}
