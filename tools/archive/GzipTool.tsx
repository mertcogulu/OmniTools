"use client";

/**
 * Create GZIP and Extract GZIP: one file compressed to .gz, or a .gz (or .tgz)
 * decompressed back, streaming in the archive worker.
 */
import { CircleAlert, CircleCheck, Download, FileIcon, LoaderCircle, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { routes } from "@/lib/i18n/paths";
import { format, formatBytes } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError, type ToolErrorCode } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import type { ToolUiProps } from "@/tools/types";
import { detectFormat } from "./archive-inspect";
import { createArchiveClient } from "./client";
import { gunzipName, gzipHeaderName, type GzipLevel } from "./tar";

/** Most a .gz may unpack to: the result is held in memory until downloaded. */
const MAX_OUTPUT = 2 * 1024 * 1024 * 1024;

type Mode = "compress" | "decompress";
type Phase =
  | { kind: "idle"; error?: ToolErrorCode }
  | { kind: "working"; done: number; total: number }
  | { kind: "done"; url: string; name: string; size: number; tar: boolean };

export const CreateGzipTool = (props: ToolUiProps) => <GzipTool {...props} mode="compress" />;
export const ExtractGzipTool = (props: ToolUiProps) => <GzipTool {...props} mode="decompress" />;

function GzipTool({ slug, input, messages, mode }: ToolUiProps & { mode: Mode }) {
  // Both tools share these keys; only Extract GZIP has the TAR hint.
  const ui = (messages as Messages["tools"]["extract-gzip"]).ui;
  const { common, locale } = useI18n();
  const t = common.zipTool;
  const [file, setFile] = useState<File | null>(null);
  const [level, setLevel] = useState<GzipLevel>(6);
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

  const run = useCallback(
    async (f: File, lvl: GzipLevel) => {
      const client = clientRef.current;
      if (!client) return;
      if (f.size === 0 && mode === "decompress") return setPhase({ kind: "idle", error: "empty_file" });
      if (f.size > input.maxFileBytes) return setPhase({ kind: "idle", error: "file_too_large" });
      const head = new Uint8Array(await f.slice(0, 512).arrayBuffer());
      if (mode === "decompress" && detectFormat(head) !== "gzip") return setPhase({ kind: "idle", error: "wrong_format" });
      const controller = new AbortController();
      abortRef.current = controller;
      setPhase({ kind: "working", done: 0, total: f.size });
      const opts = { signal: controller.signal, onProgress: (done: number, total: number) => setPhase({ kind: "working", done, total }) };
      try {
        if (mode === "compress") {
          const blob = await client.call("gzip", { file: f, name: f.name, mtime: f.lastModified, level: lvl }, opts);
          setPhase({ kind: "done", url: URL.createObjectURL(blob), name: sanitizeFileName(f.name, ".gz", "file"), size: blob.size, tar: false });
        } else {
          const blob = await client.call("gunzip", { file: f, maxOutput: MAX_OUTPUT }, opts);
          const tar = detectFormat(new Uint8Array(await blob.slice(0, 512).arrayBuffer())) === "tar";
          const name = gunzipName(f.name, gzipHeaderName(head));
          // Keep the stored name's own extension (or none): sanitize with a throwaway one.
          setPhase({ kind: "done", url: URL.createObjectURL(blob), name: sanitizeFileName(name, ".tmp", "file").slice(0, -4), size: blob.size, tar });
        }
        recordRecent(slug);
      } catch (err) {
        const e = ToolError.from(err);
        setPhase({ kind: "idle", error: e.code === "aborted" ? undefined : e.code });
      } finally {
        abortRef.current = null;
      }
    },
    [input.maxFileBytes, mode, slug],
  );

  const pick = useCallback(
    (f: File | undefined) => {
      if (!f) return;
      setFile(f);
      if (mode === "decompress") void run(f, 6);
      else setPhase({ kind: "idle" });
    },
    [mode, run],
  );
  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed[0]) queueMicrotask(() => pick(handed[0]));
  }, [slug, pick]);

  const errorText = (code: ToolErrorCode) =>
    format(common.errors[code], { size: formatBytes(code === "archive_too_large" ? MAX_OUTPUT : input.maxFileBytes, locale), max: 1, min: 1, formats: "GZIP", pixels: 0 });

  if (phase.kind === "done" && file) {
    const ratio = mode === "compress" && file.size > 0 ? Math.round((1 - phase.size / file.size) * 100) : 0;
    return (
      <div className="card p-6 sm:p-8">
        <div className="flex items-start gap-3">
          <CircleCheck size={28} aria-hidden="true" className="text-success shrink-0" />
          <div className="min-w-0">
            <h2 ref={headingRef} tabIndex={-1} className="text-xl font-bold outline-none">
              {ui.resultTitle}
            </h2>
            <p className="text-muted mt-1 break-all" data-testid="result-summary">
              {phase.name} · {formatBytes(file.size, locale)} → {formatBytes(phase.size, locale)}
              {ratio > 0 && <> · {format(t.smaller, { percent: ratio })}</>}
            </p>
          </div>
        </div>
        {phase.tar && (
          <p className="bg-surface-2 mt-4 rounded-xl px-4 py-3 text-sm" data-testid="gz-tar-hint">
            {ui.tarHint}{" "}
            <a className="text-accent-text font-semibold underline" href={routes.tool(locale, "extract-tar-gz")}>
              {ui.tarLink}
            </a>
          </p>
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
  return (
    <div className="space-y-5">
      <FileDropzone title={ui.dropTitle} buttonLabel={ui.addFiles} hint={ui.hint} multiple={false} compact={!!file} disabled={working} onFiles={(f) => pick(f[0])} />
      {file && (
        <p className="flex items-center gap-2 text-sm" data-testid="gz-file">
          <FileIcon size={16} aria-hidden="true" className="text-muted shrink-0" />
          <span className="min-w-0 truncate font-medium">{file.name}</span>
          <span className="text-muted shrink-0">{formatBytes(file.size, locale)}</span>
        </p>
      )}
      {phase.kind === "idle" && phase.error && (
        <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid="gz-error">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{errorText(phase.error)}</span>
        </div>
      )}
      {(mode === "compress" ? !!file : working) && (
        <div className="card space-y-5 p-4 sm:p-5">
          {mode === "compress" && (
            <fieldset disabled={working}>
              <legend className="mb-2 text-sm font-semibold">{t.compression}</legend>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {([6, 9] as const).map((l) => (
                  <label key={l} className="flex items-center gap-2 text-sm">
                    <input type="radio" name="gz-level" checked={level === l} onChange={() => setLevel(l)} className="accent-[var(--color-accent)] size-4" />
                    {t.levels[l === 6 ? "normal" : "max"]}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {working ? (
            <div className="space-y-3">
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={phase.total ? Math.round((phase.done / phase.total) * 100) : 0}
                aria-valuetext={format(ui.progress, { done: formatBytes(phase.done, locale), total: formatBytes(phase.total, locale) })}
                className="bg-surface-2 h-2.5 overflow-hidden rounded-full"
              >
                <div className="bg-accent h-full rounded-full transition-[width]" style={{ width: `${phase.total ? (phase.done / phase.total) * 100 : 0}%` }} />
              </div>
              <div className="flex items-center justify-between gap-3">
                <p className="text-muted flex items-center gap-2 text-sm" aria-live="polite">
                  <LoaderCircle size={16} aria-hidden="true" className="animate-spin" />
                  {format(ui.progress, { done: formatBytes(phase.done, locale), total: formatBytes(phase.total, locale) })}
                </p>
                <button type="button" className="btn btn-secondary" onClick={() => abortRef.current?.abort()}>
                  {common.actions.cancel}
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="btn btn-primary px-6" onClick={() => file && void run(file, level)} data-testid="gz-run">
              {ui.action}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
