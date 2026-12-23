"use client";

/**
 * Edit PDF metadata and Remove PDF metadata: the document information
 * dictionary and XMP packets, read and rewritten in a worker on the device.
 */
import { CircleAlert, CircleCheck, Download, FileIcon, LoaderCircle, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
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
import type { ToolUiProps } from "@/tools/types";
import { TEXT_FIELDS, type MetadataReport, type PdfMetadata } from "./engine";
import type { PdfMetadataWorkerMethods } from "./worker-api";

type Mode = "edit" | "remove";
type Done = { url: string; name: string; size: number; report: MetadataReport; removed?: { infoEntries: number; xmp: number; pieceInfo: number } };
type Phase = { kind: "idle"; error?: ToolErrorCode } | { kind: "reading" } | { kind: "ready"; report: MetadataReport } | { kind: "working"; report: MetadataReport } | { kind: "done"; done: Done };

type Methods = PdfMetadataWorkerMethods;
async function call<K extends keyof Methods>(client: WorkerClient<Methods> | null, method: K, payload: Methods[K]["payload"]): Promise<Methods[K]["result"]> {
  if (client) return client.call(method, payload, { transfer: [payload.buffer] });
  const run = await import("./run");
  return (run[method] as (p: Methods[K]["payload"]) => Promise<Methods[K]["result"]>)(payload);
}

/** "2026-12-23T10:00:00.000Z" → "2026-12-23T13:00" in local time, for datetime-local inputs. */
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null);

export const EditPdfMetadataTool = (props: ToolUiProps<FileInputSpec>) => <PdfMetadataTool {...props} mode="edit" />;
export const RemovePdfMetadataTool = (props: ToolUiProps<FileInputSpec>) => <PdfMetadataTool {...props} mode="remove" />;

function PdfMetadataTool({ slug, input, messages, mode }: ToolUiProps<FileInputSpec> & { mode: Mode }) {
  const ui = (messages as Messages["tools"]["edit-pdf-metadata"]).ui;
  const { common, locale } = useI18n();
  const t = common.pdfMeta;
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [fields, setFields] = useState<PdfMetadata | null>(null);
  const clientRef = useRef<WorkerClient<Methods> | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const ids = useId();

  useEffect(() => {
    const client = WorkerClient.isSupported() ? new WorkerClient<Methods>(() => new Worker(new URL("./pdf-metadata.worker.ts", import.meta.url), { type: "module", name: "pdf-metadata" })) : null;
    clientRef.current = client;
    return () => client?.dispose();
  }, []);
  const doneUrl = phase.kind === "done" ? phase.done.url : undefined;
  useEffect(() => {
    if (!doneUrl) return;
    return () => URL.revokeObjectURL(doneUrl);
  }, [doneUrl]);
  useEffect(() => {
    if (phase.kind === "done") headingRef.current?.focus();
  }, [phase.kind]);

  const pick = useCallback(
    async (f: File | undefined) => {
      if (!f) return;
      setFile(f);
      if (f.size === 0) return setPhase({ kind: "idle", error: "empty_file" });
      if (f.size > input.maxFileBytes) return setPhase({ kind: "idle", error: "file_too_large" });
      setPhase({ kind: "reading" });
      try {
        const report = await call(clientRef.current, "read", { buffer: await f.arrayBuffer() });
        setFields(report.fields);
        setPhase({ kind: "ready", report });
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

  async function run() {
    if (!file || phase.kind !== "ready") return;
    const report = phase.report;
    setPhase({ kind: "working", report });
    try {
      const buffer = await file.arrayBuffer();
      const r: { buffer: ArrayBuffer; report: MetadataReport; removed?: Done["removed"] } =
        mode === "edit" && fields ? await call(clientRef.current, "edit", { buffer, fields }) : await call(clientRef.current, "strip", { buffer });
      const blob = new Blob([r.buffer], { type: "application/pdf" });
      const name = sanitizeFileName(`${file.name.replace(/\.pdf$/i, "")}${ui.suffix}`, ".pdf", "document");
      setPhase({ kind: "done", done: { url: URL.createObjectURL(blob), name, size: blob.size, report: r.report, removed: r.removed } });
      recordRecent(slug);
    } catch (err) {
      setPhase({ kind: "idle", error: ToolError.from(err).code });
    }
  }

  function reset() {
    setFile(null);
    setFields(null);
    setPhase({ kind: "idle" });
  }

  const errorText = (code: ToolErrorCode) => format(common.errors[code], { size: formatBytes(input.maxFileBytes, locale), max: 1, min: 1, formats: "PDF", pixels: 0 });
  const dateText = (iso: string | null) => (iso ? new Date(iso).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }) : t.none);

  if (phase.kind === "done" && file) {
    const d = phase.done;
    return (
      <div className="card space-y-5 p-6 sm:p-8">
        <div className="flex items-start gap-3">
          <CircleCheck size={28} aria-hidden="true" className="text-success shrink-0" />
          <div className="min-w-0">
            <h2 ref={headingRef} tabIndex={-1} className="text-xl font-bold outline-none">
              {ui.resultTitle}
            </h2>
            <p className="text-muted mt-1 break-all" data-testid="result-summary">
              {d.name} · {formatBytes(file.size, locale)} → {formatBytes(d.size, locale)}
            </p>
            {d.removed && (
              <p className="mt-1 text-sm" data-testid="meta-removed">
                {format(t.removedSummary, { info: d.removed.infoEntries, xmp: d.removed.xmp, piece: d.removed.pieceInfo })}
              </p>
            )}
          </div>
        </div>
        <section>
          <h3 className="mb-2 text-sm font-semibold">{t.after}</h3>
          <MetadataTable report={d.report} t={t} dateText={dateText} testId="meta-after" />
        </section>
        <div className="flex flex-wrap gap-3">
          <a href={d.url} download={d.name} className="btn btn-primary" data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {common.actions.download}
          </a>
          <button type="button" className="btn btn-ghost" onClick={reset}>
            <RotateCcw size={18} aria-hidden="true" /> {common.actions.startOver}
          </button>
        </div>
      </div>
    );
  }

  const busy = phase.kind === "reading" || phase.kind === "working";
  const report = phase.kind === "ready" || phase.kind === "working" ? phase.report : null;
  return (
    <div className="space-y-5">
      <FileDropzone title={t.dropTitle} buttonLabel={t.addFile} hint={t.hint} accept=".pdf,application/pdf" multiple={false} compact={!!file} disabled={busy} onFiles={(f) => void pick(f[0])} />
      {file && (
        <p className="flex items-center gap-2 text-sm" data-testid="meta-file">
          <FileIcon size={16} aria-hidden="true" className="text-muted shrink-0" />
          <span className="min-w-0 truncate font-medium">{file.name}</span>
          <span className="text-muted shrink-0">{formatBytes(file.size, locale)}</span>
          {report && <span className="text-muted shrink-0">· {format(t.pages, { count: report.pageCount })}</span>}
        </p>
      )}
      {phase.kind === "idle" && phase.error && (
        <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid="meta-error">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{errorText(phase.error)}</span>
        </div>
      )}
      {phase.kind === "reading" && (
        <p role="status" className="text-muted flex items-center gap-2 text-sm">
          <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> {t.reading}
        </p>
      )}
      {report && (
        <div className="card space-y-5 p-4 sm:p-5">
          {mode === "remove" || !fields ? (
            <section>
              <h2 className="mb-2 text-sm font-semibold">{t.found}</h2>
              <MetadataTable report={report} t={t} dateText={dateText} testId="meta-before" />
            </section>
          ) : (
            <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
              <legend className="mb-2 text-sm font-semibold">{t.found}</legend>
              {TEXT_FIELDS.map((k) => (
                <div key={k} className={k === "title" || k === "subject" || k === "keywords" ? "sm:col-span-2" : undefined}>
                  <label htmlFor={`${ids}-${k}`} className="text-sm font-medium">
                    {t.fields[k]}
                  </label>
                  <input id={`${ids}-${k}`} className="input mt-1" value={fields[k]} onChange={(e) => setFields({ ...fields, [k]: e.target.value })} data-testid={`meta-${k}`} />
                </div>
              ))}
              {(["created", "modified"] as const).map((k) => (
                <div key={k}>
                  <label htmlFor={`${ids}-${k}`} className="text-sm font-medium">
                    {t.fields[k]}
                  </label>
                  <div className="mt-1 flex gap-2">
                    <input id={`${ids}-${k}`} type="datetime-local" className="input min-w-0 flex-1" value={toLocalInput(fields[k])} onChange={(e) => setFields({ ...fields, [k]: fromLocalInput(e.target.value) })} data-testid={`meta-${k}`} />
                    <button type="button" className="btn btn-secondary min-h-10 px-3 text-sm" onClick={() => setFields({ ...fields, [k]: new Date().toISOString() })}>
                      {t.now}
                    </button>
                  </div>
                </div>
              ))}
              <p className="text-muted text-xs sm:col-span-2">{t.editNote}</p>
              {report.otherKeys.length > 0 && <p className="text-muted text-xs sm:col-span-2">{format(t.otherKept, { keys: report.otherKeys.join(", ") })}</p>}
            </fieldset>
          )}
          {mode === "remove" && <p className="text-muted text-sm">{t.removeNote}</p>}
          <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={busy} data-testid="meta-run">
            {phase.kind === "working" ? <LoaderCircle size={18} aria-hidden="true" className="animate-spin" /> : null}
            {phase.kind === "working" ? t.working : ui.run}
          </button>
        </div>
      )}
    </div>
  );
}

function MetadataTable({ report, t, dateText, testId }: { report: MetadataReport; t: Messages["common"]["pdfMeta"]; dateText: (iso: string | null) => string; testId: string }) {
  const rows: [string, string][] = [
    ...TEXT_FIELDS.map((k): [string, string] => [t.fields[k], report.fields[k] || t.none]),
    [t.fields.created, dateText(report.fields.created)],
    [t.fields.modified, dateText(report.fields.modified)],
    [t.otherKeys, report.otherKeys.length ? report.otherKeys.join(", ") : t.none],
    [t.xmp, String(report.xmpCount)],
    [t.pieceInfo, String(report.pieceInfoCount)],
  ];
  return (
    <dl className="divide-border border-border divide-y rounded-lg border text-sm" data-testid={testId}>
      {rows.map(([k, v]) => (
        <div key={k} className="grid grid-cols-[minmax(0,11rem)_minmax(0,1fr)] gap-3 px-3 py-2">
          <dt className="text-muted">{k}</dt>
          <dd className="min-w-0 break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
