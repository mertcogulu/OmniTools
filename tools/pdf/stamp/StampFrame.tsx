"use client";

/**
 * Shared frame of the PDF stamping tools (page numbers, watermarks): one PDF
 * read in the stamping worker, the settings form the tool supplies, then a
 * result card with a PDF.js preview of the new file and a download.
 */
import { CircleAlert, CircleCheck, Download, FileIcon, LoaderCircle, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError, type ToolErrorCode } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import { WorkerClient } from "@/lib/workers/client";
import { parsePageRanges, rangesToPages } from "@/tools/pdf/page-ops/ranges";
import { PdfJsDocument } from "@/tools/pdf/shared/pdfjs-document";
import type { StampWorkerMethods } from "./worker-api";

export type Methods = StampWorkerMethods;

async function call<K extends keyof Methods>(client: WorkerClient<Methods> | null, method: K, payload: Methods[K]["payload"]): Promise<Methods[K]["result"]> {
  if (client) return client.call(method, payload, { transfer: [payload.buffer] });
  const run = await import("./run");
  return (run[method] as (p: Methods[K]["payload"]) => Promise<Methods[K]["result"]>)(payload);
}

export type StampDone = { url: string; name: string; size: number; count: number; preview: string | null; previewPage: number; notes: string[] };
export type StampPhase = { kind: "idle"; error?: ToolErrorCode } | { kind: "reading" } | { kind: "ready"; pageCount: number } | { kind: "working"; pageCount: number } | { kind: "done"; pageCount: number; done: StampDone };

/** A stamping job's result as the tool's worker method returns it. */
export interface JobResult {
  buffer: ArrayBuffer;
  /** Pages the stamp was put on. */
  count: number;
}

export function useStampJob(slug: string, input: FileInputSpec, onRead?: (pageCount: number) => void) {
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<StampPhase>({ kind: "idle" });
  const clientRef = useRef<WorkerClient<Methods> | null>(null);
  // The PDF.js document behind the preview; it owns the preview image URL.
  const previewDoc = useRef<PdfJsDocument | null>(null);
  const onReadRef = useRef(onRead);
  useEffect(() => {
    onReadRef.current = onRead;
  });

  useEffect(() => {
    const client = WorkerClient.isSupported() ? new WorkerClient<Methods>(() => new Worker(new URL("./stamp.worker.ts", import.meta.url), { type: "module", name: "pdf-stamp" })) : null;
    clientRef.current = client;
    return () => {
      client?.dispose();
      void previewDoc.current?.destroy();
    };
  }, []);
  const done = phase.kind === "done" ? phase.done : null;
  useEffect(() => {
    if (!done) return;
    return () => URL.revokeObjectURL(done.url);
  }, [done]);

  const pick = useCallback(
    async (f: File | undefined) => {
      if (!f) return;
      setFile(f);
      if (f.size === 0) return setPhase({ kind: "idle", error: "empty_file" });
      if (f.size > input.maxFileBytes) return setPhase({ kind: "idle", error: "file_too_large" });
      setPhase({ kind: "reading" });
      try {
        const info = await call(clientRef.current, "inspect", { buffer: await f.arrayBuffer() });
        onReadRef.current?.(info.pageCount);
        setPhase({ kind: "ready", pageCount: info.pageCount });
      } catch (err) {
        setPhase({ kind: "idle", error: ToolError.from(err).code });
      }
    },
    [input.maxFileBytes],
  );
  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed[0]) queueMicrotask(() => void pick(handed[0]));
  }, [slug, pick]);

  const pageCount = phase.kind === "ready" || phase.kind === "working" || phase.kind === "done" ? phase.pageCount : 0;

  /** Run one worker method on the file; `previewPage` is the 1-based page shown afterwards. */
  async function run<K extends Exclude<keyof Methods, "inspect" | "sizes">>(method: K, rest: Omit<Methods[K]["payload"], "buffer">, suffix: string, previewPage: number, count: (r: Methods[K]["result"]) => number, notes?: (r: Methods[K]["result"]) => string[]) {
    if (!file || phase.kind !== "ready") return;
    setPhase({ kind: "working", pageCount });
    try {
      const r = await call(clientRef.current, method, { ...rest, buffer: await file.arrayBuffer() } as Methods[K]["payload"]);
      const blob = new Blob([r.buffer], { type: "application/pdf" });
      let preview: string | null = null;
      try {
        void previewDoc.current?.destroy();
        previewDoc.current = await PdfJsDocument.open(r.buffer);
        preview = (await previewDoc.current.render(previewPage - 1, 480))?.url ?? null;
      } catch {
        preview = null;
      }
      const name = sanitizeFileName(`${file.name.replace(/\.pdf$/i, "")}${suffix}`, ".pdf", "document");
      setPhase({ kind: "done", pageCount, done: { url: URL.createObjectURL(blob), name, size: blob.size, count: count(r), preview, previewPage, notes: notes?.(r) ?? [] } });
      recordRecent(slug);
    } catch (err) {
      setPhase({ kind: "idle", error: ToolError.from(err).code });
    }
  }

  /** Sizes of the file's pages as shown, read in the worker. */
  const readSizes = useCallback(async (f: File) => call(clientRef.current, "sizes", { buffer: await f.arrayBuffer() }), []);

  return {
    readSizes,
    file,
    phase,
    pageCount,
    busy: phase.kind === "reading" || phase.kind === "working",
    pick,
    run,
    backToSettings: () => phase.kind === "done" && setPhase({ kind: "ready", pageCount: phase.pageCount }),
    reset: () => {
      setFile(null);
      setPhase({ kind: "idle" });
    },
  };
}

type Job = ReturnType<typeof useStampJob>;

/** Drop zone, the chosen file, read errors and the reading notice. `prefix` names the test ids. */
export function StampInput({ job, input, prefix }: { job: Job; input: FileInputSpec; prefix: string }) {
  const { common, locale } = useI18n();
  const { file, phase, pageCount, busy } = job;
  const errorText = (code: ToolErrorCode) => format(common.errors[code], { size: formatBytes(input.maxFileBytes, locale), max: 1, min: 1, formats: "PDF", pixels: 0 });
  return (
    <>
      <FileDropzone title={common.pdfMeta.dropTitle} buttonLabel={common.pdfMeta.addFile} hint={common.pdfMeta.hint} accept=".pdf,application/pdf" multiple={false} compact={!!file} disabled={busy} onFiles={(f) => void job.pick(f[0])} />
      {file && (
        <p className="flex items-center gap-2 text-sm" data-testid={`${prefix}-file`}>
          <FileIcon size={16} aria-hidden="true" className="text-muted shrink-0" />
          <span className="min-w-0 truncate font-medium">{file.name}</span>
          <span className="text-muted shrink-0">{formatBytes(file.size, locale)}</span>
          {pageCount > 0 && <span className="text-muted shrink-0">· {format(common.pdfMeta.pages, { count: pageCount })}</span>}
        </p>
      )}
      {phase.kind === "idle" && phase.error && (
        <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid={`${prefix}-error`}>
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{errorText(phase.error)}</span>
        </div>
      )}
      {phase.kind === "reading" && (
        <p role="status" className="text-muted flex items-center gap-2 text-sm">
          <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> {common.pdfMeta.reading}
        </p>
      )}
    </>
  );
}

/** The tool's run button, with a spinner while working. */
export function StampRunButton({ job, label, disabled, testId, onClick }: { job: Job; label: string; disabled?: boolean; testId: string; onClick: () => void }) {
  const { common } = useI18n();
  const working = job.phase.kind === "working";
  return (
    <button type="button" className="btn btn-primary" onClick={onClick} disabled={job.busy || disabled} data-testid={testId}>
      {working && <LoaderCircle size={18} aria-hidden="true" className="animate-spin" />}
      {working ? common.pdfMeta.working : label}
    </button>
  );
}

/** Result card: title, summary, preview and actions. */
export function StampResult({ job, title, summary, previewAlt, changeSettings, previewTestId }: { job: Job; title: string; summary: (d: StampDone, pageCount: number) => string; previewAlt: (page: number) => string; changeSettings: string; previewTestId: string }): ReactNode {
  const { common, locale } = useI18n();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  if (job.phase.kind !== "done") return null;
  const d = job.phase.done;
  return (
    <div className="card space-y-5 p-6 sm:p-8">
      <div className="flex items-start gap-3">
        <CircleCheck size={28} aria-hidden="true" className="text-success shrink-0" />
        <div className="min-w-0">
          <h2 ref={headingRef} tabIndex={-1} className="text-xl font-bold outline-none">
            {title}
          </h2>
          <p className="text-muted mt-1 break-all" data-testid="result-summary">
            {d.name} · {summary(d, job.phase.pageCount)} · {formatBytes(d.size, locale)}
          </p>
        </div>
      </div>
      {d.preview && (
        // eslint-disable-next-line @next/next/no-img-element -- local blob: preview rendered from the new PDF
        <img src={d.preview} alt={previewAlt(d.previewPage)} className="border-border mx-auto max-h-96 w-auto rounded-md border shadow-sm" data-testid={previewTestId} />
      )}
      {d.notes.length > 0 && (
        <ul className="bg-surface-2 space-y-1 rounded-xl px-4 py-3 text-sm" data-testid="result-notes">
          {d.notes.map((n) => (
            <li key={n} className="flex items-start gap-2">
              <CircleAlert size={16} aria-hidden="true" className="text-muted mt-0.5 shrink-0" /> {n}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-3">
        <a href={d.url} download={d.name} className="btn btn-primary" data-testid="download-link">
          <Download size={18} aria-hidden="true" /> {common.actions.download}
        </a>
        <button type="button" className="btn btn-secondary" onClick={job.backToSettings}>
          {changeSettings}
        </button>
        <button type="button" className="btn btn-ghost" onClick={job.reset}>
          <RotateCcw size={18} aria-hidden="true" /> {common.actions.startOver}
        </button>
      </div>
    </div>
  );
}

/**
 * "All pages" or a typed list of pages and ranges, with the shared range
 * messages. Returns 0-based pages, or null for all; `error` when the list is invalid.
 */
export function usePageScope(pageCount: number, initial = "1") {
  const { common } = useI18n();
  const [all, setAll] = useState(true);
  const [text, setText] = useState(initial);
  const parsed = all ? null : parsePageRanges(text, pageCount);
  const error = parsed && !parsed.ok ? format(common.pageTool.rangeErrors[parsed.error], { token: parsed.token ?? "", max: pageCount }) : null;
  const pages = parsed?.ok ? rangesToPages(parsed.ranges) : null;
  return { all, setAll, text, setText, error, pages, list: pages ?? Array.from({ length: pageCount }, (_, i) => i) };
}

export function PageScope({ scope, labels, prefix }: { scope: ReturnType<typeof usePageScope>; labels: { legend: string; all: string; some: string; input: string }; prefix: string }) {
  const { common } = useI18n();
  const id = useId();
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-semibold">{labels.legend}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name={`${id}-pages`} checked={scope.all} onChange={() => scope.setAll(true)} className="accent-[var(--color-accent)] size-4" />
          {labels.all}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name={`${id}-pages`} checked={!scope.all} onChange={() => scope.setAll(false)} className="accent-[var(--color-accent)] size-4" data-testid={`${prefix}-some-pages`} />
          {labels.some}
        </label>
      </div>
      {!scope.all && (
        <>
          <input className="input mt-2" value={scope.text} onChange={(e) => scope.setText(e.target.value)} aria-label={labels.input} aria-describedby={`${id}-hint`} aria-invalid={!!scope.error} data-testid={`${prefix}-pages`} />
          <p id={`${id}-hint`} className="text-muted mt-1 text-xs">
            {common.pageTool.pagesHint}
          </p>
          {scope.error && (
            <p role="alert" className="text-danger mt-1 text-sm" data-testid={`${prefix}-pages-error`}>
              {scope.error}
            </p>
          )}
        </>
      )}
    </fieldset>
  );
}
