"use client";

/** Repair PDF: read a damaged PDF as far as possible, write a clean copy and say what was fixed. */
import { CircleAlert, CircleCheck, Download, FileIcon, LoaderCircle, RotateCcw, TriangleAlert, Wrench } from "lucide-react";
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
import { WorkerClient } from "@/lib/workers/client";
import type { ToolUiProps } from "@/tools/types";
import type { RepairReport } from "./repair";
import type { RepairWorkerMethods } from "./worker-api";

type Result = { report: RepairReport; url: string; name: string; size: number };
type Phase = { kind: "idle"; error?: ToolErrorCode } | { kind: "working" } | { kind: "done"; result: Result };
type Ui = Messages["tools"]["repair-pdf"]["ui"];

/** The report as lines, in the order the repair happens. */
function fixLines(r: RepairReport, ui: Ui): string[] {
  const f = ui.fixes;
  const lines: string[] = [];
  if (r.truncated) lines.push(f.truncated);
  if (r.xrefDamaged) lines.push(f.xref);
  if (r.trailerMissing) lines.push(f.trailer);
  if (r.invalidObjects) lines.push(format(f.invalid, { count: r.invalidObjects }));
  if (r.lengthsFixed) lines.push(format(f.lengths, { count: r.lengthsFixed }));
  if (r.pageTreeRebuilt) lines.push(f.tree);
  if (r.missingRefs) lines.push(format(f.missing, { count: r.missingRefs }));
  if (r.sizesAdded) lines.push(format(f.sizes, { count: r.sizesAdded }));
  return lines;
}

export function RepairPdfTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as Messages["tools"]["repair-pdf"]).ui;
  const { common, locale } = useI18n();
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const clientRef = useRef<WorkerClient<RepairWorkerMethods> | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const client = WorkerClient.isSupported() ? new WorkerClient<RepairWorkerMethods>(() => new Worker(new URL("./repair.worker.ts", import.meta.url), { type: "module", name: "pdf-repair" })) : null;
    clientRef.current = client;
    return () => client?.dispose();
  }, []);
  const result = phase.kind === "done" ? phase.result : null;
  useEffect(() => {
    if (!result) return;
    headingRef.current?.focus();
    return () => URL.revokeObjectURL(result.url);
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

  async function repair() {
    if (!file) return;
    setPhase({ kind: "working" });
    try {
      const payload = { buffer: await file.arrayBuffer() };
      const r = clientRef.current ? await clientRef.current.call("repair", payload, { transfer: [payload.buffer] }) : await (await import("./run")).repair(payload);
      const name = sanitizeFileName(`${file.name.replace(/\.pdf$/i, "")}${ui.suffix}`, ".pdf", "document");
      setPhase({ kind: "done", result: { report: r.report, name, size: r.buffer.byteLength, url: URL.createObjectURL(new Blob([r.buffer], { type: "application/pdf" })) } });
      recordRecent(slug);
    } catch (err) {
      setPhase({ kind: "idle", error: ToolError.from(err).code });
    }
  }

  const errorText = (code: ToolErrorCode) =>
    code === "corrupt" || code === "no_pages" ? ui.tooDamaged : format(common.errors[code], { size: formatBytes(input.maxFileBytes, locale), max: 1, min: 1, formats: "PDF", pixels: 0 });

  if (result) {
    const lines = fixLines(result.report, ui);
    const r = result.report;
    const lossy = r.truncated || r.missingRefs > 0 || r.invalidObjects > 0;
    return (
      <div className="card space-y-5 p-6 sm:p-8">
        <div className="flex items-start gap-3">
          <CircleCheck size={28} aria-hidden="true" className="text-success shrink-0" />
          <div className="min-w-0">
            <h2 ref={headingRef} tabIndex={-1} className="text-xl font-bold outline-none">
              {lines.length ? ui.resultTitle : ui.cleanTitle}
            </h2>
            <p className="text-muted break-all text-sm" data-testid="repair-summary">
              {result.name} · {format(ui.pagesLine, { count: r.pages, size: formatBytes(result.size, locale) })}
            </p>
          </div>
        </div>
        {lines.length ? (
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">{ui.fixesTitle}</h3>
            <ul className="space-y-1.5 text-sm" data-testid="repair-fixes">
              {lines.map((l) => (
                <li key={l} className="flex items-start gap-2">
                  <Wrench size={16} aria-hidden="true" className="text-accent mt-0.5 shrink-0" /> <span>{l}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <p className="text-muted text-sm" data-testid="repair-clean">
            {ui.cleanText}
          </p>
        )}
        {lossy && (
          <p className="bg-warning-soft text-warning flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid="repair-loss">
            <TriangleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{ui.lossNote}</span>
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          <a href={result.url} download={result.name} className="btn btn-primary" data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {common.actions.download}
          </a>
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

  const working = phase.kind === "working";
  const error = phase.kind === "idle" ? phase.error : undefined;
  return (
    <div className="space-y-5">
      <FileDropzone title={common.pdfMeta.dropTitle} buttonLabel={common.pdfMeta.addFile} hint={common.pdfMeta.hint} accept=".pdf,application/pdf" multiple={false} compact={!!file} disabled={working} onFiles={(f) => pick(f[0])} />
      {file && (
        <p className="flex items-center gap-2 text-sm" data-testid="repair-file">
          <FileIcon size={16} aria-hidden="true" className="text-muted shrink-0" />
          <span className="min-w-0 truncate font-medium">{file.name}</span>
          <span className="text-muted shrink-0">{formatBytes(file.size, locale)}</span>
        </p>
      )}
      {error && (
        <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid="repair-error">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{errorText(error)}</span>
        </div>
      )}
      {file && !error && (
        <div className="card space-y-4 p-4 sm:p-5">
          <p className="text-muted text-sm">{ui.note}</p>
          <button type="button" className="btn btn-primary" onClick={() => void repair()} disabled={working} data-testid="repair-run">
            {working && <LoaderCircle size={18} aria-hidden="true" className="animate-spin" />}
            {working ? common.pdfMeta.working : ui.run}
          </button>
        </div>
      )}
    </div>
  );
}
