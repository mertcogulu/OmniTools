"use client";

/**
 * Extract 7Z: lists a 7z archive (asking for the password first when its file list is
 * encrypted), then extracts files one at a time, saves everything into a folder, or repacks
 * everything as a ZIP, all in a worker with our own 7z reader (tools/archive/sevenzip).
 */
import { CircleAlert, Download, FileArchive, FileIcon, FolderDown, FolderIcon, KeyRound, LoaderCircle, Lock, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError } from "@/lib/validation/errors";
import { WorkerClient } from "@/lib/workers/client";
import type { ToolUiProps } from "@/tools/types";
import { canPickFolder as browserCanPickFolder, downloadBlob, pickFolder, writeToFolder } from "./save-folder";
import type { SevenZipEntry } from "./sevenzip";
import type { SevenZipWorkerMethods } from "./sevenzip.worker";

type Ui = Record<string, string>;
const MAX_ENTRIES = 50_000;
const VISIBLE_ROWS = 500;
const isMacMetadata = (e: SevenZipEntry) => e.path.startsWith("__MACOSX/") || /(^|\/)\.DS_Store$/.test(e.path) || /(^|\/)\._[^/]+$/.test(e.path);

type Phase =
  | { kind: "empty"; error?: string }
  | { kind: "opening"; name: string }
  | { kind: "locked"; error?: string }
  | { kind: "ready" }
  | { kind: "working"; what: "save" | "zip"; done: number; total: number };

export function Extract7zTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { locale, common } = useI18n();
  const t = common.zipTool;
  const [file, setFile] = useState<File | null>(null);
  const [entries, setEntries] = useState<SevenZipEntry[]>([]);
  const [headerEncrypted, setHeaderEncrypted] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: "empty" });
  const [password, setPassword] = useState("");
  /** The password that opened the archive or last extracted a file; sent with every request. */
  const [usedPassword, setUsedPassword] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState<number | null>(null);
  const [rowError, setRowError] = useState<{ index: number; text: string } | null>(null);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const [canPick, setCanPick] = useState(false);
  const clientRef = useRef<WorkerClient<SevenZipWorkerMethods> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const client = new WorkerClient<SevenZipWorkerMethods>(() => new Worker(new URL("./sevenzip.worker.ts", import.meta.url), { type: "module", name: "sevenzip" }));
    clientRef.current = client;
    queueMicrotask(() => setCanPick(browserCanPickFolder()));
    return () => client.dispose();
  }, []);

  const errorText = useCallback(
    (err: unknown): string => {
      const e = ToolError.from(err);
      if (e.code === "corrupt_archive" && e.detail === "password") return ui.wrongPassword!;
      if (e.code === "encrypted") return ui.needPassword!;
      if (e.code === "unsupported_method") return format(ui.unsupported!, { method: e.detail ?? "?" });
      if (e.code === "archive_too_large") return format(ui.blockTooBig!, { size: formatBytes(2 * 1024 ** 3, locale) });
      if (e.code === "wrong_format") return ui.notSevenZip!;
      if (e.code === "too_many_entries") return format(common.errors.too_many_entries, { max: MAX_ENTRIES.toLocaleString(locale) });
      if (e.code === "corrupt_archive") return e.detail === "truncated" ? ui.truncated! : ui.damaged!;
      if (e.code === "out_of_memory" || e.code === "aborted" || e.code === "worker_unavailable") return common.errors[e.code];
      return common.errors.unknown;
    },
    [common.errors, locale, ui],
  );

  const open = useCallback(
    async (next: File, pw?: string) => {
      setFile(next);
      setEntries([]);
      setNote(null);
      setRowError(null);
      if (next.size === 0) return setPhase({ kind: "empty", error: common.errors.empty_file });
      if (next.size > input.maxFileBytes) return setPhase({ kind: "empty", error: format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }) });
      const head = new Uint8Array(await next.slice(0, 6).arrayBuffer());
      if (![0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c].every((b, i) => head[i] === b)) return setPhase({ kind: "empty", error: ui.notSevenZip });
      setPhase({ kind: "opening", name: next.name });
      try {
        const r = await clientRef.current!.call("open", { file: next, password: pw, maxEntries: MAX_ENTRIES });
        setEntries(r.entries);
        setHeaderEncrypted(r.headerEncrypted);
        setUsedPassword(pw);
        setPhase({ kind: "ready" });
        recordRecent(slug);
      } catch (err) {
        const e = ToolError.from(err);
        if (e.code === "encrypted") return setPhase({ kind: "locked" });
        if (pw !== undefined && e.code === "corrupt_archive" && e.detail === "password") return setPhase({ kind: "locked", error: ui.wrongPassword });
        setPhase({ kind: "empty", error: errorText(err) });
      }
    },
    [common.errors, errorText, input.maxFileBytes, locale, slug, ui],
  );

  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed.length) queueMicrotask(() => void open(handed[0]!));
  }, [slug, open]);

  const visible = entries.filter((e) => !isMacMetadata(e) && !e.anti);
  const hidden = entries.filter(isMacMetadata).length;
  const files = visible.filter((e) => !e.dir);
  const encrypted = files.some((e) => e.encrypted);
  const extractable = files.filter((e) => e.supported);
  const totalSize = files.reduce((n, e) => n + e.size, 0);
  const methods = [...new Set(files.flatMap((e) => e.methods))];
  /** Password for files: the typed one, else the one that opened the headers. */
  const filePassword = () => (encrypted ? password || usedPassword : undefined);

  /** Calls the worker; after a cancel it restarted, so the archive is opened again first. */
  async function call<M extends "extract" | "zip">(method: M, payload: SevenZipWorkerMethods[M]["payload"], signal?: AbortSignal, onProgress?: (d: number, t: number) => void): Promise<SevenZipWorkerMethods[M]["result"]> {
    const client = clientRef.current!;
    try {
      return await client.call(method, payload, { signal, onProgress });
    } catch (err) {
      const e = ToolError.from(err);
      if (e.code === "unknown" && e.detail === "no open archive" && file) {
        await client.call("open", { file, password: usedPassword, maxEntries: MAX_ENTRIES });
        return client.call(method, payload, { signal, onProgress });
      }
      throw e;
    }
  }

  async function download(e: SevenZipEntry) {
    if (e.encrypted && !filePassword()) return setRowError({ index: e.index, text: ui.needPassword! });
    setBusy(e.index);
    setRowError(null);
    try {
      const blob = await call("extract", { index: e.index, password: filePassword() });
      downloadBlob(blob, e.path.split("/").pop() || "file");
    } catch (err) {
      setRowError({ index: e.index, text: errorText(err) });
    } finally {
      setBusy(null);
    }
  }

  async function saveAll() {
    if (encrypted && !filePassword()) return setNote({ text: ui.needPassword!, error: true });
    const root = await pickFolder("tulyra-extract-7z");
    if (!root) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setNote(null);
    const total = extractable.reduce((n, e) => n + e.size, 0);
    setPhase({ kind: "working", what: "save", done: 0, total });
    try {
      for (const dir of visible.filter((e) => e.dir && e.path)) {
        let d = root;
        for (const part of dir.path.split("/").filter(Boolean)) d = await d.getDirectoryHandle(part, { create: true });
      }
      // Folder order, so each solid block is decoded once.
      const ordered = [...extractable].sort((a, b) => a.folder - b.folder || a.offset - b.offset);
      let done = 0;
      let failed = 0;
      for (const e of ordered) {
        if (controller.signal.aborted) throw new ToolError("aborted");
        try {
          const blob = await call("extract", { index: e.index, password: filePassword() }, controller.signal);
          const r = await writeToFolder(root, [{ path: e.path, blob }], () => {}, controller.signal);
          failed += r.failed;
        } catch (err) {
          const x = ToolError.from(err);
          if (x.code === "aborted" || x.detail === "password") throw x;
          failed++;
        }
        done += e.size;
        setPhase({ kind: "working", what: "save", done, total });
      }
      setNote({ text: format(failed ? t.savedWithErrors : t.saved, { files: plural(locale, ordered.length - failed, common.counts.files), folder: root.name, failed }), error: failed > 0 });
    } catch (err) {
      setNote({ text: errorText(err), error: true });
    } finally {
      abortRef.current = null;
      setPhase({ kind: "ready" });
    }
  }

  async function zipAll() {
    if (encrypted && !filePassword()) return setNote({ text: ui.needPassword!, error: true });
    const controller = new AbortController();
    abortRef.current = controller;
    setNote(null);
    setPhase({ kind: "working", what: "zip", done: 0, total: 1 });
    try {
      const r = await call("zip", { indices: extractable.map((e) => e.index), password: filePassword() }, controller.signal, (done, total) => setPhase({ kind: "working", what: "zip", done, total }));
      downloadBlob(r.blob, `${file?.name.replace(/\.7z$/i, "") || "archive"}.zip`);
      setNote({ text: r.failed ? format(ui.zippedWithErrors!, { failed: r.failed }) : ui.zipped!, error: r.failed > 0 });
    } catch (err) {
      setNote({ text: errorText(err), error: true });
    } finally {
      abortRef.current = null;
      setPhase({ kind: "ready" });
    }
  }

  function reset() {
    abortRef.current?.abort();
    setFile(null);
    setEntries([]);
    setPassword("");
    setUsedPassword(undefined);
    setNote(null);
    setPhase({ kind: "empty" });
  }

  if (phase.kind === "empty" || phase.kind === "opening" || phase.kind === "locked") {
    return (
      <div className="space-y-5">
        <FileDropzone accept={[...input.extensions, ...input.mimeTypes].join(",")} multiple={false} title={ui.dropTitle!} buttonLabel={ui.addFile!} hint={ui.hint} compact={phase.kind === "locked"} disabled={phase.kind === "opening"} onFiles={(f) => f[0] && void open(f[0])} />
        {phase.kind === "opening" && (
          <p className="text-muted flex items-center gap-2 text-sm" role="status">
            <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> {format(t.opening, { name: phase.name })}
          </p>
        )}
        {phase.kind === "locked" && file && (
          <div className="card space-y-3 p-4 sm:p-5" data-testid="sevenzip-locked">
            <p className="flex items-start gap-2 text-sm">
              <Lock size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>
                <strong className="break-all">{file.name}: </strong>
                {ui.headerLocked}
              </span>
            </p>
            <PasswordForm ui={ui} value={password} onChange={setPassword} onSubmit={() => void open(file, password)} error={phase.error} />
          </div>
        )}
        {phase.kind === "empty" && phase.error && (
          <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid="sevenzip-error">
            <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>
              {file && <strong className="break-all">{file.name}: </strong>}
              {phase.error}
            </span>
          </div>
        )}
      </div>
    );
  }

  const working = phase.kind === "working";
  return (
    <div className="space-y-5">
      <div className="card space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-bold" data-testid="archive-name">
              {file?.name}
            </h2>
            <p className="text-muted text-sm" data-testid="archive-summary">
              {plural(locale, files.length, common.counts.files)} · {formatBytes(totalSize, locale)} {t.uncompressed}
              {methods.length > 0 && <> · {methods.join(" + ")}</>}
              {hidden > 0 && <> · {format(t.hiddenMac, { count: hidden })}</>}
            </p>
          </div>
          <button type="button" className="btn btn-ghost min-h-9 px-2.5 text-sm" onClick={reset} disabled={working}>
            <RotateCcw size={16} aria-hidden="true" /> {t.otherArchive}
          </button>
        </div>
        {encrypted && !headerEncrypted && (
          <div className="space-y-2" data-testid="sevenzip-files-locked">
            <p className="flex items-center gap-2 text-sm">
              <Lock size={16} aria-hidden="true" /> {ui.filesLocked}
            </p>
            <PasswordForm ui={ui} value={password} onChange={setPassword} onSubmit={() => setNote(null)} />
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          {canPick && (
            <button type="button" className="btn btn-primary" onClick={saveAll} disabled={working || !extractable.length}>
              <FolderDown size={18} aria-hidden="true" /> {t.saveAll}
            </button>
          )}
          <button type="button" className={canPick ? "btn btn-secondary" : "btn btn-primary"} onClick={zipAll} disabled={working || !extractable.length} data-testid="zip-all">
            <FileArchive size={18} aria-hidden="true" /> {ui.zipAll}
          </button>
          {working && (
            <>
              <p className="text-muted flex items-center gap-2 text-sm" role="status">
                <LoaderCircle size={16} aria-hidden="true" className="animate-spin" />
                {phase.what === "save" ? format(t.savingProgress, { done: formatBytes(phase.done, locale), total: formatBytes(phase.total, locale) }) : format(ui.zipping!, { percent: Math.round((phase.done / Math.max(1, phase.total)) * 100) })}
              </p>
              <button type="button" className="btn btn-secondary" onClick={() => abortRef.current?.abort()}>
                {common.actions.cancel}
              </button>
            </>
          )}
        </div>
        {note && (
          <p role={note.error ? "alert" : "status"} className={`text-sm font-medium ${note.error ? "text-danger" : ""}`} data-testid="saved-note">
            {note.text}
          </p>
        )}
      </div>

      {visible.length === 0 ? (
        <p className="card text-muted p-4 text-sm">{t.emptyArchive}</p>
      ) : (
        <div className="card">
          <ul className="divide-border divide-y" data-testid="entry-list">
            {visible.slice(0, VISIBLE_ROWS).map((e) => {
              const slash = e.dir ? -1 : e.path.lastIndexOf("/");
              return (
                <li key={e.index} className="flex items-center gap-3 px-3 py-2 sm:px-4" data-testid="sevenzip-entry">
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    {e.dir ? (
                      <FolderIcon size={18} aria-hidden="true" className="text-accent-text shrink-0" />
                    ) : e.encrypted ? (
                      <Lock size={18} aria-label={ui.lockedFile} className="text-muted shrink-0" />
                    ) : (
                      <FileIcon size={18} aria-hidden="true" className="text-muted shrink-0" />
                    )}
                    <span className="min-w-0">
                      <span className="block truncate text-sm" title={e.path}>
                        {slash > 0 && <span className="text-muted">{e.path.slice(0, slash + 1)}</span>}
                        {slash > 0 ? e.path.slice(slash + 1) : e.path}
                      </span>
                      {!e.dir && !e.supported && <span className="text-danger block text-xs">{format(ui.unsupported!, { method: e.methods.join(" + ") })}</span>}
                      {rowError?.index === e.index && <span className="text-danger block text-xs">{rowError.text}</span>}
                    </span>
                  </span>
                  {!e.dir && <span className="text-muted shrink-0 text-xs tabular-nums">{formatBytes(e.size, locale)}</span>}
                  {!e.dir && e.supported && (
                    <button type="button" className="btn btn-ghost min-h-9 shrink-0 px-2.5 text-sm" onClick={() => download(e)} disabled={working || busy !== null} aria-label={format(t.downloadEntry, { name: e.path })}>
                      {busy === e.index ? <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> : <Download size={16} aria-hidden="true" />}
                      <span className="hidden sm:inline">{common.actions.download}</span>
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {visible.length > VISIBLE_ROWS && <p className="text-muted border-border border-t px-4 py-2 text-sm">{format(ui.moreEntries!, { count: visible.length - VISIBLE_ROWS })}</p>}
        </div>
      )}
    </div>
  );
}

function PasswordForm({ ui, value, onChange, onSubmit, error }: { ui: Ui; value: string; onChange: (v: string) => void; onSubmit: () => void; error?: string }) {
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(ev) => {
        ev.preventDefault();
        onSubmit();
      }}
    >
      <label className="min-w-0 flex-1 space-y-1">
        <span className="text-sm font-medium">{ui.passwordLabel}</span>
        <input type="password" className="input w-full" value={value} onChange={(ev) => onChange(ev.target.value)} autoComplete="off" maxLength={256} data-testid="sevenzip-password" aria-invalid={!!error} />
      </label>
      <button type="submit" className="btn btn-secondary" disabled={!value}>
        <KeyRound size={16} aria-hidden="true" /> {ui.usePassword}
      </button>
      {error && (
        <p role="alert" className="text-danger w-full text-sm" data-testid="sevenzip-password-error">
          {error}
        </p>
      )}
    </form>
  );
}
