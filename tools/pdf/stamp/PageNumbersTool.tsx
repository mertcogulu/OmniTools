"use client";

/** Add PDF page numbers: position, format, start, size and colour; a preview of the result. */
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
import { PdfJsDocument } from "@/tools/pdf/shared/pdfjs-document";
import type { ToolUiProps } from "@/tools/types";
import { DEFAULT_PAGE_NUMBERS, pageLabel, winAnsiUnsupported, type HAlign, type PageNumberOptions, type VAlign } from "./page-numbers";
import type { StampWorkerMethods } from "./worker-api";

type Methods = StampWorkerMethods;
async function call<K extends keyof Methods>(client: WorkerClient<Methods> | null, method: K, payload: Methods[K]["payload"]): Promise<Methods[K]["result"]> {
  if (client) return client.call(method, payload, { transfer: [payload.buffer] });
  const run = await import("./run");
  return (run[method] as (p: Methods[K]["payload"]) => Promise<Methods[K]["result"]>)(payload);
}

const TEMPLATES = ["{n}", "{n} / {total}", "- {n} -", "Page {n} of {total}"] as const;
const POSITIONS: [VAlign, HAlign][] = [
  ["top", "left"],
  ["top", "center"],
  ["top", "right"],
  ["bottom", "left"],
  ["bottom", "center"],
  ["bottom", "right"],
];
const SIZES = [8, 9, 10, 11, 12, 14, 16, 20, 24];
const MARGINS: [string, number][] = [
  ["small", 18],
  ["medium", 28],
  ["large", 48],
];

type Done = { url: string; name: string; size: number; numbered: number; preview: string | null };
type Phase = { kind: "idle"; error?: ToolErrorCode } | { kind: "reading" } | { kind: "ready"; pageCount: number } | { kind: "working"; pageCount: number } | { kind: "done"; pageCount: number; done: Done };

export function PageNumbersTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as Messages["tools"]["add-pdf-page-numbers"]).ui;
  const { common, locale } = useI18n();
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [o, setO] = useState<PageNumberOptions>(DEFAULT_PAGE_NUMBERS);
  const [custom, setCustom] = useState(false);
  const clientRef = useRef<WorkerClient<Methods> | null>(null);
  // The PDF.js document behind the preview; it owns the preview image URL.
  const previewDoc = useRef<PdfJsDocument | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const id = useId();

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
        const info = await call(clientRef.current, "inspect", { buffer: await f.arrayBuffer() });
        setO((v) => ({ ...v, fromPage: Math.min(v.fromPage, info.pageCount) }));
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
  const bad = winAnsiUnsupported(o.template);
  const templateError = !o.template.includes("{n}") ? ui.needsN : bad.length ? format(ui.unsupportedChars, { chars: bad.join(" ") }) : null;
  const total = o.startAt + Math.max(0, pageCount - o.fromPage);
  const example = templateError ? "" : pageLabel(o.template, o.startAt, total);

  async function run() {
    if (!file || phase.kind !== "ready" || templateError) return;
    setPhase({ kind: "working", pageCount });
    try {
      const r = await call(clientRef.current, "number", { buffer: await file.arrayBuffer(), options: o });
      const blob = new Blob([r.buffer], { type: "application/pdf" });
      let preview: string | null = null;
      try {
        void previewDoc.current?.destroy();
        previewDoc.current = await PdfJsDocument.open(r.buffer);
        preview = (await previewDoc.current.render(o.fromPage - 1, 480))?.url ?? null;
      } catch {
        preview = null;
      }
      const name = sanitizeFileName(`${file.name.replace(/\.pdf$/i, "")}${ui.suffix}`, ".pdf", "document");
      setPhase({ kind: "done", pageCount, done: { url: URL.createObjectURL(blob), name, size: blob.size, numbered: r.numbered, preview } });
      recordRecent(slug);
    } catch (err) {
      setPhase({ kind: "idle", error: ToolError.from(err).code });
    }
  }

  const errorText = (code: ToolErrorCode) => format(common.errors[code], { size: formatBytes(input.maxFileBytes, locale), max: 1, min: 1, formats: "PDF", pixels: 0 });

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
              {d.name} · {format(ui.numberedSummary, { count: d.numbered, total: phase.pageCount })} · {formatBytes(d.size, locale)}
            </p>
          </div>
        </div>
        {d.preview && (
          // eslint-disable-next-line @next/next/no-img-element -- local blob: preview rendered from the new PDF
          <img src={d.preview} alt={format(ui.previewAlt, { page: o.fromPage })} className="border-border mx-auto max-h-96 w-auto rounded-md border shadow-sm" data-testid="number-preview" />
        )}
        <div className="flex flex-wrap gap-3">
          <a href={d.url} download={d.name} className="btn btn-primary" data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {common.actions.download}
          </a>
          <button type="button" className="btn btn-secondary" onClick={() => setPhase({ kind: "ready", pageCount: phase.pageCount })}>
            {ui.changeSettings}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setFile(null);
              setPhase({ kind: "idle" });
            }}
          >
            <RotateCcw size={18} aria-hidden="true" /> {common.actions.startOver}
          </button>
        </div>
      </div>
    );
  }

  const busy = phase.kind === "reading" || phase.kind === "working";
  return (
    <div className="space-y-5">
      <FileDropzone title={common.pdfMeta.dropTitle} buttonLabel={common.pdfMeta.addFile} hint={common.pdfMeta.hint} accept=".pdf,application/pdf" multiple={false} compact={!!file} disabled={busy} onFiles={(f) => void pick(f[0])} />
      {file && (
        <p className="flex items-center gap-2 text-sm" data-testid="number-file">
          <FileIcon size={16} aria-hidden="true" className="text-muted shrink-0" />
          <span className="min-w-0 truncate font-medium">{file.name}</span>
          <span className="text-muted shrink-0">{formatBytes(file.size, locale)}</span>
          {pageCount > 0 && <span className="text-muted shrink-0">· {format(common.pdfMeta.pages, { count: pageCount })}</span>}
        </p>
      )}
      {phase.kind === "idle" && phase.error && (
        <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid="number-error">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{errorText(phase.error)}</span>
        </div>
      )}
      {phase.kind === "reading" && (
        <p role="status" className="text-muted flex items-center gap-2 text-sm">
          <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> {common.pdfMeta.reading}
        </p>
      )}
      {pageCount > 0 && (
        <fieldset disabled={busy} className="card grid gap-5 p-4 sm:grid-cols-2 sm:p-5">
          <div>
            <p id={`${id}-pos`} className="mb-2 text-sm font-semibold">
              {ui.position}
            </p>
            <div role="radiogroup" aria-labelledby={`${id}-pos`} className="border-border grid aspect-[3/4] w-40 grid-cols-3 grid-rows-[auto_1fr_auto] gap-1 rounded-lg border p-2">
              {POSITIONS.map(([v, h], i) => {
                const checked = o.vertical === v && o.horizontal === h;
                return (
                  <label key={`${v}-${h}`} className={`has-[:focus-visible]:ring-accent relative flex cursor-pointer items-center justify-center rounded-md p-2 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-offset-2 ${i >= 3 ? "row-start-3" : ""} ${checked ? "bg-accent text-white" : "bg-surface-2 hover:bg-surface-3"}`}>
                    <input type="radio" name={`${id}-position`} className="sr-only" checked={checked} onChange={() => setO({ ...o, vertical: v, horizontal: h })} aria-label={ui.positions[`${v}-${h}`]} />
                    <span aria-hidden="true" className="pointer-events-none text-xs font-semibold">
                      1
                    </span>
                  </label>
                );
              })}
            </div>
            <p className="text-muted mt-1.5 text-xs" data-testid="number-position">
              {ui.positions[`${o.vertical}-${o.horizontal}`]}
            </p>
            {o.horizontal !== "center" && (
              <label className="mt-3 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={o.mirror} onChange={(e) => setO({ ...o, mirror: e.target.checked })} className="accent-[var(--color-accent)] size-4" />
                {ui.mirror}
              </label>
            )}
          </div>
          <div className="space-y-4">
            <div>
              <label htmlFor={`${id}-tpl`} className="text-sm font-semibold">
                {ui.format}
              </label>
              <select
                id={`${id}-tpl`}
                className="input mt-1"
                value={custom ? "custom" : o.template}
                onChange={(e) => {
                  if (e.target.value === "custom") setCustom(true);
                  else {
                    setCustom(false);
                    setO({ ...o, template: e.target.value });
                  }
                }}
                data-testid="number-format"
              >
                {TEMPLATES.map((t) => (
                  <option key={t} value={t}>
                    {pageLabel(t, 1, 9)}
                  </option>
                ))}
                <option value="custom">{ui.custom}</option>
              </select>
              {custom && (
                <>
                  <input className="input mt-2" value={o.template} onChange={(e) => setO({ ...o, template: e.target.value })} aria-label={ui.customLabel} aria-describedby={`${id}-tplhint`} maxLength={60} data-testid="number-template" />
                  <p id={`${id}-tplhint`} className="text-muted mt-1 text-xs">
                    {ui.customHint}
                  </p>
                </>
              )}
              {templateError ? (
                <p role="alert" className="text-danger mt-1 text-sm" data-testid="number-template-error">
                  {templateError}
                </p>
              ) : (
                <p className="text-muted mt-1 text-xs" data-testid="number-example">
                  {format(ui.example, { text: example })}
                </p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <NumberInput label={ui.fromPage} value={o.fromPage} min={1} max={pageCount} onChange={(v) => setO({ ...o, fromPage: v })} testId="number-from" />
              <NumberInput label={ui.startAt} value={o.startAt} min={0} max={99999} onChange={(v) => setO({ ...o, startAt: v })} testId="number-start" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor={`${id}-size`} className="text-sm font-semibold">
                  {ui.size}
                </label>
                <select id={`${id}-size`} className="input mt-1" value={o.size} onChange={(e) => setO({ ...o, size: Number(e.target.value) })}>
                  {SIZES.map((s) => (
                    <option key={s} value={s}>
                      {s} pt
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor={`${id}-margin`} className="text-sm font-semibold">
                  {ui.margin}
                </label>
                <select id={`${id}-margin`} className="input mt-1" value={o.margin} onChange={(e) => setO({ ...o, margin: Number(e.target.value) })}>
                  {MARGINS.map(([k, m]) => (
                    <option key={k} value={m}>
                      {ui.margins[k as "small" | "medium" | "large"]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <input id={`${id}-color`} type="color" value={o.color} onChange={(e) => setO({ ...o, color: e.target.value })} className="border-border h-10 w-14 cursor-pointer rounded-lg border bg-transparent" />
              <label htmlFor={`${id}-color`} className="text-sm">
                {ui.color} <span className="text-muted font-mono text-xs">{o.color}</span>
              </label>
            </div>
          </div>
          <div className="sm:col-span-2">
            <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={busy || !!templateError} data-testid="number-run">
              {phase.kind === "working" && <LoaderCircle size={18} aria-hidden="true" className="animate-spin" />}
              {phase.kind === "working" ? common.pdfMeta.working : ui.run}
            </button>
          </div>
        </fieldset>
      )}
    </div>
  );
}

function NumberInput({ label, value, min, max, onChange, testId }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void; testId: string }) {
  const id = useId();
  const [text, setText] = useState(String(value));
  const [last, setLast] = useState(value);
  // Follow outside changes (a new file can lower the maximum) without fighting the user's typing.
  if (value !== last) {
    setLast(value);
    setText(String(value));
  }
  return (
    <div>
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        className="input mt-1"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value !== "" && Number.isInteger(n) && n >= min && n <= max) {
            setLast(n);
            onChange(n);
          }
        }}
        onBlur={() => setText(String(value))}
        data-testid={testId}
      />
    </div>
  );
}
