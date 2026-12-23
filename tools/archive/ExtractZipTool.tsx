"use client";

/**
 * Extract ZIP, TAR and TAR.GZ: lists an archive's contents (a ZIP's central
 * directory, a TAR's headers), then extracts files one at a time on request, in
 * the archive worker. Browsers that support it (File System Access API) can
 * save everything into a folder. A TAR.GZ is decompressed once when opened.
 */
import { CircleAlert, Download, FileIcon, FolderDown, FolderIcon, LoaderCircle, Lock, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError, type ToolErrorCode } from "@/lib/validation/errors";
import { sniffBlob } from "@/lib/validation/signatures";
import type { ToolUiProps } from "@/tools/types";
import { detectFormat } from "./archive-inspect";
import { createArchiveClient } from "./client";
import type { ArchiveFormatId } from "./worker-api";
import type { ZipEntry } from "./zip-reader";

/** Largest single ZIP entry we inflate into memory (TAR entries are slices of the file). */
const MAX_ENTRY_BYTES = 1024 * 1024 * 1024;
/** Most a TAR.GZ may unpack to: it is held in memory while open. */
const MAX_UNPACKED = 2 * 1024 * 1024 * 1024;
const FORMAT_LABEL: Record<ArchiveFormatId, string> = { zip: "ZIP", tar: "TAR", tgz: "TAR.GZ" };
const MAX_ENTRIES = 50_000;
const VISIBLE_ROWS = 500;

/** macOS adds these to archives; they are not part of the user's files. */
const isMacMetadata = (e: ZipEntry) => e.path.startsWith("__MACOSX/") || /(^|\/)\.DS_Store$/.test(e.path) || /(^|\/)\._[^/]+$/.test(e.path);

type Phase =
  | { kind: "empty"; error?: ToolErrorCode }
  | { kind: "opening"; name: string }
  | { kind: "ready" }
  | { kind: "saving"; done: number; total: number };

interface DirectoryPickerWindow {
  showDirectoryPicker?: (options?: { mode?: "readwrite"; id?: string }) => Promise<FileSystemDirectoryHandle>;
}

function entryProblem(e: ZipEntry, format: ArchiveFormatId): ToolErrorCode | "too_big" | null {
  if (e.encrypted) return "encrypted_entry";
  if (!e.supported) return "unsupported_method";
  if (format === "zip" && e.size > MAX_ENTRY_BYTES) return "too_big";
  return null;
}

/** Whether the file's content is the format this tool opens. */
async function isFormat(file: File, format: ArchiveFormatId): Promise<boolean> {
  if (format === "zip") return (await sniffBlob(file)) === "zip";
  const found = detectFormat(new Uint8Array(await file.slice(0, 512).arrayBuffer()));
  return found === (format === "tar" ? "tar" : "gzip");
}

export const ExtractZipTool = (props: ToolUiProps) => <ExtractArchiveTool {...props} format="zip" />;
export const ExtractTarTool = (props: ToolUiProps) => <ExtractArchiveTool {...props} format="tar" />;
export const ExtractTarGzTool = (props: ToolUiProps) => <ExtractArchiveTool {...props} format="tgz" />;

function ExtractArchiveTool({ slug, input, messages: toolMessages, format: archiveFormat }: ToolUiProps & { format: ArchiveFormatId }) {
  const ui = (toolMessages as Messages["tools"]["extract-zip"]).ui;
  const { locale, common } = useI18n();
  const t = common.zipTool;
  const [file, setFile] = useState<File | null>(null);
  const [entries, setEntries] = useState<ZipEntry[]>([]);
  const [phase, setPhase] = useState<Phase>({ kind: "empty" });
  const [busy, setBusy] = useState<number | null>(null);
  const [rowError, setRowError] = useState<{ index: number; code: ToolErrorCode } | null>(null);
  const [savedNote, setSavedNote] = useState<string>("");
  const [skipped, setSkipped] = useState(0);
  const [canPickFolder, setCanPickFolder] = useState(false);
  const clientRef = useRef<ReturnType<typeof createArchiveClient> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const client = createArchiveClient();
    clientRef.current = client;
    queueMicrotask(() => setCanPickFolder(typeof (window as DirectoryPickerWindow).showDirectoryPicker === "function"));
    return () => client.dispose();
  }, []);

  const open = useCallback(
    async (next: File) => {
      setFile(next);
      setEntries([]);
      setSavedNote("");
      setRowError(null);
      setSkipped(0);
      if (next.size === 0) return setPhase({ kind: "empty", error: "empty_file" });
      if (next.size > input.maxFileBytes) return setPhase({ kind: "empty", error: "file_too_large" });
      if (!(await isFormat(next, archiveFormat))) return setPhase({ kind: "empty", error: "wrong_format" });
      setPhase({ kind: "opening", name: next.name });
      try {
        const list = await clientRef.current!.call("open", { file: next, maxEntries: MAX_ENTRIES, format: archiveFormat, maxUnpacked: MAX_UNPACKED });
        if (archiveFormat !== "zip") setSkipped(await clientRef.current!.call("skipped", {}));
        setEntries(list);
        setPhase({ kind: "ready" });
        recordRecent(slug);
      } catch (err) {
        setPhase({ kind: "empty", error: ToolError.from(err).code });
      }
    },
    [archiveFormat, input.maxFileBytes, slug],
  );

  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed.length) queueMicrotask(() => void open(handed[0]));
  }, [slug, open]);

  /** Extract one entry; after a cancel the worker restarts, so reopen the archive first. */
  async function extract(entry: ZipEntry, signal?: AbortSignal): Promise<Blob> {
    try {
      return await clientRef.current!.call("extract", { index: entry.index }, { signal });
    } catch (err) {
      const e = ToolError.from(err);
      if (e.code === "unknown" && e.detail === "no open archive" && file) {
        await clientRef.current!.call("open", { file, maxEntries: MAX_ENTRIES, format: archiveFormat, maxUnpacked: MAX_UNPACKED });
        return clientRef.current!.call("extract", { index: entry.index }, { signal });
      }
      throw e;
    }
  }

  async function download(entry: ZipEntry) {
    setBusy(entry.index);
    setRowError(null);
    try {
      const blob = await extract(entry);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = entry.path.split("/").pop() || "file";
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      setRowError({ index: entry.index, code: ToolError.from(err).code });
    } finally {
      setBusy(null);
    }
  }

  const visible = entries.filter((e) => !isMacMetadata(e));
  const hidden = entries.length - visible.length;
  const files = visible.filter((e) => !e.dir);
  const extractable = files.filter((e) => !entryProblem(e, archiveFormat));
  const totalSize = files.reduce((n, e) => n + e.size, 0);

  async function saveAll() {
    const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
    if (!picker) return;
    let root: FileSystemDirectoryHandle;
    try {
      root = await picker({ mode: "readwrite", id: "tulyra-extract" });
    } catch {
      return; // The user closed the folder picker.
    }
    const controller = new AbortController();
    abortRef.current = controller;
    const total = extractable.reduce((n, e) => n + e.size, 0);
    let done = 0;
    let failed = 0;
    setSavedNote("");
    setPhase({ kind: "saving", done: 0, total });
    try {
      for (const dir of visible.filter((e) => e.dir && e.path)) await folderFor(root, dir.path.split("/").filter(Boolean));
      for (const entry of extractable) {
        if (controller.signal.aborted) throw new ToolError("aborted");
        try {
          const parts = entry.path.split("/");
          const folder = await folderFor(root, parts.slice(0, -1));
          const blob = await extract(entry, controller.signal);
          const handle = await folder.getFileHandle(parts[parts.length - 1], { create: true });
          const writable = await handle.createWritable();
          await writable.write(blob);
          await writable.close();
        } catch (err) {
          if (ToolError.from(err).code === "aborted") throw err;
          failed++;
        }
        done += entry.size;
        setPhase({ kind: "saving", done, total });
      }
      setSavedNote(
        format(failed ? t.savedWithErrors : t.saved, {
          files: plural(locale, extractable.length - failed, common.counts.files),
          folder: root.name,
          failed,
        }),
      );
    } catch (err) {
      setSavedNote(ToolError.from(err).code === "aborted" ? common.errors.aborted : common.errors.unknown);
    } finally {
      abortRef.current = null;
      setPhase({ kind: "ready" });
    }
  }

  function reset() {
    abortRef.current?.abort();
    setFile(null);
    setEntries([]);
    setSavedNote("");
    setPhase({ kind: "empty" });
  }

  const errorText = (code: ToolErrorCode | "too_big") =>
    code === "too_big"
      ? format(t.entryTooBig, { size: formatBytes(MAX_ENTRY_BYTES, locale) })
      : format(common.errors[code], {
          size: formatBytes(code === "archive_too_large" ? MAX_UNPACKED : input.maxFileBytes, locale),
          max: MAX_ENTRIES.toLocaleString(locale),
          min: 1,
          formats: FORMAT_LABEL[archiveFormat],
          pixels: 0,
        });

  if (phase.kind === "empty" || phase.kind === "opening") {
    return (
      <div className="space-y-5">
        <FileDropzone
          accept={[...input.extensions, ...input.mimeTypes].join(",")}
          multiple={false}
          title={ui.dropTitle}
          buttonLabel={ui.addFiles}
          hint={format(common.dropzone.accepted, { formats: FORMAT_LABEL[archiveFormat] })}
          disabled={phase.kind === "opening"}
          onFiles={(f) => void open(f[0])}
        />
        {phase.kind === "opening" && (
          <p className="text-muted flex items-center gap-2 text-sm" role="status">
            <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> {format(t.opening, { name: phase.name })}
          </p>
        )}
        {phase.kind === "empty" && phase.error && (
          <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm">
            <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>
              {file && <strong className="break-all">{file.name}: </strong>}
              {errorText(phase.error)}
            </span>
          </div>
        )}
      </div>
    );
  }

  const saving = phase.kind === "saving";
  return (
    <div className="space-y-5">
      <div className="card p-4 sm:p-5">
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-bold" data-testid="archive-name">
              {file?.name}
            </h2>
            <p className="text-muted text-sm" data-testid="archive-summary">
              {plural(locale, files.length, common.counts.files)} · {formatBytes(totalSize, locale)} {t.uncompressed}
              {hidden > 0 && <> · {format(t.hiddenMac, { count: hidden })}</>}
              {skipped > 0 && <> · {plural(locale, skipped, t.skippedLinks)}</>}
            </p>
          </div>
          <button type="button" className="btn btn-ghost min-h-9 px-2.5 text-sm" onClick={reset} disabled={saving}>
            <RotateCcw size={16} aria-hidden="true" /> {t.otherArchive}
          </button>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {canPickFolder ? (
            <button type="button" className="btn btn-primary" onClick={saveAll} disabled={saving || !extractable.length}>
              <FolderDown size={18} aria-hidden="true" /> {t.saveAll}
            </button>
          ) : (
            <p className="text-muted text-sm">{t.noFolderSupport}</p>
          )}
          {saving && (
            <>
              <p className="text-muted flex items-center gap-2 text-sm" role="status">
                <LoaderCircle size={16} aria-hidden="true" className="animate-spin" />
                {format(t.savingProgress, { done: formatBytes(phase.done, locale), total: formatBytes(phase.total, locale) })}
              </p>
              <button type="button" className="btn btn-secondary" onClick={() => abortRef.current?.abort()}>
                {common.actions.cancel}
              </button>
            </>
          )}
        </div>
        {savedNote && (
          <p role="status" className="mt-3 text-sm font-medium" data-testid="saved-note">
            {savedNote}
          </p>
        )}
      </div>

      {visible.length === 0 ? (
        <p className="card text-muted p-4 text-sm">{t.emptyArchive}</p>
      ) : (
        <div className="card">
          <ul className="divide-border divide-y" data-testid="entry-list">
            {visible.slice(0, VISIBLE_ROWS).map((e) => {
              const problem = entryProblem(e, archiveFormat);
              const slash = e.dir ? -1 : e.path.lastIndexOf("/");
              return (
                <li key={e.index} className="flex items-center gap-3 px-3 py-2 sm:px-4" data-testid="zip-entry">
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    {e.dir ? (
                      <FolderIcon size={18} aria-hidden="true" className="text-accent-text shrink-0" />
                    ) : problem === "encrypted_entry" ? (
                      <Lock size={18} aria-hidden="true" className="text-muted shrink-0" />
                    ) : (
                      <FileIcon size={18} aria-hidden="true" className="text-muted shrink-0" />
                    )}
                    <span className="min-w-0">
                      <span className="block truncate text-sm" title={e.path}>
                        {slash > 0 && <span className="text-muted">{e.path.slice(0, slash + 1)}</span>}
                        {slash > 0 ? e.path.slice(slash + 1) : e.path}
                      </span>
                      {!e.dir && problem && <span className="text-danger block text-xs">{errorText(problem)}</span>}
                      {rowError?.index === e.index && <span className="text-danger block text-xs">{errorText(rowError.code)}</span>}
                    </span>
                  </span>
                  {!e.dir && <span className="text-muted shrink-0 text-xs tabular-nums">{formatBytes(e.size, locale)}</span>}
                  {!e.dir && !problem && (
                    <button
                      type="button"
                      className="btn btn-ghost min-h-9 shrink-0 px-2.5 text-sm"
                      onClick={() => download(e)}
                      disabled={saving || busy !== null}
                      aria-label={format(t.downloadEntry, { name: e.path })}
                    >
                      {busy === e.index ? <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> : <Download size={16} aria-hidden="true" />}
                      <span className="hidden sm:inline">{common.actions.download}</span>
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {visible.length > VISIBLE_ROWS && (
            <p className="text-muted border-border border-t px-4 py-2 text-sm">{format(t.moreEntries, { count: visible.length - VISIBLE_ROWS })}</p>
          )}
        </div>
      )}
    </div>
  );
}

/** The folder at `parts` under `root`, created as needed. */
async function folderFor(root: FileSystemDirectoryHandle, parts: string[]): Promise<FileSystemDirectoryHandle> {
  let dir = root;
  for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: true });
  return dir;
}
