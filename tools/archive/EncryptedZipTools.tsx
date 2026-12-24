"use client";

/** Create a password-protected ZIP and extract one. Key derivation and encryption run in a worker in this browser. */
import { CircleAlert, Download, Eye, EyeOff, FileIcon, LoaderCircle, Lock, LockOpen, X } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import { relativePath } from "@/lib/validation/relative-path";
import type { ToolUiProps } from "@/tools/types";
import { createZipCryptoClient } from "./client";
import type { CryptoEntry } from "./zip-crypto-api";
import type { ZipEncryption } from "./zip-crypto";

type Ui = Record<string, string>;
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;

/** One worker client per tool; WorkerClient starts its worker on the first call and again after dispose. */
function useCryptoClient() {
  const [client] = useState(createZipCryptoClient);
  useEffect(() => () => client.dispose(), [client]);
  return client;
}

function useBlobUrl(blob: Blob | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) return;
    const u = URL.createObjectURL(blob);
    queueMicrotask(() => setUrl(u));
    return () => {
      URL.revokeObjectURL(u);
      setUrl(null);
    };
  }, [blob]);
  return url;
}

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Alert({ text, testId }: { text: string | null; testId: string }) {
  if (!text) return null;
  return (
    <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid={testId}>
      <CircleAlert size={18} aria-hidden="true" /> {text}
    </p>
  );
}

function PasswordField({ label, value, onChange, testId, autoComplete, onEnter, showLabel, hideLabel }: { label: string; value: string; onChange: (v: string) => void; testId: string; autoComplete: string; onEnter?: () => void; showLabel: string; hideLabel: string }) {
  const id = useId();
  const [show, setShow] = useState(false);
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <div className="mt-1 flex gap-2">
        <input
          id={id}
          type={show ? "text" : "password"}
          className="input min-w-0 flex-1 font-mono"
          value={value}
          autoComplete={autoComplete}
          spellCheck={false}
          autoCapitalize="off"
          maxLength={256}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && onEnter) {
              e.preventDefault();
              onEnter();
            }
          }}
          data-testid={testId}
        />
        <button type="button" className="btn btn-ghost min-h-10 px-3" onClick={() => setShow((s) => !s)} aria-pressed={show} aria-label={show ? hideLabel : showLabel}>
          {show ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
}

const errorText = (e: unknown, errors: Record<string, string>) => errors[ToolError.from(e).code] ?? errors.unknown!;

/* ---------- T112 create encrypted ZIP ---------- */

interface Item {
  id: number;
  file: File;
  path: string;
}
let counter = 0;

export function CreateEncryptedZipTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const { common, locale } = useI18n();
  const client = useCryptoClient();
  const [items, setItems] = useState<Item[]>([]);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [encryption, setEncryption] = useState<ZipEncryption>("aes256");
  const [level, setLevel] = useState<0 | 6 | 9>(6);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<Blob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const url = useBlobUrl(result);
  const nameId = useId();

  const add = useCallback(
    (files: File[]) => {
      setResult(null);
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
  const mismatch = confirm !== "" && confirm !== password;
  const weak = password.length > 0 && password.length < 8;
  const canRun = items.length > 0 && password.length > 0 && confirm === password && !tooBig && !busy;
  const outName = sanitizeFileName(name.trim() || (items.length === 1 ? items[0]!.file.name.replace(/\.[^.]+$/, "") : ui.defaultName!), ".zip", "archive");

  async function run() {
    if (!canRun) return;
    setError(null);
    setResult(null);
    setBusy({ done: 0, total });
    try {
      const blob = await client.call(
        "create",
        { inputs: items.map((i) => ({ file: i.file, path: i.path, lastModified: i.file.lastModified })), password, encryption, level },
        { onProgress: (done, t) => setBusy({ done, total: t }) },
      );
      setResult(blob);
      recordRecent(slug);
    } catch (e) {
      setError(errorText(e, common.errors));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFiles!} multiple accept="*/*" hint={format(ui.hint!, { size: formatBytes(input.maxTotalBytes, locale) })} compact={items.length > 0} onFiles={add} />
      {items.length > 0 && (
        <div className="card space-y-2 p-3 sm:p-4">
          <div className="flex items-center gap-2">
            <p className="text-sm font-semibold" data-testid="ez-count">
              {format(ui.selected!, { n: items.length, size: formatBytes(total, locale) })}
            </p>
            <button type="button" className="btn btn-ghost ml-auto min-h-9 px-3 text-sm" onClick={() => (setItems([]), setResult(null))}>
              <X size={16} aria-hidden="true" /> {ui.clearAll}
            </button>
          </div>
          <div className="max-h-56 overflow-auto" tabIndex={0} role="region" aria-label={ui.fileList}>
          <ul className="space-y-1" data-testid="ez-files">
            {items.slice(0, 300).map((i) => (
              <li key={i.id} className="flex items-center gap-2 text-sm">
                <FileIcon size={14} className="text-muted shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{i.path}</span>
                <span className="text-muted text-xs tabular-nums">{formatBytes(i.file.size, locale)}</span>
                <button type="button" className="btn btn-ghost min-h-8 px-2" onClick={() => (setItems((l) => l.filter((x) => x.id !== i.id)), setResult(null))} aria-label={format(ui.remove!, { name: i.path })}>
                  <X size={14} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
          </div>
          {tooBig && <Alert text={format(common.errors.total_too_large, { size: formatBytes(input.maxTotalBytes, locale) })} testId="ez-too-big" />}
        </div>
      )}
      <div className="card space-y-3 p-3 sm:p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <PasswordField label={ui.password!} value={password} onChange={(v) => (setPassword(v), setResult(null))} testId="ez-password" autoComplete="new-password" showLabel={ui.showPassword!} hideLabel={ui.hidePassword!} />
          <PasswordField label={ui.confirm!} value={confirm} onChange={(v) => (setConfirm(v), setResult(null))} testId="ez-confirm" autoComplete="new-password" onEnter={() => void run()} showLabel={ui.showPassword!} hideLabel={ui.hidePassword!} />
        </div>
        {mismatch && <p className="text-danger text-sm" data-testid="ez-mismatch">{ui.mismatch}</p>}
        {weak && <p className="text-warning text-sm">{ui.weak}</p>}
        <fieldset className="space-y-1">
          <legend className="text-sm font-semibold">{ui.encryption}</legend>
          {(["aes256", "zipcrypto"] as const).map((e) => (
            <label key={e} className="flex min-h-10 items-start gap-2 text-sm">
              <input type="radio" name="ez-enc" className="mt-1 accent-[var(--color-accent)]" checked={encryption === e} onChange={() => setEncryption(e)} data-testid={`ez-${e}`} />
              <span>
                <span className="font-semibold">{ui[`enc_${e}`]}</span>
                <span className="text-muted block text-xs">{ui[`enc_${e}_note`]}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label htmlFor={`${nameId}-l`} className="block text-sm font-semibold">
              {ui.compression}
            </label>
            <select id={`${nameId}-l`} className="input mt-1" value={level} onChange={(e) => setLevel(Number(e.target.value) as 0 | 6 | 9)} data-testid="ez-level">
              <option value={6}>{ui.level_normal}</option>
              <option value={9}>{ui.level_max}</option>
              <option value={0}>{ui.level_store}</option>
            </select>
          </div>
          <div className="min-w-48 flex-1">
            <label htmlFor={nameId} className="block text-sm font-semibold">
              {ui.name}
            </label>
            <input id={nameId} className="input mt-1 w-full" value={name} placeholder={outName.replace(/\.zip$/, "")} onChange={(e) => setName(e.target.value.slice(0, 120))} data-testid="ez-name" />
          </div>
        </div>
        <button type="button" className="btn btn-primary min-h-11 px-4" onClick={() => void run()} disabled={!canRun} data-testid="ez-run">
          {busy ? <LoaderCircle size={18} className="animate-spin" aria-hidden="true" /> : <Lock size={18} aria-hidden="true" />} {ui.create}
        </button>
        {busy && (
          <p role="status" className="text-muted text-sm">
            {format(ui.working!, { pct: busy.total ? Math.round((busy.done / busy.total) * 100) : 0 })}
          </p>
        )}
        <Alert text={error} testId="ez-error" />
        {result && url && (
          <div className="space-y-2" data-testid="result-summary">
            <p role="status" className="text-sm font-semibold">
              {format(ui.done!, { size: formatBytes(result.size, locale) })}
            </p>
            <a className="btn btn-primary min-h-11 px-4" href={url} download={outName} data-testid="download-link">
              <Download size={18} aria-hidden="true" /> {outName}
            </a>
            <p className="text-muted text-xs">{ui.remember}</p>
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------- T113 extract encrypted ZIP ---------- */

export function ExtractEncryptedZipTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const { common, locale } = useI18n();
  const client = useCryptoClient();
  const [archive, setArchive] = useState<{ name: string; entries: CryptoEntry[] } | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unlocked, setUnlocked] = useState<string | null>(null);
  const [all, setAll] = useState<Blob | null>(null);
  const allUrl = useBlobUrl(all);

  const open = useCallback(
    async (file: File) => {
      setError(null);
      setArchive(null);
      setUnlocked(null);
      setAll(null);
      if (file.size > input.maxFileBytes) return setError(format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }));
      setBusy(true);
      try {
        const entries = await client.call("open", { file, maxEntries: 20_000 });
        setArchive({ name: file.name.replace(/\.zip$/i, "") || "archive", entries });
        recordRecent(slug);
      } catch (e) {
        setError(errorText(e, common.errors));
      } finally {
        setBusy(false);
      }
    },
    [client, common.errors, input.maxFileBytes, locale, slug],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => void open(handed));
  }, [slug, open]);

  const files = archive?.entries.filter((e) => !e.dir && e.path) ?? [];
  const encrypted = files.filter((e) => e.encryption !== "none").length;
  const reasonText = (reason: string, path?: string) => format(ui[`fail_${reason}`] ?? ui.fail_corrupt!, { name: path ?? "" });

  async function unlock() {
    if (!archive || busy) return;
    setBusy(true);
    setError(null);
    setAll(null);
    try {
      const r = await client.call("extractAll", { password });
      if (r.ok) {
        setUnlocked(password);
        setAll(r.blob ?? null);
      } else {
        setUnlocked(null);
        setError(reasonText(r.reason, r.path));
      }
    } catch (e) {
      setError(errorText(e, common.errors));
    } finally {
      setBusy(false);
    }
  }
  async function one(e: CryptoEntry) {
    if (unlocked === null) return;
    const r = await client.call("extract", { index: e.index, password: unlocked });
    if (r.ok) saveBlob(r.blob, e.path.split("/").pop() || "file");
    else setError(reasonText(r.reason, e.path));
  }

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} multiple={false} accept=".zip,application/zip" hint={ui.hint!} compact={!!archive} disabled={busy} onFiles={(f) => f[0] && void open(f[0])} />
      <Alert text={error} testId="dz-error" />
      {archive && (
        <div className="card space-y-3 p-3 sm:p-4">
          <p className="text-sm font-semibold" data-testid="dz-summary">
            {format(ui.summary!, { n: files.length, enc: encrypted })}
          </p>
          {encrypted === 0 && files.length > 0 && <p className="text-muted text-sm">{ui.notEncrypted}</p>}
          {unlocked === null ? (
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-56 flex-1">
                <PasswordField label={ui.password!} value={password} onChange={setPassword} testId="dz-password" autoComplete="off" onEnter={() => void unlock()} showLabel={ui.showPassword!} hideLabel={ui.hidePassword!} />
              </div>
              <button type="button" className="btn btn-primary min-h-10 px-4" onClick={() => void unlock()} disabled={busy || files.length === 0} data-testid="dz-unlock">
                {busy ? <LoaderCircle size={18} className="animate-spin" aria-hidden="true" /> : <LockOpen size={18} aria-hidden="true" />} {ui.unlock}
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <p role="status" className="text-sm font-semibold" data-testid="dz-unlocked">
                {format(ui.unlocked!, { n: files.length })}
              </p>
              {allUrl && (
                <a className="btn btn-primary min-h-10 px-4" href={allUrl} download={sanitizeFileName(`${archive.name}-unlocked`, ".zip", "archive")} data-testid="download-link">
                  <Download size={18} aria-hidden="true" /> {ui.downloadAll}
                </a>
              )}
            </div>
          )}
          <div className="max-h-80 overflow-auto" tabIndex={0} role="region" aria-label={ui.fileList}>
          <ul className="space-y-1" data-testid="dz-files">
            {files.slice(0, 500).map((e) => (
              <li key={e.index} className="flex items-center gap-2 text-sm">
                {e.encryption === "none" ? <FileIcon size={14} className="text-muted shrink-0" aria-hidden="true" /> : <Lock size={14} className="text-muted shrink-0" aria-hidden="true" />}
                <span className="min-w-0 flex-1 truncate">{e.path}</span>
                <span className="text-muted text-xs">{e.encryption === "aes" ? `AES-${e.bits}` : e.encryption === "zipcrypto" ? "ZipCrypto" : e.encryption === "other" ? ui.otherEnc : ""}</span>
                <span className="text-muted text-xs tabular-nums">{formatBytes(e.size, locale)}</span>
                {unlocked !== null && (
                  <button type="button" className="btn btn-ghost min-h-8 px-2" onClick={() => void one(e)} aria-label={format(ui.downloadOne!, { name: e.path })}>
                    <Download size={14} aria-hidden="true" />
                  </button>
                )}
              </li>
            ))}
          </ul>
          </div>
          {files.length > 500 && <p className="text-muted text-xs">{format(ui.more!, { n: files.length - 500 })}</p>}
        </div>
      )}
    </div>
  );
}
