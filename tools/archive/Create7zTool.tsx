"use client";

/**
 * Create 7Z: packs files and folders into a 7z archive with our own LZMA encoder and 7z writer
 * (tools/archive/sevenzip-writer), optionally encrypted with AES-256, in a worker.
 */
import { CircleAlert, Download, Eye, EyeOff, FileIcon, LoaderCircle, PackagePlus, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import { relativePath } from "@/lib/validation/relative-path";
import { WorkerClient } from "@/lib/workers/client";
import type { ToolUiProps } from "@/tools/types";
import type { SevenZipCreateWorkerMethods } from "./sevenzip-create.worker";
import type { SevenZipLevel, SevenZipResult } from "./sevenzip-writer";

type Ui = Record<string, string>;

interface Item {
  id: number;
  file: File;
  path: string;
}
let counter = 0;

function PasswordField({ label, value, onChange, testId, showLabel, hideLabel }: { label: string; value: string; onChange: (v: string) => void; testId: string; showLabel: string; hideLabel: string }) {
  const id = useId();
  const [show, setShow] = useState(false);
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <div className="mt-1 flex gap-2">
        <input id={id} type={show ? "text" : "password"} className="input min-w-0 flex-1 font-mono" value={value} autoComplete="new-password" spellCheck={false} autoCapitalize="off" maxLength={256} onChange={(e) => onChange(e.target.value)} data-testid={testId} />
        <button type="button" className="btn btn-ghost min-h-10 px-3" onClick={() => setShow((s) => !s)} aria-pressed={show} aria-label={show ? hideLabel : showLabel}>
          {show ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
}

export function Create7zTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const [items, setItems] = useState<Item[]>([]);
  const [level, setLevel] = useState<SevenZipLevel>("normal");
  const [solid, setSolid] = useState(true);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [encryptNames, setEncryptNames] = useState(true);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<(SevenZipResult & { url: string; name: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const clientRef = useRef<WorkerClient<SevenZipCreateWorkerMethods> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const nameId = useId();
  const levelId = useId();

  useEffect(() => {
    const client = new WorkerClient<SevenZipCreateWorkerMethods>(() => new Worker(new URL("./sevenzip-create.worker.ts", import.meta.url), { type: "module", name: "sevenzip-create" }));
    clientRef.current = client;
    return () => client.dispose();
  }, []);
  useEffect(() => () => void (result && URL.revokeObjectURL(result.url)), [result]);

  const add = useCallback(
    (files: File[]) => {
      setResult(null);
      setError(null);
      setItems((list) => [...list, ...files.slice(0, Math.max(0, input.maxFiles - list.length)).map((file) => ({ id: ++counter, file, path: relativePath(file) }))]);
    },
    [input.maxFiles],
  );
  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed.length) queueMicrotask(() => add(handed));
  }, [slug, add]);

  const total = items.reduce((n, i) => n + i.file.size, 0);
  const tooBig = total > input.maxTotalBytes;
  const duplicates = new Set(items.map((i) => i.path)).size !== items.length;
  const mismatch = password !== "" && confirm !== password;
  const canRun = items.length > 0 && !tooBig && !duplicates && !mismatch && !busy;
  const outName = sanitizeFileName(name.trim() || (items.length === 1 ? items[0]!.file.name.replace(/\.[^.]+$/, "") : ui.defaultName!), ".7z", "archive");
  const changed = () => setResult(null);

  async function run() {
    if (!canRun) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setError(null);
    setResult(null);
    setBusy({ done: 0, total });
    try {
      const r = await clientRef.current!.call(
        "create",
        { inputs: items.map((i) => ({ path: i.path, file: i.file, lastModified: i.file.lastModified })), options: { level, solid, password: password || undefined, encryptNames: !!password && encryptNames } },
        { signal: controller.signal, onProgress: (done, t) => setBusy({ done, total: t }) },
      );
      setResult({ ...r, url: URL.createObjectURL(r.blob), name: outName });
      recordRecent(slug);
    } catch (e) {
      const err = ToolError.from(e);
      if (err.code !== "aborted") setError(common.errors[err.code] ?? common.errors.unknown);
    } finally {
      abortRef.current = null;
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFiles!} multiple accept="*/*" hint={format(ui.hint!, { size: formatBytes(input.maxTotalBytes, locale) })} compact={items.length > 0} onFiles={add} />
      {items.length > 0 && (
        <div className="card space-y-2 p-3 sm:p-4">
          <div className="flex items-center gap-2">
            <p className="text-sm font-semibold" data-testid="sz-count">
              {format(ui.selected!, { files: plural(locale, items.length, common.counts.files), size: formatBytes(total, locale) })}
            </p>
            <button type="button" className="btn btn-ghost ml-auto min-h-9 px-3 text-sm" onClick={() => (setItems([]), setResult(null))} disabled={!!busy}>
              <X size={16} aria-hidden="true" /> {ui.clearAll}
            </button>
          </div>
          <div className="max-h-56 overflow-auto" tabIndex={0} role="region" aria-label={ui.fileList}>
            <ul className="space-y-1" data-testid="sz-files">
              {items.slice(0, 300).map((i) => (
                <li key={i.id} className="flex items-center gap-2 text-sm">
                  <FileIcon size={14} className="text-muted shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{i.path}</span>
                  <span className="text-muted text-xs tabular-nums">{formatBytes(i.file.size, locale)}</span>
                  <button type="button" className="btn btn-ghost min-h-8 px-2" disabled={!!busy} onClick={() => (setItems((l) => l.filter((x) => x.id !== i.id)), setResult(null))} aria-label={format(ui.remove!, { name: i.path })}>
                    <X size={14} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
            {items.length > 300 && <p className="text-muted mt-1 text-xs">{format(ui.moreFiles!, { count: items.length - 300 })}</p>}
          </div>
          {tooBig && (
            <p role="alert" className="text-danger text-sm" data-testid="sz-too-big">
              {format(common.errors.total_too_large, { size: formatBytes(input.maxTotalBytes, locale) })}
            </p>
          )}
          {duplicates && (
            <p role="alert" className="text-danger text-sm" data-testid="sz-duplicates">
              {ui.duplicates}
            </p>
          )}
        </div>
      )}
      <div className="card space-y-4 p-3 sm:p-4">
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label htmlFor={levelId} className="block text-sm font-semibold">
              {ui.compression}
            </label>
            <select id={levelId} className="input mt-1" value={level} onChange={(e) => (setLevel(e.target.value as SevenZipLevel), changed())} data-testid="sz-level">
              {(["normal", "max", "fast", "store"] as const).map((l) => (
                <option key={l} value={l}>
                  {ui[`level_${l}`]}
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-48 flex-1">
            <label htmlFor={nameId} className="block text-sm font-semibold">
              {ui.name}
            </label>
            <input id={nameId} className="input mt-1 w-full" value={name} placeholder={outName.replace(/\.7z$/, "")} onChange={(e) => (setName(e.target.value.slice(0, 120)), changed())} data-testid="sz-name" />
          </div>
        </div>
        <label className="flex min-h-10 items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1 accent-[var(--color-accent)]" checked={solid} disabled={level === "store"} onChange={(e) => (setSolid(e.target.checked), changed())} data-testid="sz-solid" />
          <span>
            <span className="font-semibold">{ui.solid}</span>
            <span className="text-muted block text-xs">{ui.solidNote}</span>
          </span>
        </label>
        <fieldset className="space-y-3">
          <legend className="text-sm font-semibold">{ui.protect}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <PasswordField label={ui.password!} value={password} onChange={(v) => (setPassword(v), changed())} testId="sz-password" showLabel={ui.showPassword!} hideLabel={ui.hidePassword!} />
            <PasswordField label={ui.confirm!} value={confirm} onChange={(v) => (setConfirm(v), changed())} testId="sz-confirm" showLabel={ui.showPassword!} hideLabel={ui.hidePassword!} />
          </div>
          {mismatch && confirm !== "" && (
            <p className="text-danger text-sm" data-testid="sz-mismatch">
              {ui.mismatch}
            </p>
          )}
          {password.length > 0 && password.length < 8 && <p className="text-warning text-sm">{ui.weak}</p>}
          <label className="flex min-h-10 items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1 accent-[var(--color-accent)]" checked={encryptNames} disabled={!password} onChange={(e) => (setEncryptNames(e.target.checked), changed())} data-testid="sz-encrypt-names" />
            <span>
              <span className="font-semibold">{ui.encryptNames}</span>
              <span className="text-muted block text-xs">{ui.encryptNamesNote}</span>
            </span>
          </label>
        </fieldset>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn btn-primary min-h-11 px-4" onClick={() => void run()} disabled={!canRun} data-testid="sz-run">
            {busy ? <LoaderCircle size={18} className="animate-spin" aria-hidden="true" /> : <PackagePlus size={18} aria-hidden="true" />} {ui.create}
          </button>
          {busy && (
            <>
              <p role="status" className="text-muted text-sm" data-testid="sz-progress">
                {format(ui.working!, { pct: busy.total ? Math.round((busy.done / busy.total) * 100) : 0 })}
              </p>
              <button type="button" className="btn btn-secondary" onClick={() => abortRef.current?.abort()}>
                {common.actions.cancel}
              </button>
            </>
          )}
        </div>
        {error && (
          <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="sz-error">
            <CircleAlert size={18} aria-hidden="true" /> {error}
          </p>
        )}
        {result && (
          <div className="space-y-2" data-testid="result-summary">
            <p role="status" className="text-sm font-semibold" data-testid="sz-done">
              {format(ui.done!, { size: formatBytes(result.blob.size, locale), original: formatBytes(result.size, locale), files: plural(locale, result.files, common.counts.files) })}
            </p>
            <a className="btn btn-primary min-h-11 px-4" href={result.url} download={result.name} data-testid="download-link">
              <Download size={18} aria-hidden="true" /> {result.name}
            </a>
            {password && <p className="text-muted text-xs">{ui.remember}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
