"use client";

/**
 * Create ZIP, TAR and TAR.GZ: any files or whole folders (paths kept) packed
 * into one archive in the archive worker. Nothing is read until the action
 * button is chosen.
 */
import { CircleAlert, CircleCheck, Download, FileIcon, LoaderCircle, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError, type ToolErrorCode } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import { relativePath } from "@/lib/validation/relative-path";
import type { ToolUiProps } from "@/tools/types";
import { createArchiveClient } from "./client";
import type { ArchiveFormatId } from "./worker-api";
import type { ZipLevel } from "./zip-writer";

const EXTENSION: Record<ArchiveFormatId, string> = { zip: ".zip", tar: ".tar", tgz: ".tar.gz" };
/** Compression choices per format: a TAR is never compressed, gzip has no "store". */
const LEVELS: Record<ArchiveFormatId, readonly ZipLevel[]> = { zip: ["normal", "max", "store"], tar: [], tgz: ["normal", "max"] };

interface Item {
  id: string;
  file: File;
  path: string;
}

type Phase =
  | { kind: "idle"; notice?: ToolErrorCode }
  | { kind: "working"; done: number; total: number }
  | { kind: "done"; url: string; name: string; size: number }
  | { kind: "error"; code: ToolErrorCode };

/** Rows shown at once; the rest are summarised (folders can hold thousands of files). */
const VISIBLE_ROWS = 300;
let counter = 0;

/** "Holiday/day 1/a.jpg" and "Holiday/b.jpg" share the top folder "Holiday". */
function commonFolder(paths: string[]): string | null {
  const tops = new Set(paths.map((p) => (p.includes("/") ? p.split("/")[0] : null)));
  return tops.size === 1 ? [...tops][0] : null;
}

export const CreateZipTool = (props: ToolUiProps) => <CreateArchiveTool {...props} format="zip" />;
export const CreateTarTool = (props: ToolUiProps) => <CreateArchiveTool {...props} format="tar" />;
export const CreateTarGzTool = (props: ToolUiProps) => <CreateArchiveTool {...props} format="tgz" />;

function CreateArchiveTool({ slug, input, messages: toolMessages, format: archiveFormat }: ToolUiProps & { format: ArchiveFormatId }) {
  const ui = (toolMessages as Messages["tools"]["create-zip"]).ui;
  const { locale, common } = useI18n();
  const t = common.zipTool;
  const [items, setItems] = useState<Item[]>([]);
  const [level, setLevel] = useState<ZipLevel>("normal");
  // null until the user types a name; until then it follows the files.
  const [typedName, setTypedName] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [announcement, setAnnouncement] = useState("");
  const clientRef = useRef<ReturnType<typeof createArchiveClient> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const nameId = useId();

  useEffect(() => {
    const client = createArchiveClient();
    clientRef.current = client;
    return () => client.dispose();
  }, []);

  const doneUrl = phase.kind === "done" ? phase.url : undefined;
  useEffect(() => {
    if (!doneUrl) return;
    return () => URL.revokeObjectURL(doneUrl);
  }, [doneUrl]);
  useEffect(() => {
    if (phase.kind === "done") headingRef.current?.focus();
  }, [phase.kind]);

  const addFiles = useCallback(
    (files: File[]) => {
      setItems((list) => {
        const room = Math.max(0, input.maxFiles - list.length);
        const added = files.slice(0, room).map((file) => ({ id: `z${++counter}`, file, path: relativePath(file) }));
        const next = [...list, ...added];
        setAnnouncement(plural(locale, added.length, common.dropzone.addedAnnouncement));
        setPhase({ kind: "idle", notice: added.length < files.length ? "too_many_files" : undefined });
        return next;
      });
    },
    [common.dropzone.addedAnnouncement, input.maxFiles, locale],
  );

  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed.length) queueMicrotask(() => addFiles(handed));
  }, [slug, addFiles]);

  // Default name: the shared top folder, or the only file's name, or "archive".
  const outputName =
    typedName ??
    commonFolder(items.map((i) => i.path)) ??
    (items.length === 1 ? items[0].file.name.replace(/\.[^.]+$/, "") : null) ??
    ui.defaultName;

  const totalBytes = items.reduce((n, i) => n + i.file.size, 0);
  const tooBig = totalBytes > input.maxTotalBytes;
  const bigFile = items.find((i) => i.file.size > input.maxFileBytes);
  const working = phase.kind === "working";
  let blocked: string | null = null;
  if (bigFile) blocked = `${bigFile.path}: ${format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) })}`;
  else if (tooBig) blocked = format(common.errors.total_too_large, { size: formatBytes(input.maxTotalBytes, locale) });
  const canRun = items.length > 0 && !blocked && !working;

  function remove(id: string) {
    setItems((list) => list.filter((i) => i.id !== id));
    setPhase({ kind: "idle" });
  }

  function reset() {
    abortRef.current?.abort();
    setItems([]);
    setTypedName(null);
    setPhase({ kind: "idle" });
  }

  async function run() {
    if (!canRun || !clientRef.current) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase({ kind: "working", done: 0, total: totalBytes });
    try {
      const blob = await clientRef.current.call(
        "create",
        { inputs: items.map((i) => ({ file: i.file, path: i.path, lastModified: i.file.lastModified })), level, format: archiveFormat },
        { signal: controller.signal, onProgress: (done, total) => setPhase({ kind: "working", done, total }) },
      );
      setPhase({ kind: "done", url: URL.createObjectURL(blob), name: sanitizeFileName(outputName, EXTENSION[archiveFormat], "archive"), size: blob.size });
      recordRecent(slug);
    } catch (err) {
      const e = ToolError.from(err);
      if (e.code === "aborted") setPhase({ kind: "idle", notice: "aborted" });
      else {
        if (e.code === "unknown") console.error(`[${slug}]`, e.detail);
        setPhase({ kind: "error", code: e.code });
      }
    } finally {
      abortRef.current = null;
    }
  }

  const errorText = (code: ToolErrorCode) =>
    format(common.errors[code], { size: formatBytes(input.maxTotalBytes, locale), max: input.maxFiles, min: 1, formats: "", pixels: 0 });

  if (phase.kind === "done") {
    const ratio = totalBytes > 0 ? Math.round((1 - phase.size / totalBytes) * 100) : 0;
    return (
      <div className="card p-6 sm:p-8">
        <div className="flex items-start gap-3">
          <CircleCheck size={28} aria-hidden="true" className="text-success shrink-0" />
          <div className="min-w-0">
            <h2 ref={headingRef} tabIndex={-1} className="text-xl font-bold outline-none">
              {ui.resultTitle}
            </h2>
            <p className="text-muted mt-1 break-all" data-testid="result-summary">
              {phase.name} · {plural(locale, items.length, common.counts.files)} · {formatBytes(totalBytes, locale)} → {formatBytes(phase.size, locale)}
              {ratio > 0 && <> · {format(t.smaller, { percent: ratio })}</>}
            </p>
          </div>
        </div>
        <div className="mt-6 flex flex-wrap gap-3">
          <a href={phase.url} download={phase.name} className="btn btn-primary" data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {common.actions.download}
          </a>
          <button type="button" className="btn btn-secondary" onClick={() => setPhase({ kind: "idle" })}>
            {common.actions.backToFiles}
          </button>
          <button type="button" className="btn btn-ghost" onClick={reset}>
            <RotateCcw size={18} aria-hidden="true" /> {common.actions.startOver}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <p className="sr-only" aria-live="polite" role="status">
        {announcement}
      </p>
      <FileDropzone
        title={ui.dropTitle}
        buttonLabel={ui.addFiles}
        folderButtonLabel={t.addFolder}
        hint={t.anyFile}
        compact={items.length > 0}
        disabled={working}
        onFiles={addFiles}
      />

      {phase.kind === "idle" && phase.notice && (
        <p role="status" className="bg-surface-2 flex items-center gap-2 rounded-xl px-4 py-3 text-sm">
          <CircleAlert size={18} aria-hidden="true" className="shrink-0" /> {errorText(phase.notice)}
        </p>
      )}

      {items.length > 0 && (
        <div className="card">
          <div className="border-border flex flex-wrap items-center gap-2 border-b px-4 py-3">
            <p className="text-sm font-medium" data-testid="file-summary">
              {plural(locale, items.length, common.counts.files)} · {formatBytes(totalBytes, locale)}
            </p>
            <button type="button" className="btn btn-ghost ml-auto min-h-9 px-2.5 text-sm" onClick={reset} disabled={working}>
              {common.actions.clearAll}
            </button>
          </div>
          <ul className="divide-border max-h-96 divide-y overflow-y-auto" data-testid="file-list">
            {items.slice(0, VISIBLE_ROWS).map((item) => (
              <li key={item.id} className="flex items-center gap-3 px-3 py-2 sm:px-4" data-testid="zip-item">
                <FileIcon size={18} aria-hidden="true" className="text-muted shrink-0" />
                <p className="min-w-0 flex-1 truncate text-sm" title={item.path}>
                  {item.path}
                </p>
                <span className="text-muted shrink-0 text-xs tabular-nums">{formatBytes(item.file.size, locale)}</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon min-h-10 min-w-10"
                  onClick={() => remove(item.id)}
                  disabled={working}
                  aria-label={format(common.actions.remove, { name: item.path })}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
          {items.length > VISIBLE_ROWS && (
            <p className="text-muted border-border border-t px-4 py-2 text-sm">{format(t.moreFiles, { count: items.length - VISIBLE_ROWS })}</p>
          )}
        </div>
      )}

      {phase.kind === "error" && (
        <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{errorText(phase.code)}</span>
        </div>
      )}

      {items.length > 0 && (
        <div className="card space-y-5 p-4 sm:p-5">
          {LEVELS[archiveFormat].length > 0 && (
            <fieldset disabled={working}>
              <legend className="mb-2 text-sm font-semibold">{t.compression}</legend>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {LEVELS[archiveFormat].map((l) => (
                  <label key={l} className="flex items-center gap-2 text-sm">
                    <input type="radio" name="zip-level" checked={level === l} onChange={() => setLevel(l)} className="accent-[var(--color-accent)] size-4" />
                    {t.levels[l]}
                  </label>
                ))}
              </div>
              <p className="text-muted mt-2 text-xs">{archiveFormat === "zip" ? t.compressionHint : t.compressionHintGzip}</p>
            </fieldset>
          )}

          <div className="max-w-sm">
            <label htmlFor={nameId} className="text-sm font-semibold">
              {t.outputName}
            </label>
            <div className="mt-1 flex items-center gap-2">
              <input
                id={nameId}
                className="input"
                value={outputName}
                maxLength={120}
                disabled={working}
                onChange={(e) => setTypedName(e.target.value)}
              />
              <span className="text-muted text-sm">{EXTENSION[archiveFormat]}</span>
            </div>
          </div>

          {working ? (
            <div className="space-y-3">
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={phase.total ? Math.round((phase.done / phase.total) * 100) : 0}
                aria-valuetext={format(t.progress, { done: formatBytes(phase.done, locale), total: formatBytes(phase.total, locale) })}
                className="bg-surface-2 h-2.5 overflow-hidden rounded-full"
              >
                <div className="bg-accent h-full rounded-full transition-[width]" style={{ width: `${phase.total ? (phase.done / phase.total) * 100 : 0}%` }} />
              </div>
              <div className="flex items-center justify-between gap-3">
                <p className="text-muted flex items-center gap-2 text-sm" aria-live="polite">
                  <LoaderCircle size={16} aria-hidden="true" className="animate-spin" />
                  {format(t.progress, { done: formatBytes(phase.done, locale), total: formatBytes(phase.total, locale) })}
                </p>
                <button type="button" className="btn btn-secondary" onClick={() => abortRef.current?.abort()}>
                  {common.actions.cancel}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className="btn btn-primary px-6" onClick={run} disabled={!canRun}>
                {ui.action}
              </button>
              {blocked && <p className="text-danger text-sm">{blocked}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
