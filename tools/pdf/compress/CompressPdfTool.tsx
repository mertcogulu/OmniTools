"use client";

/** Compress PDF: pick a level, compress in a worker with progress and cancel, then compare sizes and download. */
import { CircleAlert, CircleCheck, Download, FileIcon, Info, LoaderCircle, RotateCcw } from "lucide-react";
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
import type { CompressLevel } from "./compress";
import type { CompressWorkerMethods } from "./worker-api";

type Result = CompressWorkerMethods["compress"]["result"] & { url: string | null; name: string };
type Phase = { kind: "idle"; error?: ToolErrorCode } | { kind: "working"; done: number; total: number } | { kind: "done"; result: Result };
const LEVEL_KEYS: CompressLevel[] = ["light", "balanced", "strong"];

export function CompressPdfTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as Messages["tools"]["compress-pdf"]).ui;
  const { common, locale } = useI18n();
  const id = useId();
  const [file, setFile] = useState<File | null>(null);
  const [level, setLevel] = useState<CompressLevel>("balanced");
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const clientRef = useRef<WorkerClient<CompressWorkerMethods> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const client = WorkerClient.isSupported() ? new WorkerClient<CompressWorkerMethods>(() => new Worker(new URL("./compress.worker.ts", import.meta.url), { type: "module", name: "pdf-compress" })) : null;
    clientRef.current = client;
    return () => client?.dispose();
  }, []);
  const result = phase.kind === "done" ? phase.result : null;
  useEffect(() => {
    if (!result) return;
    headingRef.current?.focus();
    return () => {
      if (result.url) URL.revokeObjectURL(result.url);
    };
  }, [result]);

  const pick = useCallback(
    (f: File | undefined) => {
      if (!f) return;
      setFile(f);
      if (f.size === 0) return setPhase({ kind: "idle", error: "empty_file" });
      if (f.size > input.maxFileBytes) return setPhase({ kind: "idle", error: "file_too_large" });
      setPhase({ kind: "idle" });
    },
    [input.maxFileBytes],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => pick(handed));
  }, [slug, pick]);

  async function compress() {
    if (!file) return;
    const abort = new AbortController();
    abortRef.current = abort;
    setPhase({ kind: "working", done: 0, total: 0 });
    const onProgress = (done: number, total: number) => setPhase({ kind: "working", done, total });
    try {
      const payload = { buffer: await file.arrayBuffer(), level };
      const r = clientRef.current
        ? await clientRef.current.call("compress", payload, { transfer: [payload.buffer], onProgress, signal: abort.signal })
        : await (await import("./run")).compress(payload, onProgress, abort.signal);
      const name = sanitizeFileName(`${file.name.replace(/\.pdf$/i, "")}${ui.suffix}`, ".pdf", "document");
      setPhase({ kind: "done", result: { ...r, name, url: r.unchanged ? null : URL.createObjectURL(new Blob([r.buffer], { type: "application/pdf" })) } });
      recordRecent(slug);
    } catch (err) {
      const code = ToolError.from(err).code;
      setPhase({ kind: "idle", error: code === "aborted" ? undefined : code });
    } finally {
      abortRef.current = null;
    }
  }

  const errorText = (code: ToolErrorCode) => format(common.errors[code], { size: formatBytes(input.maxFileBytes, locale), max: 1, min: 1, formats: "PDF", pixels: 0 });
  const working = phase.kind === "working";

  if (result) {
    const percent = Math.max(0, Math.round((1 - result.after / result.before) * 100));
    return (
      <div className="card space-y-5 p-6 sm:p-8">
        <div className="flex items-start gap-3">
          {result.unchanged ? <Info size={28} aria-hidden="true" className="text-muted shrink-0" /> : <CircleCheck size={28} aria-hidden="true" className="text-success shrink-0" />}
          <div className="min-w-0">
            <h2 ref={headingRef} tabIndex={-1} className="text-xl font-bold outline-none">
              {result.unchanged ? ui.unchangedTitle : ui.resultTitle}
            </h2>
            {result.unchanged ? (
              <p className="text-muted mt-1" data-testid="compress-unchanged">
                {ui.unchangedText}
              </p>
            ) : (
              <>
                <p className="mt-1 text-lg font-semibold tabular-nums" data-testid="compress-saved">
                  {format(ui.saved, { before: formatBytes(result.before, locale), after: formatBytes(result.after, locale), percent })}
                </p>
                <p className="text-muted break-all text-sm" data-testid="compress-images">
                  {result.name} · {result.images ? format(ui.imagesLine, { count: result.recompressed, total: result.images }) : ui.noImages}
                </p>
              </>
            )}
          </div>
        </div>
        {!result.unchanged && (
          <div className="bg-surface-2 h-3 overflow-hidden rounded-full" aria-hidden="true">
            <div className="bg-accent h-full rounded-full" style={{ width: `${100 - percent}%` }} />
          </div>
        )}
        <div className="flex flex-wrap gap-3">
          {result.url && (
            <a href={result.url} download={result.name} className="btn btn-primary" data-testid="download-link">
              <Download size={18} aria-hidden="true" /> {common.actions.download}
            </a>
          )}
          <button type="button" className={result.unchanged ? "btn btn-primary" : "btn btn-secondary"} onClick={() => setPhase({ kind: "idle" })} data-testid="compress-again">
            {ui.tryAgain}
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

  return (
    <div className="space-y-5">
      <FileDropzone title={common.pdfMeta.dropTitle} buttonLabel={common.pdfMeta.addFile} hint={common.pdfMeta.hint} accept=".pdf,application/pdf" multiple={false} compact={!!file} disabled={working} onFiles={(f) => pick(f[0])} />
      {file && (
        <p className="flex items-center gap-2 text-sm" data-testid="compress-file">
          <FileIcon size={16} aria-hidden="true" className="text-muted shrink-0" />
          <span className="min-w-0 truncate font-medium">{file.name}</span>
          <span className="text-muted shrink-0">{formatBytes(file.size, locale)}</span>
        </p>
      )}
      {phase.kind === "idle" && phase.error && (
        <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid="compress-error">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{errorText(phase.error)}</span>
        </div>
      )}
      {file && !(phase.kind === "idle" && phase.error) && (
        <div className="card space-y-4 p-4 sm:p-5">
          <fieldset disabled={working} className="space-y-3">
            <legend className="text-sm font-semibold" id={`${id}-level`}>
              {ui.level}
            </legend>
            <div className="grid gap-3 sm:grid-cols-3">
              {LEVEL_KEYS.map((k) => (
                <label key={k} className={`has-[:focus-visible]:ring-accent flex cursor-pointer flex-col gap-1 rounded-xl border p-3 has-[:focus-visible]:ring-2 ${level === k ? "border-accent bg-accent-soft" : "border-border hover:bg-surface-2"}`}>
                  <span className="flex items-center gap-2 font-semibold">
                    <input type="radio" name={`${id}-lv`} checked={level === k} onChange={() => setLevel(k)} className="accent-[var(--color-accent)] size-4" data-testid={`compress-level-${k}`} />
                    {ui.levels[k]}
                  </span>
                  <span className="text-muted text-xs">{ui.levelHints[k]}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <p className="text-muted text-xs">{ui.note}</p>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn btn-primary" onClick={() => void compress()} disabled={working} data-testid="compress-run">
              {working && <LoaderCircle size={18} aria-hidden="true" className="animate-spin" />}
              {working ? common.pdfMeta.working : ui.run}
            </button>
            {working && (
              <button type="button" className="btn btn-ghost" onClick={() => abortRef.current?.abort()} data-testid="compress-cancel">
                {ui.cancel}
              </button>
            )}
          </div>
          {phase.kind === "working" && phase.total > 0 && (
            <div role="status" className="space-y-1">
              <p className="text-muted text-sm tabular-nums">{format(ui.working, { done: phase.done, total: phase.total })}</p>
              <progress className="accent-[var(--color-accent)] w-full" max={phase.total} value={phase.done} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
