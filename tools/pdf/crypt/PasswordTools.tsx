"use client";

/** Password-protect a PDF (AES-256) and unlock one with a known password; both run in a worker. */
import { CircleAlert, CircleCheck, Download, FileIcon, Info, LoaderCircle, Lock, LockOpen, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { PasswordField } from "@/components/tool-ui/PasswordField";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError, type ToolErrorCode } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import { WorkerClient } from "@/lib/workers/client";
import type { ToolUiProps } from "@/tools/types";
import type { Permissions } from "./protect";
import type { CryptWorkerMethods, UnlockOutcome } from "./worker-api";

type Done = { url: string; name: string; size: number; line: string };

/** One worker for both tools, with the main-thread fallback. */
function useCryptWorker() {
  const ref = useRef<WorkerClient<CryptWorkerMethods> | null>(null);
  useEffect(() => {
    const client = WorkerClient.isSupported() ? new WorkerClient<CryptWorkerMethods>(() => new Worker(new URL("./crypt.worker.ts", import.meta.url), { type: "module", name: "pdf-crypt" })) : null;
    ref.current = client;
    return () => client?.dispose();
  }, []);
  return {
    protect: async (p: CryptWorkerMethods["protect"]["payload"]) => (ref.current ? ref.current.call("protect", p, { transfer: [p.buffer] }) : (await import("./run")).protect(p)),
    unlock: async (p: CryptWorkerMethods["unlock"]["payload"]) => (ref.current ? ref.current.call("unlock", p, { transfer: [p.buffer] }) : (await import("./run")).unlock(p)),
  };
}

/** The picked PDF, with size checks and handed-off files. */
function usePdfFile(slug: string, maxBytes: number) {
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<ToolErrorCode | undefined>();
  const pick = useCallback(
    (f: File | undefined) => {
      if (!f) return;
      setFile(f);
      setError(f.size === 0 ? "empty_file" : f.size > maxBytes ? "file_too_large" : undefined);
    },
    [maxBytes],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => pick(handed));
  }, [slug, pick]);
  return { file, setFile, error, setError, pick };
}

function ErrorLine({ text, testId }: { text: string; testId: string }) {
  return (
    <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid={testId}>
      <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{text}</span>
    </div>
  );
}

function FileLine({ file, testId }: { file: File; testId: string }) {
  const { locale } = useI18n();
  return (
    <p className="flex items-center gap-2 text-sm" data-testid={testId}>
      <FileIcon size={16} aria-hidden="true" className="text-muted shrink-0" />
      <span className="min-w-0 truncate font-medium">{file.name}</span>
      <span className="text-muted shrink-0">{formatBytes(file.size, locale)}</span>
    </p>
  );
}

function DoneCard({ done, title, onReset }: { done: Done; title: string; onReset: () => void }) {
  const { common } = useI18n();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
    return () => URL.revokeObjectURL(done.url);
  }, [done]);
  return (
    <div className="card space-y-5 p-6 sm:p-8">
      <div className="flex items-start gap-3">
        <CircleCheck size={28} aria-hidden="true" className="text-success shrink-0" />
        <div className="min-w-0">
          <h2 ref={heading} tabIndex={-1} className="text-xl font-bold outline-none">
            {title}
          </h2>
          <p className="text-muted break-all text-sm" data-testid="crypt-summary">
            {done.name} · {done.line}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-3">
        <a href={done.url} download={done.name} className="btn btn-primary" data-testid="download-link">
          <Download size={18} aria-hidden="true" /> {common.actions.download}
        </a>
        <button type="button" className="btn btn-ghost" onClick={onReset}>
          <RotateCcw size={18} aria-hidden="true" /> {common.actions.startOver}
        </button>
      </div>
    </div>
  );
}

const outName = (file: File, suffix: string) => sanitizeFileName(`${file.name.replace(/\.pdf$/i, "")}${suffix}`, ".pdf", "document");
const nonAscii = (s: string) => /[^\x20-\x7e]/.test(s);

/* ---------- T024 password-protect PDF ---------- */

export function ProtectPdfTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as Messages["tools"]["password-protect-pdf"]).ui;
  const { common, locale } = useI18n();
  const id = useId();
  const worker = useCryptWorker();
  const { file, setFile, error, setError, pick } = usePdfFile(slug, input.maxFileBytes);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [restrict, setRestrict] = useState(false);
  const [perms, setPerms] = useState<Permissions>({ print: true, copy: false, edit: false });
  const [owner, setOwner] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);

  const mismatch = confirm !== "" && confirm !== password;
  const ownerProblem = restrict && owner !== "" && owner === password;
  const nothingRestricted = restrict && perms.print && perms.copy && perms.edit;
  const canRun = !!file && !error && password.length > 0 && confirm === password && (!restrict || (owner.length > 0 && !ownerProblem && !nothingRestricted)) && !busy;

  async function run() {
    if (!file || !canRun) return;
    setBusy(true);
    try {
      const permissions = restrict ? perms : { print: true, copy: true, edit: true };
      const r = await worker.protect({ buffer: await file.arrayBuffer(), options: { userPassword: password, ownerPassword: restrict ? owner : undefined, permissions } });
      setDone({ url: URL.createObjectURL(new Blob([r.buffer], { type: "application/pdf" })), name: outName(file, ui.suffix), size: r.buffer.byteLength, line: format(ui.resultLine, { size: formatBytes(r.buffer.byteLength, locale) }) });
      recordRecent(slug);
    } catch (err) {
      setError(ToolError.from(err).code);
    } finally {
      setBusy(false);
    }
  }

  const reset = () => {
    setDone(null);
    setFile(null);
    setPassword("");
    setConfirm("");
    setOwner("");
  };
  if (done) return <DoneCard done={done} title={ui.resultTitle} onReset={reset} />;

  const errorText = (code: ToolErrorCode) => (code === "encrypted" ? ui.alreadyEncrypted : format(common.errors[code], { size: formatBytes(input.maxFileBytes, locale), max: 1, min: 1, formats: "PDF", pixels: 0 }));
  const permKeys: (keyof Permissions)[] = ["print", "copy", "edit"];
  return (
    <div className="space-y-5">
      <FileDropzone title={common.pdfMeta.dropTitle} buttonLabel={common.pdfMeta.addFile} hint={common.pdfMeta.hint} accept=".pdf,application/pdf" multiple={false} compact={!!file} disabled={busy} onFiles={(f) => pick(f[0])} />
      {file && <FileLine file={file} testId="crypt-file" />}
      {error && <ErrorLine text={errorText(error)} testId="crypt-error" />}
      {file && !error && (
        <div className="card space-y-4 p-4 sm:p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <PasswordField label={ui.password} value={password} onChange={setPassword} testId="crypt-password" autoComplete="new-password" showLabel={ui.showPassword} hideLabel={ui.hidePassword} describedBy={`${id}-pwhint`} />
            <PasswordField label={ui.confirm} value={confirm} onChange={setConfirm} testId="crypt-confirm" autoComplete="new-password" onEnter={() => void run()} showLabel={ui.showPassword} hideLabel={ui.hidePassword} />
          </div>
          <div id={`${id}-pwhint`} className="space-y-1 text-sm" aria-live="polite">
            {mismatch && (
              <p className="text-danger" data-testid="crypt-mismatch">
                {ui.mismatch}
              </p>
            )}
            {password.length > 0 && password.length < 8 && <p className="text-warning">{ui.weak}</p>}
            {(nonAscii(password) || (restrict && nonAscii(owner))) && (
              <p className="text-muted" data-testid="crypt-nonascii">
                {ui.nonAscii}
              </p>
            )}
          </div>
          <label className="flex items-start gap-2 text-sm font-semibold">
            <input type="checkbox" className="accent-[var(--color-accent)] mt-0.5 size-4" checked={restrict} onChange={(e) => setRestrict(e.target.checked)} data-testid="crypt-restrict" />
            {ui.restrict}
          </label>
          {restrict && (
            <fieldset className="border-border space-y-3 rounded-xl border p-3">
              <legend className="sr-only">{ui.restrict}</legend>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {permKeys.map((k) => (
                  <label key={k} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" className="accent-[var(--color-accent)] size-4" checked={perms[k]} onChange={(e) => setPerms({ ...perms, [k]: e.target.checked })} data-testid={`crypt-allow-${k}`} />
                    {ui.allow[k]}
                  </label>
                ))}
              </div>
              <PasswordField label={ui.ownerPassword} value={owner} onChange={setOwner} testId="crypt-owner" autoComplete="new-password" showLabel={ui.showPassword} hideLabel={ui.hidePassword} />
              {ownerProblem && <p className="text-danger text-sm">{ui.ownerSame}</p>}
              {nothingRestricted && <p className="text-muted text-sm">{ui.nothingRestricted}</p>}
              <p className="text-muted text-xs">{ui.permissionsNote}</p>
            </fieldset>
          )}
          <p className="text-muted flex items-start gap-2 text-xs">
            <Info size={14} aria-hidden="true" className="mt-0.5 shrink-0" /> {ui.note}
          </p>
          <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={!canRun} data-testid="crypt-run">
            {busy ? <LoaderCircle size={18} aria-hidden="true" className="animate-spin" /> : <Lock size={18} aria-hidden="true" />}
            {busy ? common.pdfMeta.working : ui.run}
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------- T025 unlock PDF with a known password ---------- */

export function UnlockPdfTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as Messages["tools"]["unlock-pdf-with-known-password"]).ui;
  const { common, locale } = useI18n();
  const worker = useCryptWorker();
  const { file, setFile, error, setError, pick } = usePdfFile(slug, input.maxFileBytes);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Exclude<UnlockOutcome["kind"], "unlocked"> | null>(null);
  const [done, setDone] = useState<Done | null>(null);

  async function run() {
    if (!file || error || busy) return;
    setBusy(true);
    setOutcome(null);
    try {
      const r = await worker.unlock({ buffer: await file.arrayBuffer(), password });
      if (r.kind !== "unlocked") setOutcome(r.kind);
      else {
        setDone({ url: URL.createObjectURL(new Blob([r.buffer], { type: "application/pdf" })), name: outName(file, ui.suffix), size: r.buffer.byteLength, line: format(ui.resultLine, { method: r.method, count: r.pages, size: formatBytes(r.buffer.byteLength, locale) }) });
        recordRecent(slug);
      }
    } catch (err) {
      setError(ToolError.from(err).code);
    } finally {
      setBusy(false);
    }
  }

  const reset = () => {
    setDone(null);
    setFile(null);
    setPassword("");
    setOutcome(null);
  };
  if (done) return <DoneCard done={done} title={ui.resultTitle} onReset={reset} />;

  const errorText = (code: ToolErrorCode) => format(common.errors[code], { size: formatBytes(input.maxFileBytes, locale), max: 1, min: 1, formats: "PDF", pixels: 0 });
  return (
    <div className="space-y-5">
      <FileDropzone
        title={common.pdfMeta.dropTitle}
        buttonLabel={common.pdfMeta.addFile}
        hint={common.pdfMeta.hint}
        accept=".pdf,application/pdf"
        multiple={false}
        compact={!!file}
        disabled={busy}
        onFiles={(f) => {
          setOutcome(null);
          pick(f[0]);
        }}
      />
      {file && <FileLine file={file} testId="crypt-file" />}
      {error && <ErrorLine text={errorText(error)} testId="crypt-error" />}
      {outcome && <ErrorLine text={ui.outcomes[outcome]} testId={`crypt-${outcome.replace("_", "-")}`} />}
      {file && !error && outcome !== "not_encrypted" && outcome !== "unsupported" && (
        <div className="card space-y-4 p-4 sm:p-5">
          <PasswordField
            label={outcome === "needs_owner" ? ui.ownerPassword : ui.password}
            value={password}
            onChange={(v) => {
              setPassword(v);
              if (outcome === "wrong_password") setOutcome(null);
            }}
            testId="crypt-password"
            autoComplete="off"
            onEnter={() => void run()}
            showLabel={ui.showPassword}
            hideLabel={ui.hidePassword}
          />
          <p className="text-muted text-xs">{ui.note}</p>
          <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={busy} data-testid="crypt-run">
            {busy ? <LoaderCircle size={18} aria-hidden="true" className="animate-spin" /> : <LockOpen size={18} aria-hidden="true" />}
            {busy ? common.pdfMeta.working : ui.run}
          </button>
        </div>
      )}
    </div>
  );
}
