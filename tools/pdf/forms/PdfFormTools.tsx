"use client";

/**
 * Fill PDF forms, Flatten PDF forms, Extract PDF form data and Extract PDF
 * links. The file is read and written by pdf-lib in a worker on the device.
 */
import { CircleAlert, CircleCheck, Download, ExternalLink, FileIcon, LoaderCircle, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError, type ToolErrorCode } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import { WorkerClient } from "@/lib/workers/client";
import { writeCsv } from "@/tools/data/csv";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { formData, urlsInText, type FieldValue, type FormField, type FormReport, type PdfLink } from "./engine";
import type { PdfFormsWorkerMethods } from "./worker-api";

type Ui = Record<string, string> & { types?: Record<string, string>; kinds?: Record<string, string> };
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;
type Methods = PdfFormsWorkerMethods;

async function call<K extends keyof Methods>(client: WorkerClient<Methods> | null, method: K, payload: Methods[K]["payload"]): Promise<Methods[K]["result"]> {
  if (client) return client.call(method, payload, { transfer: [payload.buffer] });
  const run = await import("./run");
  return (run[method] as (p: Methods[K]["payload"]) => Promise<Methods[K]["result"]>)(payload);
}


function useObjectUrl() {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!url) return;
    return () => URL.revokeObjectURL(url);
  }, [url]);
  return [url, (blob: Blob | null) => setUrl(blob ? URL.createObjectURL(blob) : null)] as const;
}

function saveText(text: string, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type Client = WorkerClient<Methods> | null;
const readForm = (client: Client, buffer: ArrayBuffer) => call(client, "read", { buffer });

/** Shared file picking: one PDF, read once by `read` (a module-level function) with the forms worker. */
function usePdfPick<R>(slug: string, input: FileInputSpec, read: (client: Client, buffer: ArrayBuffer) => Promise<R>) {
  const clientRef = useRef<Client>(null);
  useEffect(() => {
    const client = WorkerClient.isSupported() ? new WorkerClient<Methods>(() => new Worker(new URL("./pdf-forms.worker.ts", import.meta.url), { type: "module", name: "pdf-forms" })) : null;
    clientRef.current = client;
    return () => client?.dispose();
  }, []);
  const [file, setFile] = useState<File | null>(null);
  const [state, setState] = useState<{ kind: "idle"; error?: ToolErrorCode } | { kind: "reading" } | { kind: "ready"; data: R }>({ kind: "idle" });
  const pick = useCallback(
    async (f: File | undefined) => {
      if (!f) return;
      setFile(f);
      if (f.size === 0) return setState({ kind: "idle", error: "empty_file" });
      if (f.size > input.maxFileBytes) return setState({ kind: "idle", error: "file_too_large" });
      setState({ kind: "reading" });
      try {
        setState({ kind: "ready", data: await read(clientRef.current, await f.arrayBuffer()) });
        recordRecent(slug);
      } catch (err) {
        setState({ kind: "idle", error: ToolError.from(err).code });
      }
    },
    [input.maxFileBytes, read, slug],
  );
  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed[0]) queueMicrotask(() => void pick(handed[0]));
  }, [slug, pick]);
  const reset = () => {
    setFile(null);
    setState({ kind: "idle" });
  };
  return { file, state, pick, reset, clientRef };
}

function PickArea({ ui, file, state, onFiles, extra }: { ui: Ui; file: File | null; state: { kind: string; error?: ToolErrorCode }; onFiles: (f: File | undefined) => void; extra?: string }) {
  const { common, locale } = useI18n();
  const errorText = (code: ToolErrorCode) => format(common.errors[code], { size: formatBytes(200 * 1024 * 1024, locale), max: 1, min: 1, formats: "PDF", pixels: 0 });
  return (
    <>
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} hint={ui.hint!} accept=".pdf,application/pdf" multiple={false} compact={!!file} disabled={state.kind === "reading"} onFiles={(f) => onFiles(f[0])} />
      {file && (
        <p className="flex items-center gap-2 text-sm" data-testid="pf-file">
          <FileIcon size={16} aria-hidden="true" className="text-muted shrink-0" />
          <span className="min-w-0 truncate font-medium">{file.name}</span>
          <span className="text-muted shrink-0">{formatBytes(file.size, locale)}</span>
          {extra && <span className="text-muted shrink-0">· {extra}</span>}
        </p>
      )}
      {state.kind === "idle" && state.error && (
        <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid="pf-error">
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

function Done({ ui, title, summary, url, name, onReset, children }: { ui: Ui; title: string; summary: string; url: string; name: string; onReset: () => void; children?: React.ReactNode }) {
  const { common } = useI18n();
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div className="card space-y-4 p-6 sm:p-8">
      <div className="flex items-start gap-3">
        <CircleCheck size={28} aria-hidden="true" className="text-success shrink-0" />
        <div className="min-w-0">
          <h2 ref={ref} tabIndex={-1} className="text-xl font-bold outline-none">
            {title}
          </h2>
          <p className="text-muted mt-1 break-all" data-testid="result-summary">
            {summary}
          </p>
        </div>
      </div>
      {children}
      <div className="flex flex-wrap gap-3">
        <a href={url} download={name} className="btn btn-primary" data-testid="download-link">
          <Download size={18} aria-hidden="true" /> {common.actions.download}
        </a>
        <button type="button" className="btn btn-ghost" onClick={onReset}>
          <RotateCcw size={18} aria-hidden="true" /> {ui.another}
        </button>
      </div>
    </div>
  );
}

const outName = (file: File, suffix: string) => sanitizeFileName(`${file.name.replace(/\.pdf$/i, "")}${suffix}`, ".pdf", "document");

function FieldInput({ f, value, onChange, ui }: { f: FormField; value: FieldValue; onChange: (v: FieldValue) => void; ui: Ui }) {
  const id = useId();
  const label = (
    <span className="flex flex-wrap items-baseline gap-x-2">
      <span className="font-medium break-all">{f.name}</span>
      <span className="text-muted text-xs">
        {ui.types![f.type]}
        {f.page ? ` · ${format(ui.onPage!, { page: f.page })}` : ""}
        {f.required ? ` · ${ui.required}` : ""}
        {f.readOnly ? ` · ${ui.readOnly}` : ""}
      </span>
    </span>
  );
  const common = { id, disabled: f.readOnly, "data-testid": `pf-field-${f.name}` };
  if (f.type === "checkbox")
    return (
      <label className="flex min-h-10 items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={value === true} onChange={(e) => onChange(e.target.checked)} {...common} />
        {label}
      </label>
    );
  return (
    <div className="text-sm">
      <label htmlFor={id}>{label}</label>
      {f.type === "text" ? (
        f.multiline ? (
          <textarea className="input mt-1 min-h-20 w-full py-2" value={String(value)} maxLength={f.maxLength ?? undefined} onChange={(e) => onChange(e.target.value)} {...common} />
        ) : (
          <input className="input mt-1 w-full" value={String(value)} maxLength={f.maxLength ?? undefined} onChange={(e) => onChange(e.target.value)} {...common} />
        )
      ) : f.type === "radio" || f.type === "dropdown" ? (
        <select className="input mt-1 w-full" value={String(value)} onChange={(e) => onChange(e.target.value)} {...common}>
          <option value="">{ui.noChoice}</option>
          {f.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      ) : f.type === "list" ? (
        <select className="input mt-1 h-auto w-full py-1" multiple={f.multiSelect} size={Math.min(6, Math.max(2, f.options.length))} value={f.multiSelect ? (value as string[]) : ((value as string[])[0] ?? "")} onChange={(e) => onChange(Array.from(e.target.selectedOptions, (o) => o.value))} {...common}>
          {f.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      ) : (
        <p className="text-muted mt-1 text-xs">{ui.notFillable}</p>
      )}
    </div>
  );
}

export function FillPdfFormTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const { file, state, pick, reset, clientRef } = usePdfPick<FormReport>(slug, input, readForm);
  const [values, setValues] = useState<Record<string, FieldValue>>({});
  const [flatten, setFlatten] = useState(false);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState<string[]>([]);
  const [result, setResult] = useState<Methods["fill"]["result"] | null>(null);
  const [runError, setRunError] = useState<ToolErrorCode | null>(null);
  const [url, setBlob] = useObjectUrl();
  const { common } = useI18n();
  const report = state.kind === "ready" ? state.data : null;
  const [seen, setSeen] = useState<FormReport | null>(null);
  if (report !== seen) {
    setSeen(report);
    setValues(report ? Object.fromEntries(report.fields.map((f) => [f.name, f.value])) : {});
    setResult(null);
    setBlocked([]);
  }

  async function run() {
    if (!file || !report) return;
    setBusy(true);
    setBlocked([]);
    setRunError(null);
    try {
      const changed = Object.fromEntries(Object.entries(values).filter(([k, v]) => JSON.stringify(report.fields.find((f) => f.name === k)?.value) !== JSON.stringify(v)));
      const r = await call(clientRef.current, "fill", { buffer: await file.arrayBuffer(), values: changed, flatten });
      if (r.blocked) setBlocked(r.blocked);
      else {
        setBlob(new Blob([r.buffer], { type: "application/pdf" }));
        setResult(r);
      }
    } catch (err) {
      setRunError(ToolError.from(err).code);
    } finally {
      setBusy(false);
    }
  }
  const doReset = () => {
    reset();
    setBlob(null);
    setResult(null);
  };

  if (result && url && file)
    return (
      <Done ui={ui} title={ui.resultTitle!} summary={`${outName(file, ui.suffix!)} · ${format(ui.filledSummary!, { n: result.filled })}${result.flattened ? ` · ${ui.flattenedShort}` : ""}`} url={url} name={outName(file, ui.suffix!)} onReset={doReset}>
        {result.viewerDrawn.length > 0 && <p className="text-sm" data-testid="pf-viewer-drawn">{format(ui.viewerDrawn!, { fields: result.viewerDrawn.join(", ") })}</p>}
        {result.skipped.length > 0 && <p className="text-muted text-sm">{format(ui.skipped!, { fields: result.skipped.join(", ") })}</p>}
      </Done>
    );

  const fillable = report?.fields.filter((f) => f.type !== "button" && f.type !== "signature") ?? [];
  return (
    <div className="space-y-5">
      <PickArea ui={ui} file={file} state={state} onFiles={(f) => void pick(f)} extra={report ? format(ui.fieldCount!, { n: fillable.length }) : undefined} />
      {report && fillable.length === 0 && (
        <p className="card p-4 text-sm" data-testid="pf-no-fields">
          {ui.noFields}
        </p>
      )}
      {report && fillable.length > 0 && (
        <div className="card space-y-4 p-4 sm:p-5">
          {report.hadXfa && <p className="text-muted text-xs">{ui.xfa}</p>}
          <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2">
            <legend className="sr-only">{ui.fields}</legend>
            {fillable.map((f) => (
              <FieldInput key={f.name} f={f} ui={ui} value={values[f.name] ?? ""} onChange={(v) => setValues((x) => ({ ...x, [f.name]: v }))} />
            ))}
          </fieldset>
          <label className="flex min-h-10 items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={flatten} onChange={(e) => setFlatten(e.target.checked)} data-testid="pf-flatten" />
            {ui.flattenToo}
          </label>
          {blocked.length > 0 && (
            <p role="alert" className="text-danger text-sm" data-testid="pf-blocked">
              {format(ui.blocked!, { fields: blocked.join(", ") })}
            </p>
          )}
          {runError && (
            <p role="alert" className="text-danger text-sm">
              {common.errors[runError]}
            </p>
          )}
          <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={busy} data-testid="pf-run">
            {busy && <LoaderCircle size={18} aria-hidden="true" className="animate-spin" />} {ui.run}
          </button>
          <p className="text-muted text-xs">{ui.note}</p>
        </div>
      )}
    </div>
  );
}

export function FlattenPdfFormTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const { file, state, pick, reset, clientRef } = usePdfPick<FormReport>(slug, input, readForm);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Methods["flatten"]["result"] | null>(null);
  const [error, setError] = useState<ToolErrorCode | null>(null);
  const [url, setBlob] = useObjectUrl();
  const { common } = useI18n();
  const report = state.kind === "ready" ? state.data : null;

  async function run() {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const r = await call(clientRef.current, "flatten", { buffer: await file.arrayBuffer() });
      setBlob(new Blob([r.buffer], { type: "application/pdf" }));
      setResult(r);
    } catch (err) {
      setError(ToolError.from(err).code);
    } finally {
      setBusy(false);
    }
  }
  if (result && url && file)
    return (
      <Done
        ui={ui}
        title={ui.resultTitle!}
        summary={`${outName(file, ui.suffix!)} · ${format(ui.flattenedSummary!, { n: result.flattened })}`}
        url={url}
        name={outName(file, ui.suffix!)}
        onReset={() => {
          reset();
          setResult(null);
          setBlob(null);
        }}
      >
        {result.keptAppearance > 0 && <p className="text-muted text-sm">{format(ui.keptAppearance!, { n: result.keptAppearance })}</p>}
      </Done>
    );
  return (
    <div className="space-y-5">
      <PickArea ui={ui} file={file} state={state} onFiles={(f) => void pick(f)} extra={report ? format(ui.fieldCount!, { n: report.fields.length }) : undefined} />
      {report && report.fields.length === 0 && (
        <p className="card p-4 text-sm" data-testid="pf-no-fields">
          {ui.noFields}
        </p>
      )}
      {report && report.fields.length > 0 && (
        <div className="card space-y-3 p-4 sm:p-5">
          <ul className="text-muted max-h-48 list-inside list-disc overflow-auto text-sm" tabIndex={0} role="region" aria-label={ui.fields} data-testid="pf-field-list">
            {report.fields.map((f) => (
              <li key={f.name}>
                <span className="text-[var(--color-text)]">{f.name}</span> · {ui.types![f.type]}
              </li>
            ))}
          </ul>
          <p className="text-sm">{ui.flattenNote}</p>
          {error && (
            <p role="alert" className="text-danger text-sm">
              {common.errors[error]}
            </p>
          )}
          <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={busy} data-testid="pf-run">
            {busy && <LoaderCircle size={18} aria-hidden="true" className="animate-spin" />} {ui.run}
          </button>
        </div>
      )}
    </div>
  );
}

const display = (v: FieldValue | null, ui: Ui) => (v === null ? "—" : typeof v === "boolean" ? (v ? ui.yes! : ui.no!) : Array.isArray(v) ? v.join(", ") : v);

export function ExtractPdfFormDataTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const { file, state, pick } = usePdfPick<FormReport>(slug, input, readForm);
  const report = state.kind === "ready" ? state.data : null;
  const fields = report?.fields.filter((f) => f.type !== "button" && f.type !== "signature") ?? [];
  const json = JSON.stringify(formData(fields), null, 2);
  const csv = () => writeCsv([[ui.colName!, ui.colType!, ui.colValue!, ui.colPage!], ...fields.map((f) => [f.name, f.type, Array.isArray(f.value) ? f.value.join("; ") : String(f.value), f.page ? String(f.page) : ""])], { delimiter: ",", protectFormulas: true });
  const base = file ? file.name.replace(/\.pdf$/i, "") : "form";
  return (
    <div className="space-y-5">
      <PickArea ui={ui} file={file} state={state} onFiles={(f) => void pick(f)} extra={report ? format(ui.fieldCount!, { n: fields.length }) : undefined} />
      {report && fields.length === 0 && (
        <p className="card p-4 text-sm" data-testid="pf-no-fields">
          {ui.noFields}
        </p>
      )}
      {report && fields.length > 0 && (
        <div className="card space-y-3 p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold">{ui.fields}</h2>
            <span className="ml-auto flex flex-wrap gap-2">
              <CopyButton text={json} />
              <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => saveText(json + "\n", sanitizeFileName(`${base}-form-data`, ".json", "form-data"), "application/json")} data-testid="download-link">
                <Download size={16} aria-hidden="true" /> JSON
              </button>
              <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => saveText("﻿" + csv(), sanitizeFileName(`${base}-form-data`, ".csv", "form-data"), "text/csv;charset=utf-8")} data-testid="pf-csv">
                <Download size={16} aria-hidden="true" /> CSV
              </button>
            </span>
          </div>
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={ui.fields}>
            <table className="w-full text-left text-sm" data-testid="pf-table">
              <thead className="text-muted text-xs">
                <tr>
                  <th className="py-1 pr-3 font-medium">{ui.colName}</th>
                  <th className="py-1 pr-3 font-medium">{ui.colType}</th>
                  <th className="py-1 pr-3 font-medium">{ui.colValue}</th>
                  <th className="py-1 font-medium">{ui.colPage}</th>
                </tr>
              </thead>
              <tbody>
                {fields.map((f) => (
                  <tr key={f.name} className="border-t border-[var(--color-border)]">
                    <td className="py-1.5 pr-3 font-mono text-xs break-all">{f.name}</td>
                    <td className="py-1.5 pr-3">{ui.types![f.type]}</td>
                    <td className="py-1.5 pr-3 break-words whitespace-pre-wrap">{display(f.value === "" ? null : f.value, ui)}</td>
                    <td className="py-1.5">{f.page ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {report.hadXfa && <p className="text-muted text-xs">{ui.xfa}</p>}
        </div>
      )}
    </div>
  );
}

type FoundLink = PdfLink & { source: "link" | "text" };

/** Link annotations from the worker, plus addresses written in the page text (PDF.js). */
async function readLinks(client: Client, buffer: ArrayBuffer): Promise<{ pageCount: number; links: FoundLink[]; textError: boolean }> {
  const copy = buffer.slice(0);
  const r = await call(client, "links", { buffer });
  const links: FoundLink[] = r.links.map((l) => ({ ...l, source: "link" }));
  let textError = false;
  try {
    const { PdfJsDocument } = await import("@/tools/pdf/shared/pdfjs-document");
    const doc = await PdfJsDocument.open(copy);
    try {
      for (let i = 0; i < doc.pageCount; i++) {
        const text = (await doc.text(i)) ?? "";
        for (const u of urlsInText(text)) links.push({ page: i + 1, kind: "uri", target: u, source: "text" });
      }
    } finally {
      await doc.destroy();
    }
  } catch {
    textError = true;
  }
  return { pageCount: r.pageCount, links, textError };
}

export function ExtractPdfLinksTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const [scanText, setScanText] = useState(true);
  const [unique, setUnique] = useState(true);
  const { file, state, pick } = usePdfPick(slug, input, readLinks);
  const data = state.kind === "ready" ? state.data : null;
  let shown = (data?.links ?? []).filter((l) => scanText || l.source === "link");
  if (unique) {
    const seen = new Set<string>();
    shown = shown.filter((l) => {
      const key = `${l.kind}|${l.target.replace(/\/$/, "")}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  const web = shown.filter((l) => l.kind === "uri");
  const listText = shown.map((l) => (l.kind === "page" ? format(ui.toPage!, { page: l.target }) : l.target)).join("\n");
  const base = file ? file.name.replace(/\.pdf$/i, "") : "links";
  const csv = () => writeCsv([[ui.colPage!, ui.colKind!, ui.colTarget!, ui.colSource!], ...shown.map((l) => [String(l.page), ui.kinds![l.kind]!, l.target, l.source === "link" ? ui.sourceLink! : ui.sourceText!])], { delimiter: ",", protectFormulas: true });
  return (
    <div className="space-y-5">
      <PickArea ui={ui} file={file} state={state} onFiles={(f) => void pick(f)} extra={data ? format(ui.pages!, { n: data.pageCount }) : undefined} />
      {data && (
        <div className="card space-y-3 p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <label className="flex min-h-10 items-center gap-2">
              <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={scanText} onChange={(e) => setScanText(e.target.checked)} data-testid="pf-scan-text" />
              {ui.scanText}
            </label>
            <label className="flex min-h-10 items-center gap-2">
              <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={unique} onChange={(e) => setUnique(e.target.checked)} data-testid="pf-unique" />
              {ui.unique}
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold" data-testid="pf-link-count">
              {format(ui.found!, { n: shown.length, web: web.length })}
            </h2>
            {shown.length > 0 && (
              <span className="ml-auto flex flex-wrap gap-2">
                <CopyButton text={listText} />
                <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => saveText("﻿" + csv(), sanitizeFileName(`${base}-links`, ".csv", "links"), "text/csv;charset=utf-8")} data-testid="download-link">
                  <Download size={16} aria-hidden="true" /> CSV
                </button>
              </span>
            )}
          </div>
          {shown.length === 0 ? (
            <p className="text-muted text-sm" data-testid="pf-no-links">
              {ui.noLinks}
            </p>
          ) : (
            <div className="max-h-[28rem] overflow-auto" tabIndex={0} role="region" aria-label={ui.colTarget}>
              <table className="w-full text-left text-sm" data-testid="pf-links">
                <thead className="text-muted text-xs">
                  <tr>
                    <th className="py-1 pr-3 font-medium">{ui.colPage}</th>
                    <th className="py-1 pr-3 font-medium">{ui.colKind}</th>
                    <th className="py-1 font-medium">{ui.colTarget}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((l, i) => (
                    <tr key={i} className="border-t border-[var(--color-border)]">
                      <td className="py-1.5 pr-3">{l.page}</td>
                      <td className="py-1.5 pr-3 whitespace-nowrap">
                        {ui.kinds![l.kind]}
                        {l.source === "text" && <span className="text-muted"> · {ui.sourceText}</span>}
                      </td>
                      <td className="py-1.5 font-mono text-xs break-all">
                        {l.kind === "page" ? (
                          format(ui.toPage!, { page: l.target })
                        ) : /^https?:\/\//i.test(l.target) ? (
                          <a href={l.target} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 underline">
                            {l.target} <ExternalLink size={12} aria-hidden="true" />
                          </a>
                        ) : (
                          l.target
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data.textError && <p className="text-muted text-xs">{ui.textError}</p>}
          <p className="text-muted text-xs">{ui.note}</p>
        </div>
      )}
    </div>
  );
}
