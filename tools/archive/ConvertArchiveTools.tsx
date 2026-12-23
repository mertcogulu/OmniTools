"use client";

/**
 * ZIP to TAR, TAR to ZIP (conversion runs in the archive worker) and Detect
 * file type (reads only the start of each file, and a ZIP's directory).
 */
import { CircleAlert, CircleCheck, CircleHelp, CircleX, Download, FileIcon, LoaderCircle, RotateCcw, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError, type ToolErrorCode } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import type { ToolUiProps } from "@/tools/types";
import { Output } from "@/tools/web/SeoTools";
import { detectFormat } from "./archive-inspect";
import { createArchiveClient } from "./client";
import type { ConvertResult, ConvertSource, ConvertTarget } from "./convert";
import { identify, type ExtensionMatch, type FileReport } from "./file-type";
import { Picker, usePicked } from "./FileReportTools";
import type { ZipLevel } from "./zip-writer";

/* ------------------------------ ZIP ⇄ TAR ------------------------------ */

/** Most the files inside may add up to: they are held in memory while the new archive is written. */
const MAX_UNPACKED = 2 * 1024 * 1024 * 1024;
const MAX_ENTRIES = 50_000;
const EXTENSION: Record<ConvertTarget, string> = { zip: ".zip", tar: ".tar", tgz: ".tar.gz" };

type Direction = "zip-to-tar" | "tar-to-zip";
type Phase =
  | { kind: "idle"; error?: ToolErrorCode }
  | { kind: "working"; done: number; total: number }
  | { kind: "done"; url: string; name: string; result: ConvertResult };

export const ZipToTarTool = (props: ToolUiProps) => <ConvertTool {...props} direction="zip-to-tar" />;
export const TarToZipTool = (props: ToolUiProps) => <ConvertTool {...props} direction="tar-to-zip" />;

/** The file name without its archive extension. */
export function archiveBase(name: string): string {
  return name.replace(/\.(zip|tar\.gz|tgz|tar)$/i, "") || "archive";
}

function ConvertTool({ slug, input, messages, direction }: ToolUiProps & { direction: Direction }) {
  // Both tools share these keys; only ZIP to TAR has the output choice.
  const ui = (messages as Messages["tools"]["zip-to-tar"]).ui;
  const { common, locale } = useI18n();
  const t = common.zipTool;
  const [file, setFile] = useState<{ file: File; from: ConvertSource } | null>(null);
  const [target, setTarget] = useState<ConvertTarget>(direction === "zip-to-tar" ? "tar" : "zip");
  const [level, setLevel] = useState<ZipLevel>("normal");
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const clientRef = useRef<ReturnType<typeof createArchiveClient> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const client = createArchiveClient();
    clientRef.current = client;
    return () => {
      abortRef.current?.abort();
      client.dispose();
    };
  }, []);
  const doneUrl = phase.kind === "done" ? phase.url : undefined;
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
      setFile(null);
      if (f.size === 0) return setPhase({ kind: "idle", error: "empty_file" });
      if (f.size > input.maxFileBytes) return setPhase({ kind: "idle", error: "file_too_large" });
      const found = detectFormat(new Uint8Array(await f.slice(0, 512).arrayBuffer()));
      const from: ConvertSource | null =
        direction === "zip-to-tar" ? (found === "zip" ? "zip" : null) : found === "tar" ? "tar" : found === "gzip" ? "tgz" : null;
      if (!from) return setPhase({ kind: "idle", error: "wrong_format" });
      setFile({ file: f, from });
      setPhase({ kind: "idle" });
    },
    [direction, input.maxFileBytes],
  );
  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed[0]) queueMicrotask(() => void pick(handed[0]));
  }, [slug, pick]);

  const run = async () => {
    const client = clientRef.current;
    if (!client || !file) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase({ kind: "working", done: 0, total: 1 });
    try {
      const result = await client.call(
        "convert",
        { file: file.file, options: { from: file.from, to: target, level, maxEntries: MAX_ENTRIES, maxUnpacked: MAX_UNPACKED } },
        { signal: controller.signal, onProgress: (done, total) => setPhase({ kind: "working", done, total }) },
      );
      const name = sanitizeFileName(archiveBase(file.file.name), EXTENSION[target], "archive");
      setPhase({ kind: "done", url: URL.createObjectURL(result.blob), name, result });
      recordRecent(slug);
    } catch (err) {
      const e = ToolError.from(err);
      setPhase({ kind: "idle", error: e.code === "aborted" ? undefined : e.code });
    } finally {
      abortRef.current = null;
    }
  };

  const errorText = (code: ToolErrorCode) =>
    format(common.errors[code], {
      size: formatBytes(code === "archive_too_large" ? MAX_UNPACKED : input.maxFileBytes, locale),
      max: MAX_ENTRIES.toLocaleString(locale),
      min: 1,
      formats: direction === "zip-to-tar" ? "ZIP" : "TAR, TAR.GZ",
      pixels: 0,
    });

  if (phase.kind === "done" && file) {
    const { result } = phase;
    return (
      <div className="card p-6 sm:p-8">
        <div className="flex items-start gap-3">
          <CircleCheck size={28} aria-hidden="true" className="text-success shrink-0" />
          <div className="min-w-0">
            <h2 ref={headingRef} tabIndex={-1} className="text-xl font-bold outline-none">
              {ui.resultTitle}
            </h2>
            <p className="text-muted mt-1 break-all" data-testid="result-summary">
              {phase.name} · {plural(locale, result.files, common.counts.files)} · {formatBytes(file.file.size, locale)} → {formatBytes(result.blob.size, locale)}
            </p>
          </div>
        </div>
        {(result.skipped.length > 0 || result.emptyFolders > 0) && (
          <div className="bg-surface-2 mt-4 space-y-2 rounded-xl px-4 py-3 text-sm" data-testid="cv-notes">
            {result.emptyFolders > 0 && <p>{plural(locale, result.emptyFolders, ui.emptyFolders)}</p>}
            {result.skipped.length > 0 && (
              <>
                <p className="flex items-start gap-2 font-semibold">
                  <TriangleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0" /> {plural(locale, result.skipped.length, ui.skipped)}
                </p>
                <ul className="text-muted space-y-0.5" data-testid="cv-skipped">
                  {result.skipped.slice(0, 20).map((s) => (
                    <li key={s.path} className="break-all">
                      {s.path} — {ui.reasons[s.reason]}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
        <div className="mt-6 flex flex-wrap gap-3">
          <a href={phase.url} download={phase.name} className="btn btn-primary" data-testid="download-link">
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
  const percent = working && phase.total ? (phase.done / phase.total) * 100 : 0;
  return (
    <div className="space-y-5">
      <FileDropzone title={ui.dropTitle} buttonLabel={ui.addFiles} hint={ui.hint} multiple={false} compact={!!file} disabled={working} onFiles={(f) => void pick(f[0])} />
      {file && (
        <p className="flex items-center gap-2 text-sm" data-testid="cv-file">
          <FileIcon size={16} aria-hidden="true" className="text-muted shrink-0" />
          <span className="min-w-0 truncate font-medium">{file.file.name}</span>
          <span className="text-muted shrink-0">{formatBytes(file.file.size, locale)}</span>
        </p>
      )}
      {phase.kind === "idle" && phase.error && (
        <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid="cv-error">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{errorText(phase.error)}</span>
        </div>
      )}
      {file && (
        <div className="card space-y-5 p-4 sm:p-5">
          {direction === "zip-to-tar" ? (
            <fieldset disabled={working}>
              <legend className="mb-2 text-sm font-semibold">{ui.output}</legend>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {(["tar", "tgz"] as const).map((o) => (
                  <label key={o} className="flex items-center gap-2 text-sm">
                    <input type="radio" name="cv-target" checked={target === o} onChange={() => setTarget(o)} className="accent-[var(--color-accent)] size-4" data-testid={`cv-target-${o}`} />
                    {ui.targets[o]}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : (
            <fieldset disabled={working}>
              <legend className="mb-2 text-sm font-semibold">{t.compression}</legend>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {(["normal", "max", "store"] as const).map((l) => (
                  <label key={l} className="flex items-center gap-2 text-sm">
                    <input type="radio" name="cv-level" checked={level === l} onChange={() => setLevel(l)} className="accent-[var(--color-accent)] size-4" />
                    {t.levels[l]}
                  </label>
                ))}
              </div>
              <p className="text-muted mt-2 text-xs">{t.compressionHint}</p>
            </fieldset>
          )}
          {working ? (
            <div className="space-y-3">
              <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)} aria-label={ui.progress} className="bg-surface-2 h-2.5 overflow-hidden rounded-full">
                <div className="bg-accent h-full rounded-full transition-[width]" style={{ width: `${percent}%` }} />
              </div>
              <div className="flex items-center justify-between gap-3">
                <p className="text-muted flex items-center gap-2 text-sm" aria-live="polite">
                  <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> {ui.progress}
                </p>
                <button type="button" className="btn btn-secondary" onClick={() => abortRef.current?.abort()}>
                  {common.actions.cancel}
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="btn btn-primary px-6" onClick={() => void run()} data-testid="cv-run">
              {ui.action}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------------------------- Detect file type ---------------------------- */

const STATUS_ICON: Record<ExtensionMatch, typeof CircleCheck> = { match: CircleCheck, mismatch: CircleX, none: CircleHelp, unknown: CircleHelp };
const STATUS_CLASS: Record<ExtensionMatch, string> = { match: "text-success", mismatch: "text-danger", none: "text-muted", unknown: "text-muted" };

/** The name with its extension replaced by (or given) the format's usual one. */
export function correctedName(name: string, extension: string): string {
  const slash = name.lastIndexOf("/");
  const base = name.slice(slash + 1);
  const dot = base.lastIndexOf(".");
  return `${dot > 0 ? base.slice(0, dot) : base}.${extension}`;
}

function csvCell(s: string): string {
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function DetectFileTypeTool({ slug, input, messages }: ToolUiProps) {
  const ui = (messages as Messages["tools"]["detect-file-type"]).ui;
  const { common, locale } = useI18n();
  const picked = usePicked(slug, input);
  const [reports, setReports] = useState<Map<string, FileReport | "failed">>(new Map());

  // One file at a time: each result re-renders, and the next unread file is picked up.
  const next = picked.items.find((i) => !reports.has(i.id));
  useEffect(() => {
    if (!next) return;
    let cancelled = false;
    identify(next.file)
      .catch((): "failed" => "failed")
      .then((report) => {
        if (!cancelled) setReports((m) => new Map(m).set(next.id, report));
      });
    return () => {
      cancelled = true;
    };
  }, [next]);
  useEffect(() => {
    if (picked.items.length) recordRecent(slug);
  }, [picked.items.length, slug]);

  const name = (id: string) => (ui.formats as Record<string, string>)[id] ?? id;
  const rows = picked.items.map((item) => ({ item, report: reports.get(item.id) }));
  const done = rows.filter((r) => r.report && r.report !== "failed") as { item: (typeof rows)[number]["item"]; report: FileReport }[];
  const mismatches = done.filter((r) => r.report.match === "mismatch").length;
  const csv = [
    ["file", "format", "mime", "usual_extensions", "extension_check", "first_bytes"].join(","),
    ...done.map(({ item, report: r }) =>
      [item.path, r.detection ? name(r.detection.id) : "", r.detection?.mime ?? "", r.detection?.extensions.join(" ") ?? "", r.match, r.head].map(csvCell).join(","),
    ),
  ].join("\r\n");

  const rename = (file: File, to: string) => {
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url;
    a.download = to;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  return (
    <div className="space-y-4">
      <Picker picked={picked} c={common.fileReport} title={ui.dropTitle} />
      {rows.length > 0 && !picked.blocked && (
        <div className="card space-y-4 p-4 sm:p-5">
          {done.length === rows.length && (
            <p className="font-semibold" aria-live="polite" data-testid="ft-verdict">
              {mismatches ? plural(locale, mismatches, ui.mismatchCount) : ui.allFine}
            </p>
          )}
          <ul className="divide-border divide-y" data-testid="ft-list">
            {rows.slice(0, 500).map(({ item, report }) => {
              if (!report)
                return (
                  <li key={item.id} className="text-muted flex items-center gap-2 py-2 text-sm">
                    <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> {item.path}
                  </li>
                );
              if (report === "failed")
                return (
                  <li key={item.id} className="text-danger py-2 text-sm">
                    {item.path}: {common.fileReport.failed}
                  </li>
                );
              const d = report.detection;
              const Icon = STATUS_ICON[report.match];
              const fix = d && d.extensions.length > 0 && (report.match === "mismatch" || report.match === "none") ? correctedName(item.path, d.extensions[0]!) : null;
              return (
                <li key={item.id} className="space-y-1 py-3 text-sm" data-testid="ft-item" data-format={d?.id ?? ""} data-match={report.match}>
                  <p className="flex items-start gap-2">
                    <Icon size={18} aria-hidden="true" className={`mt-0.5 shrink-0 ${STATUS_CLASS[report.match]}`} />
                    <span className="min-w-0 flex-1">
                      <span className="font-semibold break-all">{item.path}</span>
                      <span className="block">
                        {d ? (
                          <>
                            <strong>{name(d.id)}</strong> · <code className="text-xs">{d.mime}</code>
                            {d.extensions.length > 0 && <span className="text-muted"> · {format(ui.usual, { list: d.extensions.map((e) => `.${e}`).join(", ") })}</span>}
                          </>
                        ) : (
                          <span className="text-muted">{item.size === 0 ? ui.empty : ui.unknown}</span>
                        )}
                      </span>
                      <span className={`block ${STATUS_CLASS[report.match]}`}>{ui.status[report.match]}</span>
                      {report.head && (
                        <span className="text-muted block font-mono text-xs break-all">
                          {ui.firstBytes}: {report.head}
                        </span>
                      )}
                    </span>
                  </p>
                  {fix && (
                    <button type="button" className="btn btn-secondary ml-6 min-h-9 px-3 text-sm" onClick={() => rename(item.file, fix)} data-testid="ft-rename">
                      <Download size={16} aria-hidden="true" /> {format(ui.saveAs, { name: fix })}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {done.length > 0 && <Output label={ui.csv} text={csv} testId="ft-csv" download={{ name: "file-types.csv", label: common.actions.download, type: "text/csv;charset=utf-8" }} />}
          <p className="text-muted text-xs">{ui.note}</p>
        </div>
      )}
    </div>
  );
}
