"use client";

/**
 * Secure redaction: draw boxes over what must go (or mark every match of a
 * search), then each page with boxes is rendered as an image with the boxes
 * painted black, so the text under them is really gone.
 */
import { ChevronLeft, ChevronRight, CircleAlert, CircleCheck, Download, Eraser, FileIcon, Info, LoaderCircle, RotateCcw, Search, SquareDashed, Trash2 } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError, type ToolErrorCode } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import { WorkerClient } from "@/lib/workers/client";
import { PdfJsDocument } from "@/tools/pdf/shared/pdfjs-document";
import type { ToolUiProps } from "@/tools/types";
import { findTextBoxes, normalizeBox, type Box, type PagePlan } from "./redact";
import type { RedactWorkerMethods } from "./worker-api";

type Done = { url: string; name: string; size: number; redacted: number; pages: number };
const DPI = { standard: 150, high: 300 } as const;
type Quality = keyof typeof DPI;
const PREVIEW = 760;

export function RedactPdfTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as Messages["tools"]["redact-pdf-securely"]).ui;
  const { common, locale } = useI18n();
  const id = useId();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<ToolErrorCode | undefined>();
  const [doc, setDoc] = useState<PdfJsDocument | null>(null);
  const [page, setPage] = useState(0);
  const [thumb, setThumb] = useState<{ index: number; url: string; ratio: number } | null>(null);
  const [boxes, setBoxes] = useState<Record<number, Box[]>>({});
  const [selected, setSelected] = useState<number | null>(null);
  const [draft, setDraft] = useState<Box | null>(null);
  const [query, setQuery] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [searchNote, setSearchNote] = useState<string | null>(null);
  const [quality, setQuality] = useState<Quality>("standard");
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const clientRef = useRef<WorkerClient<RedactWorkerMethods> | null>(null);
  const surface = useRef<HTMLDivElement>(null);
  const origin = useRef<{ x: number; y: number } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const client = WorkerClient.isSupported() ? new WorkerClient<RedactWorkerMethods>(() => new Worker(new URL("./redact.worker.ts", import.meta.url), { type: "module", name: "pdf-redact" })) : null;
    clientRef.current = client;
    return () => client?.dispose();
  }, []);

  const pick = useCallback(
    (f: File | undefined) => {
      if (!f) return;
      setFile(f);
      setDoc(null);
      setBoxes({});
      setPage(0);
      setSelected(null);
      setSearchNote(null);
      setError(f.size === 0 ? "empty_file" : f.size > input.maxFileBytes ? "file_too_large" : undefined);
    },
    [input.maxFileBytes],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => pick(handed));
  }, [slug, pick]);

  // Open the PDF once; PDF.js refuses encrypted and broken files.
  useEffect(() => {
    if (!file || error) return;
    let live = true;
    let opened: PdfJsDocument | null = null;
    void (async () => {
      try {
        const buf = await file.arrayBuffer();
        const head = new TextDecoder("latin1").decode(new Uint8Array(buf.slice(0, 1024)));
        if (!head.includes("%PDF-")) throw new ToolError("not_pdf");
        opened = await PdfJsDocument.open(buf);
        if (live) setDoc(opened);
        else void opened.destroy();
      } catch (err) {
        const name = (err as { name?: string })?.name;
        if (live) setError(name === "PasswordException" ? "encrypted" : err instanceof ToolError ? err.code : "corrupt");
      }
    })();
    return () => {
      live = false;
      void opened?.destroy();
    };
  }, [file, error]);

  // The current page, large.
  useEffect(() => {
    if (!doc) return;
    let live = true;
    void doc.render(page, PREVIEW).then((t) => {
      if (live && t) setThumb({ index: page, url: t.url, ratio: t.height / t.width });
    });
    return () => {
      live = false;
    };
  }, [doc, page]);

  const pageBoxes = boxes[page] ?? [];
  const setPageBoxes = (list: Box[]) => setBoxes((all) => ({ ...all, [page]: list }));
  const share = (e: ReactPointerEvent) => {
    const r = surface.current!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) };
  };

  function onDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || (e.target as HTMLElement).dataset.box) return;
    surface.current!.setPointerCapture(e.pointerId);
    origin.current = share(e);
    setSelected(null);
    setDraft({ ...origin.current, w: 0, h: 0 });
  }
  function onMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (!origin.current) return;
    const p = share(e);
    setDraft({ x: origin.current.x, y: origin.current.y, w: p.x - origin.current.x, h: p.y - origin.current.y });
  }
  function onUp() {
    if (!origin.current || !draft) return;
    origin.current = null;
    const b = normalizeBox(draft);
    setDraft(null);
    if (b && b.w > 0.005 && b.h > 0.005) {
      setPageBoxes([...pageBoxes, b]);
      setSelected(pageBoxes.length);
    }
  }
  const removeSelected = () => {
    if (selected === null) return;
    setPageBoxes(pageBoxes.filter((_, i) => i !== selected));
    setSelected(null);
  };

  async function markMatches() {
    if (!doc || !query.trim()) return;
    setBusy({ done: 0, total: doc.pageCount });
    let count = 0;
    const pagesHit = new Set<number>();
    const next = { ...boxes };
    for (let i = 0; i < doc.pageCount; i++) {
      const items = await doc.textItems(i);
      const found = items ? findTextBoxes(items, query, { matchCase }) : [];
      if (found.length) {
        next[i] = [...(next[i] ?? []), ...found];
        count += found.length;
        pagesHit.add(i);
      }
      setBusy({ done: i + 1, total: doc.pageCount });
    }
    setBusy(null);
    setBoxes(next);
    setSearchNote(count ? format(ui.matches, { count, pages: pagesHit.size }) : ui.noMatches);
    if (count && !pagesHit.has(page)) setPage(Math.min(...pagesHit));
  }

  const redactedPages = Object.entries(boxes)
    .filter(([, list]) => list.length)
    .map(([k]) => Number(k))
    .sort((a, b) => a - b);

  async function run() {
    if (!doc || !file || !redactedPages.length) return;
    const total = doc.pageCount;
    setBusy({ done: 0, total: redactedPages.length });
    try {
      const plan: PagePlan[] = [];
      let n = 0;
      for (let i = 0; i < total; i++) {
        const list = boxes[i];
        if (!list?.length) {
          plan.push({ kind: "keep", index: i });
          continue;
        }
        const img = await doc.renderImage(i, DPI[quality], "image/jpeg", (ctx, w, h) => {
          ctx.fillStyle = "#000000";
          for (const b of list) ctx.fillRect(Math.floor(b.x * w), Math.floor(b.y * h), Math.ceil(b.w * w) + 1, Math.ceil(b.h * h) + 1);
        });
        if (!img) throw new ToolError("unknown");
        // The image keeps the shown page size in points.
        plan.push({ kind: "image", bytes: new Uint8Array(await img.blob.arrayBuffer()), type: "jpeg", widthPt: img.widthPt ?? img.width / img.scale, heightPt: img.heightPt ?? img.height / img.scale });
        setBusy({ done: ++n, total: redactedPages.length });
      }
      const payload = { buffer: await file.arrayBuffer(), plan };
      const transfer = [payload.buffer, ...plan.flatMap((p) => (p.kind === "image" ? [p.bytes.buffer as ArrayBuffer] : []))];
      const r = clientRef.current ? await clientRef.current.call("assemble", payload, { transfer }) : await (await import("./run")).assemble(payload);
      const name = sanitizeFileName(`${file.name.replace(/\.pdf$/i, "")}${ui.suffix}`, ".pdf", "document");
      setDone({ url: URL.createObjectURL(new Blob([r.buffer], { type: "application/pdf" })), name, size: r.buffer.byteLength, redacted: redactedPages.length, pages: total });
      recordRecent(slug);
    } catch (err) {
      setError(ToolError.from(err).code);
    } finally {
      setBusy(null);
    }
  }

  useEffect(() => {
    if (!done) return;
    heading.current?.focus();
    return () => URL.revokeObjectURL(done.url);
  }, [done]);

  if (done) {
    return (
      <div className="card space-y-5 p-6 sm:p-8">
        <div className="flex items-start gap-3">
          <CircleCheck size={28} aria-hidden="true" className="text-success shrink-0" />
          <div className="min-w-0">
            <h2 ref={heading} tabIndex={-1} className="text-xl font-bold outline-none">
              {ui.resultTitle}
            </h2>
            <p className="text-muted break-all text-sm" data-testid="redact-summary">
              {done.name} · {format(ui.resultLine, { count: done.redacted, total: done.pages, size: formatBytes(done.size, locale) })}
            </p>
          </div>
        </div>
        <p className="text-muted flex items-start gap-2 text-sm">
          <Info size={16} aria-hidden="true" className="mt-0.5 shrink-0" /> {ui.resultNote}
        </p>
        <div className="flex flex-wrap gap-3">
          <a href={done.url} download={done.name} className="btn btn-primary" data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {common.actions.download}
          </a>
          <button type="button" className="btn btn-secondary" onClick={() => setDone(null)} data-testid="redact-back">
            {ui.backToEditing}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setDone(null);
              setFile(null);
              setDoc(null);
              setBoxes({});
            }}
          >
            <RotateCcw size={18} aria-hidden="true" /> {common.actions.startOver}
          </button>
        </div>
      </div>
    );
  }

  const errorText = (code: ToolErrorCode) => format(common.errors[code], { size: formatBytes(input.maxFileBytes, locale), max: 1, min: 1, formats: "PDF", pixels: 0 });
  const pageCount = doc?.pageCount ?? 0;
  const shown = thumb && thumb.index === page ? thumb : null;
  return (
    <div className="space-y-5">
      <FileDropzone title={common.pdfMeta.dropTitle} buttonLabel={common.pdfMeta.addFile} hint={common.pdfMeta.hint} accept=".pdf,application/pdf" multiple={false} compact={!!file} disabled={!!busy} onFiles={(f) => pick(f[0])} />
      {file && (
        <p className="flex items-center gap-2 text-sm" data-testid="redact-file">
          <FileIcon size={16} aria-hidden="true" className="text-muted shrink-0" />
          <span className="min-w-0 truncate font-medium">{file.name}</span>
          <span className="text-muted shrink-0">{formatBytes(file.size, locale)}</span>
        </p>
      )}
      {error && (
        <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid="redact-error">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{errorText(error)}</span>
        </div>
      )}
      {file && !error && !doc && <p className="text-muted text-sm">{common.pdfMeta.reading}</p>}
      {doc && !error && (
        <div className="space-y-4">
          <div className="card space-y-3 p-4 sm:p-5">
            <label htmlFor={`${id}-q`} className="block text-sm font-semibold">
              {ui.searchLabel}
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                id={`${id}-q`}
                className="input min-w-0 flex-1"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void markMatches();
                  }
                }}
                placeholder={ui.searchPlaceholder}
                data-testid="redact-query"
              />
              <button type="button" className="btn btn-secondary" onClick={() => void markMatches()} disabled={!query.trim() || !!busy} data-testid="redact-search">
                <Search size={18} aria-hidden="true" /> {ui.markAll}
              </button>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="accent-[var(--color-accent)] size-4" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} />
              {ui.matchCase}
            </label>
            {searchNote && (
              <p className="text-sm" role="status" data-testid="redact-search-note">
                {searchNote}
              </p>
            )}
          </div>

          <div className="card space-y-3 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button type="button" className="btn btn-ghost min-h-10 px-2" onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0} aria-label={ui.previousPage}>
                  <ChevronLeft size={18} aria-hidden="true" />
                </button>
                <span className="text-sm tabular-nums" data-testid="redact-page">
                  {format(ui.pageOf, { page: page + 1, total: pageCount })}
                </span>
                <button type="button" className="btn btn-ghost min-h-10 px-2" onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))} disabled={page >= pageCount - 1} aria-label={ui.nextPage}>
                  <ChevronRight size={18} aria-hidden="true" />
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-ghost min-h-10 text-sm" onClick={() => setPageBoxes([...pageBoxes, { x: 0, y: 0, w: 1, h: 1 }])} data-testid="redact-whole-page">
                  <SquareDashed size={16} aria-hidden="true" /> {ui.wholePage}
                </button>
                <button type="button" className="btn btn-ghost min-h-10 text-sm" onClick={removeSelected} disabled={selected === null} data-testid="redact-remove">
                  <Trash2 size={16} aria-hidden="true" /> {ui.removeBox}
                </button>
                <button type="button" className="btn btn-ghost min-h-10 text-sm" onClick={() => (setPageBoxes([]), setSelected(null))} disabled={!pageBoxes.length} data-testid="redact-clear">
                  <Eraser size={16} aria-hidden="true" /> {ui.clearPage}
                </button>
              </div>
            </div>
            <p className="text-muted text-xs">{ui.drawHint}</p>
            <div className="mx-auto w-full max-w-[640px]">
              <div
                ref={surface}
                className="border-border relative w-full cursor-crosshair touch-none select-none overflow-hidden border bg-white"
                style={{ aspectRatio: shown ? `1 / ${shown.ratio}` : "1 / 1.414" }}
                onPointerDown={onDown}
                onPointerMove={onMove}
                onPointerUp={onUp}
                onPointerCancel={onUp}
                onKeyDown={(e) => {
                  if ((e.key === "Delete" || e.key === "Backspace") && selected !== null) {
                    e.preventDefault();
                    removeSelected();
                  }
                }}
                tabIndex={0}
                role="application"
                aria-label={ui.surfaceLabel}
                data-testid="redact-surface"
              >
                {shown ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={shown.url} alt="" className="pointer-events-none absolute inset-0 h-full w-full" draggable={false} />
                ) : (
                  <LoaderCircle size={24} aria-hidden="true" className="text-muted absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 animate-spin" />
                )}
                {pageBoxes.map((b, i) => (
                  <div
                    key={`${i}-${b.x}-${b.y}`}
                    data-box="1"
                    data-testid="redact-box"
                    className={`absolute cursor-pointer bg-black/80 ${selected === i ? "outline-accent outline outline-2 outline-offset-1" : ""}`}
                    style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setSelected(i);
                    }}
                  />
                ))}
                {draft && (
                  <div
                    className="border-accent absolute border-2 border-dashed bg-black/40"
                    style={{
                      left: `${Math.min(draft.x, draft.x + draft.w) * 100}%`,
                      top: `${Math.min(draft.y, draft.y + draft.h) * 100}%`,
                      width: `${Math.abs(draft.w) * 100}%`,
                      height: `${Math.abs(draft.h) * 100}%`,
                    }}
                  />
                )}
              </div>
            </div>
            <p className="text-sm" data-testid="redact-pages-line">
              {redactedPages.length ? format(ui.pagesWithBoxes, { list: redactedPages.map((p) => p + 1).join(", ") }) : ui.noBoxesYet}
            </p>
          </div>

          <div className="card space-y-4 p-4 sm:p-5">
            <fieldset>
              <legend className="text-sm font-semibold">{ui.quality}</legend>
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
                {(Object.keys(DPI) as Quality[]).map((q) => (
                  <label key={q} className="flex items-center gap-2 text-sm">
                    <input type="radio" name={`${id}-quality`} className="accent-[var(--color-accent)] size-4" checked={quality === q} onChange={() => setQuality(q)} data-testid={`redact-quality-${q}`} />
                    {ui.qualities[q]}
                  </label>
                ))}
              </div>
            </fieldset>
            <p className="text-muted flex items-start gap-2 text-xs">
              <Info size={14} aria-hidden="true" className="mt-0.5 shrink-0" /> {ui.note}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={!redactedPages.length || !!busy} data-testid="redact-run">
                {busy && <LoaderCircle size={18} aria-hidden="true" className="animate-spin" />}
                {busy ? format(ui.working, { done: busy.done, total: busy.total }) : format(ui.run, { count: redactedPages.length })}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
