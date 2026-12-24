"use client";

/** AES-GCM file encryptor/decryptor, password strength and entropy estimators, CSP and Permissions-Policy builders. */
import { CircleAlert, Download, Eye, EyeOff, FileIcon, LoaderCircle, Lock, RotateCcw, Unlock } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { format, formatBytes } from "@/lib/i18n/format";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { sanitizeFileName } from "@/lib/validation/files";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { formatNumber, parseNumber } from "@/tools/units/units";
import {
  ATTACKS,
  buildCsp,
  buildPermissionsPolicy,
  crackSeconds,
  CSP_DIRECTIVES,
  CSP_KEYWORDS,
  cspSnippets,
  decryptFile,
  ENC_EXTENSION,
  encryptFile,
  entropyBits,
  humanDuration,
  isEncrypted,
  parseCsp,
  passwordStrength,
  PERMISSIONS,
  type Attack,
  type CharClass,
  type CspDirective,
  type CspPolicy,
  type Permission,
  type PermissionRule,
  CHAR_CLASSES,
} from "./security";

type Ui = Record<string, string> & { [k: string]: string | Record<string, string> };
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;
const sub = (ui: Ui, key: string) => (ui[key] ?? {}) as Record<string, string>;

/* ---------- shared ---------- */

function Snippet({ label, text, testId }: { label: string; text: string; testId: string }) {
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <span className="text-sm font-semibold">{label}</span>
        <span className="ml-auto">
          <CopyButton text={text} />
        </span>
      </div>
      <pre className="bg-surface-2 rounded-lg p-3 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]" data-testid={testId}>
        {text}
      </pre>
    </div>
  );
}

const METER = ["bg-[var(--color-danger)]", "bg-[var(--color-danger)]", "bg-[var(--color-warning,#d97706)]", "bg-[var(--color-success)]", "bg-[var(--color-success)]"];

function CrackTable({ bits, ui }: { bits: number; ui: Ui }) {
  const { locale } = useI18n();
  const units = sub(ui, "units");
  const attacks = sub(ui, "attacks");
  return (
    <table className="w-full text-sm" data-testid="crack-table">
      <tbody className="divide-border divide-y">
        {(Object.keys(ATTACKS) as Attack[]).map((a) => {
          const [v, u] = humanDuration(crackSeconds(bits, ATTACKS[a]));
          return (
            <tr key={a}>
              <td className="py-1.5 pr-3">{attacks[a]}</td>
              <td className="py-1.5 text-right font-mono" data-testid={`crack-${a}`}>
                {u === "instant" ? units.instant : format(units[u]!, { n: formatNumber(v, locale) })}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function PasswordInput({ id, value, onChange, show, onToggle, ui, testId, describedBy }: { id: string; value: string; onChange: (v: string) => void; show: boolean; onToggle: () => void; ui: Ui; testId: string; describedBy?: string }) {
  return (
    <div className="mt-1 flex gap-2">
      <input id={id} type={show ? "text" : "password"} className="input min-w-0 flex-1 font-mono" value={value} onChange={(e) => onChange(e.target.value.slice(0, 1000))} autoComplete="off" spellCheck={false} aria-describedby={describedBy} data-testid={testId} />
      <button type="button" className="btn btn-secondary min-h-11 px-3" onClick={onToggle} aria-pressed={show} aria-label={show ? (ui.hide as string) : (ui.show as string)}>
        {show ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
      </button>
    </div>
  );
}

/* ---------- T388 / T389 AES-GCM ---------- */

type Phase = { kind: "idle" } | { kind: "working" } | { kind: "done"; url: string; name: string; size: number } | { kind: "error"; message: string };

function useObjectUrl() {
  const ref = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (ref.current) URL.revokeObjectURL(ref.current);
    },
    [],
  );
  return (blob: Blob) => {
    if (ref.current) URL.revokeObjectURL(ref.current);
    ref.current = URL.createObjectURL(blob);
    return ref.current;
  };
}

function AesTool({ mode, slug, input, messages }: { mode: "encrypt" | "decrypt" } & ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const { locale, common } = useI18n();
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const makeUrl = useObjectUrl();
  const ids = { pw: useId(), confirm: useId(), hint: useId() };
  const strength = mode === "encrypt" && password ? passwordStrength(password) : null;
  const mismatch = mode === "encrypt" && confirm.length > 0 && confirm !== password;
  const ready = !!file && password.length > 0 && (mode === "decrypt" || confirm === password) && phase.kind !== "working";

  function pick(f: File | undefined) {
    if (!f) return;
    recordRecent(slug);
    setPhase(f.size > input.maxFileBytes ? { kind: "error", message: format(ui.tooLarge as string, { size: formatBytes(input.maxFileBytes, locale) }) } : { kind: "idle" });
    setFile(f.size > input.maxFileBytes ? null : f);
  }

  async function run() {
    if (!file) return;
    setPhase({ kind: "working" });
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (mode === "encrypt") {
        const out = await encryptFile(bytes, file.name, password);
        const name = `${file.name}${ENC_EXTENSION}`;
        setPhase({ kind: "done", url: makeUrl(new Blob([out as BlobPart], { type: "application/octet-stream" })), name, size: out.length });
      } else {
        if (!isEncrypted(bytes)) return setPhase({ kind: "error", message: sub(ui, "errors").not_ours! });
        const r = await decryptFile(bytes, password);
        if (!r.ok) return setPhase({ kind: "error", message: sub(ui, "errors")[r.error]! });
        const dot = r.name.lastIndexOf(".");
        const name = sanitizeFileName(dot > 0 ? r.name.slice(0, dot) : r.name, dot > 0 ? r.name.slice(dot) : "", "decrypted");
        setPhase({ kind: "done", url: makeUrl(new Blob([r.data as BlobPart])), name, size: r.data.length });
      }
    } catch {
      setPhase({ kind: "error", message: common.errors.unknown ?? (ui.failed as string) });
    }
  }

  function reset() {
    setFile(null);
    setPassword("");
    setConfirm("");
    setPhase({ kind: "idle" });
  }

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle as string} hint={ui.hint as string} multiple={false} compact={!!file} disabled={phase.kind === "working"} accept={mode === "decrypt" ? `${ENC_EXTENSION},application/octet-stream` : undefined} onFiles={(f) => pick(f[0])} />
      {file && (
        <div className="card space-y-4 p-4 sm:p-5">
          <p className="flex items-center gap-2 text-sm" data-testid="aes-file">
            <FileIcon size={16} aria-hidden="true" /> <span className="font-semibold [overflow-wrap:anywhere]">{file.name}</span> <span className="text-muted">{formatBytes(file.size, locale)}</span>
          </p>
          <div>
            <label htmlFor={ids.pw} className="text-sm font-semibold">
              {ui.password}
            </label>
            <PasswordInput id={ids.pw} value={password} onChange={setPassword} show={show} onToggle={() => setShow((s) => !s)} ui={ui} testId="aes-password" describedBy={ids.hint} />
            {strength && (
              <p id={ids.hint} className="mt-2 flex items-center gap-2 text-sm" data-testid="aes-strength">
                <span className="bg-surface-2 flex h-2 w-32 gap-0.5 overflow-hidden rounded" aria-hidden="true">
                  {[0, 1, 2, 3].map((i) => (
                    <span key={i} className={`h-full flex-1 ${i < Math.max(1, strength.score) ? METER[strength.score] : ""}`} />
                  ))}
                </span>
                {sub(ui, "scores")[strength.score]}
              </p>
            )}
          </div>
          {mode === "encrypt" && (
            <div>
              <label htmlFor={ids.confirm} className="text-sm font-semibold">
                {ui.confirm}
              </label>
              <PasswordInput id={ids.confirm} value={confirm} onChange={setConfirm} show={show} onToggle={() => setShow((s) => !s)} ui={ui} testId="aes-confirm" />
              {mismatch && <p className="text-danger mt-1 text-sm">{ui.mismatch}</p>}
            </div>
          )}
          {mode === "encrypt" && <p className="text-muted text-sm">{ui.warning}</p>}
          <div className="flex flex-wrap gap-3">
            <button type="button" className="btn btn-primary" disabled={!ready} onClick={() => void run()} data-testid="aes-run">
              {phase.kind === "working" ? <LoaderCircle size={18} className="animate-spin" aria-hidden="true" /> : mode === "encrypt" ? <Lock size={18} aria-hidden="true" /> : <Unlock size={18} aria-hidden="true" />}
              {phase.kind === "working" ? ui.working : ui.run}
            </button>
            <button type="button" className="btn btn-ghost" onClick={reset}>
              <RotateCcw size={18} aria-hidden="true" /> {ui.reset}
            </button>
          </div>
        </div>
      )}
      <div aria-live="polite">
        {phase.kind === "error" && (
          <p className="text-danger flex items-start gap-2" role="alert" data-testid="aes-error">
            <CircleAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" /> {phase.message}
          </p>
        )}
        {phase.kind === "done" && (
          <div className="card space-y-3 p-4 sm:p-5">
            <p className="font-semibold" data-testid="aes-done">
              {format(ui.done as string, { name: phase.name, size: formatBytes(phase.size, locale) })}
            </p>
            <a href={phase.url} download={phase.name} className="btn btn-primary" data-testid="download-link">
              <Download size={18} aria-hidden="true" /> {common.actions.download}
            </a>
          </div>
        )}
      </div>
      <details className="card p-4 text-sm sm:p-5">
        <summary className="cursor-pointer font-semibold">{ui.formatTitle}</summary>
        <p className="text-muted mt-2">{ui.format}</p>
      </details>
    </div>
  );
}

export const AesEncryptTool = (p: ToolUiProps<FileInputSpec>) => <AesTool mode="encrypt" {...p} />;
export const AesDecryptTool = (p: ToolUiProps<FileInputSpec>) => <AesTool mode="decrypt" {...p} />;

/* ---------- T392 password strength ---------- */

const SEG_COLOR: Record<string, string> = { random: "bg-surface-2", common: "bg-red-500/20", sequence: "bg-amber-500/20", keyboard: "bg-amber-500/20", repeat: "bg-amber-500/20", year: "bg-sky-500/20", date: "bg-sky-500/20" };

export function PasswordStrengthTool({ slug, messages }: ToolUiProps) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const [pw, setPw] = useState("");
  const [show, setShow] = useState(false);
  const id = useId();
  const r = pw ? passwordStrength(pw) : null;
  const findings = sub(ui, "findings");
  const kinds = sub(ui, "kinds");

  return (
    <div className="space-y-4">
      <div className="card space-y-2 p-4 sm:p-5">
        <label htmlFor={id} className="text-sm font-semibold">
          {ui.password}
        </label>
        <PasswordInput
          id={id}
          value={pw}
          onChange={(v) => {
            if (v && !pw) recordRecent(slug);
            setPw(v);
          }}
          show={show}
          onToggle={() => setShow((s) => !s)}
          ui={ui}
          testId="ps-input"
        />
        <p className="text-muted text-xs">{ui.privacyNote}</p>
      </div>
      {r && (
        <div className="card space-y-4 p-4 sm:p-5" aria-live="polite">
          <div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-lg font-bold" data-testid="ps-score">
                {sub(ui, "scores")[r.score]}
              </span>
              <span className="text-muted font-mono text-sm" data-testid="ps-bits">
                {format(ui.bits as string, { bits: formatNumber(Math.round(r.bits * 10) / 10, locale) })}
              </span>
            </div>
            <div className="bg-surface-2 mt-2 flex h-2.5 gap-1 overflow-hidden rounded" aria-hidden="true">
              {[0, 1, 2, 3, 4].map((i) => (
                <span key={i} className={`h-full flex-1 rounded ${i <= r.score ? METER[r.score] : ""}`} />
              ))}
            </div>
          </div>
          {show && r.segments.some((s) => s.kind !== "random") && (
            <div>
              <p className="mb-1 text-sm font-semibold">{ui.parts}</p>
              <p className="flex flex-wrap gap-1 font-mono" data-testid="ps-segments">
                {r.segments.map((s, i) => (
                  <span key={i} className={`rounded px-1.5 py-0.5 ${SEG_COLOR[s.kind]}`} title={kinds[s.kind]}>
                    {[...pw].join("").slice(s.start, s.end)}
                    <span className="text-muted ml-1 text-[0.65rem] font-sans">{kinds[s.kind]}</span>
                  </span>
                ))}
              </p>
            </div>
          )}
          {r.findings.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-sm" data-testid="ps-findings">
              {r.findings.map((f) => (
                <li key={f}>{findings[f]}</li>
              ))}
            </ul>
          )}
          <div>
            <p className="mb-1 text-sm font-semibold">{ui.crackTitle}</p>
            <CrackTable bits={r.bits} ui={ui} />
          </div>
          <p className="text-muted text-xs">{format(ui.note as string, { naive: formatNumber(Math.round(r.naiveBits), locale) })}</p>
        </div>
      )}
    </div>
  );
}

/* ---------- T393 entropy ---------- */

export function EntropyTool({ slug, messages }: ToolUiProps) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const [mode, setMode] = useState<"chars" | "words">("chars");
  const [length, setLength] = useState("16");
  const [classes, setClasses] = useState<CharClass[]>(["lower", "upper", "digits", "symbols"]);
  const [custom, setCustom] = useState("");
  const [words, setWords] = useState("6");
  const [listSize, setListSize] = useState("7776");
  const ids = { mode: useId(), len: useId(), custom: useId(), words: useId(), list: useId() };
  const touch = () => recordRecent(slug);
  const L = parseNumber(length, locale);
  const W = parseNumber(words, locale);
  const S = parseNumber(listSize, locale);
  const customPool = parseNumber(custom, locale);
  const pool = custom.trim() ? customPool : classes.reduce((s, c) => s + CHAR_CLASSES[c], 0);
  const okChars = Number.isInteger(L) && L >= 1 && L <= 1000 && Number.isInteger(pool) && pool >= 2 && pool <= 1_000_000;
  const okWords = Number.isInteger(W) && W >= 1 && W <= 100 && Number.isInteger(S) && S >= 2 && S <= 10_000_000;
  const ok = mode === "chars" ? okChars : okWords;
  const bits = !ok ? 0 : mode === "chars" ? entropyBits(L, pool) : entropyBits(W, S);
  const cls = sub(ui, "classes");

  return (
    <div className="space-y-4">
      <div className="card grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
        <div className="sm:col-span-2">
          <label htmlFor={ids.mode} className="text-sm font-semibold">
            {ui.mode}
          </label>
          <select id={ids.mode} className="input mt-1 max-w-80" value={mode} onChange={(e) => (touch(), setMode(e.target.value as "chars" | "words"))} data-testid="en-mode">
            <option value="chars">{ui.modeChars}</option>
            <option value="words">{ui.modeWords}</option>
          </select>
        </div>
        {mode === "chars" ? (
          <>
            <div>
              <label htmlFor={ids.len} className="text-sm font-semibold">
                {ui.length}
              </label>
              <input id={ids.len} className="input mt-1 w-full font-mono" inputMode="numeric" value={length} aria-invalid={!okChars} onChange={(e) => (touch(), setLength(e.target.value.slice(0, 6)))} data-testid="en-length" />
            </div>
            <div>
              <label htmlFor={ids.custom} className="text-sm font-semibold">
                {ui.customPool}
              </label>
              <input id={ids.custom} className="input mt-1 w-full font-mono" inputMode="numeric" value={custom} placeholder={String(classes.reduce((s, c) => s + CHAR_CLASSES[c], 0))} onChange={(e) => (touch(), setCustom(e.target.value.slice(0, 8)))} data-testid="en-custom" />
            </div>
            <fieldset className="sm:col-span-2" disabled={!!custom.trim()}>
              <legend className="text-sm font-semibold">{ui.classesLabel}</legend>
              <div className="mt-1 flex flex-wrap gap-x-5">
                {(Object.keys(CHAR_CLASSES) as CharClass[]).map((c) => (
                  <label key={c} className="flex min-h-10 items-center gap-2 text-sm">
                    <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={classes.includes(c)} onChange={(e) => (touch(), setClasses((cs) => (e.target.checked ? [...cs, c] : cs.filter((x) => x !== c))))} data-testid={`en-class-${c}`} />
                    {format(cls[c]!, { n: CHAR_CLASSES[c] })}
                  </label>
                ))}
              </div>
            </fieldset>
          </>
        ) : (
          <>
            <div>
              <label htmlFor={ids.words} className="text-sm font-semibold">
                {ui.words}
              </label>
              <input id={ids.words} className="input mt-1 w-full font-mono" inputMode="numeric" value={words} aria-invalid={!okWords} onChange={(e) => (touch(), setWords(e.target.value.slice(0, 4)))} data-testid="en-words" />
            </div>
            <div>
              <label htmlFor={ids.list} className="text-sm font-semibold">
                {ui.listSize}
              </label>
              <input id={ids.list} className="input mt-1 w-full font-mono" inputMode="numeric" value={listSize} aria-invalid={!okWords} onChange={(e) => (touch(), setListSize(e.target.value.slice(0, 9)))} data-testid="en-list" />
            </div>
            <p className="text-muted text-xs sm:col-span-2">{ui.listHint}</p>
          </>
        )}
        {!ok && <p className="text-danger text-sm sm:col-span-2">{ui.invalid}</p>}
      </div>
      {ok && (
        <div className="card space-y-4 p-4 sm:p-5" aria-live="polite">
          <p>
            <span className="text-muted block text-sm">{ui.entropy}</span>
            <output className="text-2xl font-bold tabular-nums" data-testid="en-bits">
              {format(ui.bits as string, { bits: formatNumber(Math.round(bits * 100) / 100, locale) })}
            </output>
          </p>
          <p className="text-muted font-mono text-sm" data-testid="en-formula">
            {mode === "chars" ? `${L} × log₂(${pool})` : `${W} × log₂(${S})`}
          </p>
          <div>
            <p className="mb-1 text-sm font-semibold">{ui.crackTitle}</p>
            <CrackTable bits={bits} ui={ui} />
          </div>
          <p className="text-muted text-xs">{ui.note}</p>
        </div>
      )}
    </div>
  );
}

/* ---------- T394 CSP ---------- */

const CSP_START: CspPolicy = {
  directives: { "default-src": ["'self'"], "img-src": ["'self'", "data:"], "object-src": ["'none'"], "base-uri": ["'self'"], "form-action": ["'self'"], "frame-ancestors": ["'none'"] },
  upgradeInsecure: true,
  reportUri: "",
};

export function CspBuilderTool({ slug, messages }: ToolUiProps) {
  const ui = uiOf(messages);
  const [texts, setTexts] = useState<Partial<Record<CspDirective, string>>>(() => Object.fromEntries(Object.entries(CSP_START.directives).map(([k, v]) => [k, v.join(" ")])));
  const [upgrade, setUpgrade] = useState(CSP_START.upgradeInsecure);
  const [report, setReport] = useState("");
  const [importText, setImportText] = useState("");
  const ids = { report: useId(), import: useId() };
  const touch = () => recordRecent(slug);
  const directives = Object.fromEntries(
    Object.entries(texts)
      .filter(([, t]) => t !== undefined)
      .map(([k, t]) => [k, t!.split(/\s+/).filter(Boolean)]),
  ) as CspPolicy["directives"];
  const r = buildCsp({ directives, upgradeInsecure: upgrade, reportUri: report });
  const snippets = r.header ? cspSnippets(r.header) : null;
  const warn = sub(ui, "warnings");
  const help = sub(ui, "directives");

  function toggleKeyword(d: CspDirective, k: string) {
    touch();
    setTexts((t) => {
      const list = (t[d] ?? "").split(/\s+/).filter(Boolean);
      const next = list.includes(k) ? list.filter((x) => x !== k) : k === "'none'" ? ["'none'"] : [...list.filter((x) => x !== "'none'"), k];
      return { ...t, [d]: next.join(" ") };
    });
  }
  function importPolicy() {
    const p = parseCsp(importText);
    if (!Object.keys(p.directives).length && !p.upgradeInsecure) return;
    touch();
    setTexts(Object.fromEntries(Object.entries(p.directives).map(([k, v]) => [k, v.join(" ")])));
    setUpgrade(p.upgradeInsecure);
    setReport(p.reportUri);
  }

  return (
    <div className="space-y-4">
      <details className="card p-4 sm:p-5">
        <summary className="cursor-pointer text-sm font-semibold">{ui.importTitle}</summary>
        <label htmlFor={ids.import} className="sr-only">
          {ui.importTitle}
        </label>
        <textarea id={ids.import} className="input mt-2 min-h-20 w-full py-2 font-mono text-sm" value={importText} onChange={(e) => setImportText(e.target.value.slice(0, 20000))} placeholder="default-src 'self'; script-src 'self' https://cdn.example.com" data-testid="csp-import" />
        <button type="button" className="btn btn-secondary mt-2 min-h-9 px-3 text-sm" onClick={importPolicy} data-testid="csp-import-run">
          {ui.importRun}
        </button>
      </details>
      <div className="card space-y-3 p-4 sm:p-5">
        {CSP_DIRECTIVES.map((d) => {
          const on = texts[d] !== undefined;
          const list = (texts[d] ?? "").split(/\s+/).filter(Boolean);
          return (
            <div key={d} className="border-border space-y-2 border-b pb-3 last:border-0 last:pb-0">
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-1 size-4 accent-[var(--color-accent)]"
                  checked={on}
                  onChange={(e) => {
                    touch();
                    setTexts((t) => {
                      const next = { ...t };
                      if (e.target.checked) next[d] = "'self'";
                      else delete next[d];
                      return next;
                    });
                  }}
                  data-testid={`csp-on-${d}`}
                />
                <span>
                  <span className="font-mono text-sm font-semibold">{d}</span>
                  <span className="text-muted block text-xs">{help[d]}</span>
                </span>
              </label>
              {on && (
                <div className="space-y-2 pl-6">
                  <div className="flex flex-wrap gap-1" role="group" aria-label={format(ui.quick as string, { directive: d })}>
                    {CSP_KEYWORDS.map((k) => (
                      <button key={k} type="button" aria-pressed={list.includes(k)} className={`rounded border px-2 py-0.5 font-mono text-xs ${list.includes(k) ? "border-[var(--color-accent)] bg-[var(--color-accent)]/10" : "border-[var(--color-border)]"}`} onClick={() => toggleKeyword(d, k)}>
                        {k}
                      </button>
                    ))}
                  </div>
                  <input className="input w-full font-mono text-sm" value={texts[d]} aria-label={format(ui.sourcesOf as string, { directive: d })} onChange={(e) => (touch(), setTexts((t) => ({ ...t, [d]: e.target.value.slice(0, 2000) })))} spellCheck={false} data-testid={`csp-src-${d}`} />
                </div>
              )}
            </div>
          );
        })}
        <label className="flex min-h-10 items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={upgrade} onChange={(e) => (touch(), setUpgrade(e.target.checked))} data-testid="csp-upgrade" />
          <span className="font-mono">upgrade-insecure-requests</span>
        </label>
        <div>
          <label htmlFor={ids.report} className="font-mono text-sm font-semibold">
            report-uri
          </label>
          <input id={ids.report} className="input mt-1 w-full font-mono text-sm" value={report} placeholder="/csp-report" onChange={(e) => (touch(), setReport(e.target.value.slice(0, 500)))} spellCheck={false} data-testid="csp-report" />
        </div>
      </div>
      <div className="card space-y-4 p-4 sm:p-5" aria-live="polite">
        {r.invalid.length > 0 && (
          <p className="text-danger text-sm" role="alert" data-testid="csp-invalid">
            {format(ui.invalid as string, { items: r.invalid.join(", ") })}
          </p>
        )}
        {r.warnings.length > 0 && (
          <ul className="list-disc space-y-1 pl-5 text-sm" data-testid="csp-warnings">
            {r.warnings.map((w) => (
              <li key={w}>{warn[w]}</li>
            ))}
          </ul>
        )}
        {snippets ? (
          <>
            <Snippet label={ui.header as string} text={snippets.header} testId="csp-header" />
            <Snippet label={ui.meta as string} text={snippets.meta} testId="csp-meta" />
            <Snippet label="nginx" text={snippets.nginx} testId="csp-nginx" />
            <Snippet label="Apache" text={snippets.apache} testId="csp-apache" />
          </>
        ) : (
          <p className="text-muted">{ui.empty}</p>
        )}
        <p className="text-muted text-xs">{ui.note}</p>
      </div>
    </div>
  );
}

/* ---------- T395 Permissions-Policy ---------- */

const POWERFUL: Permission[] = ["camera", "microphone", "geolocation", "payment", "usb", "serial", "hid", "bluetooth", "midi", "display-capture", "browsing-topics"];
type Choice = "" | PermissionRule["allow"];

export function PermissionsPolicyTool({ slug, messages }: ToolUiProps) {
  const ui = uiOf(messages);
  const [rules, setRules] = useState<Partial<Record<Permission, PermissionRule>>>(() => Object.fromEntries(POWERFUL.map((p) => [p, { allow: "none", self: false, origins: [] }])));
  const [originText, setOriginText] = useState<Partial<Record<Permission, string>>>({});
  const touch = () => recordRecent(slug);
  const r = buildPermissionsPolicy(rules);
  const choices = sub(ui, "choices");

  function setChoice(f: Permission, c: Choice) {
    touch();
    setRules((rs) => {
      const next = { ...rs };
      if (!c) delete next[f];
      else next[f] = { allow: c, self: c === "origins" ? (rs[f]?.allow === "origins" ? rs[f]!.self : true) : false, origins: (originText[f] ?? "").split(/[\s,]+/).filter(Boolean) };
      return next;
    });
  }
  function preset(kind: "lock" | "clear") {
    touch();
    setRules(kind === "clear" ? {} : Object.fromEntries(PERMISSIONS.map((p) => [p, { allow: p === "fullscreen" || p === "clipboard-write" || p === "web-share" || p === "picture-in-picture" ? "self" : "none", self: false, origins: [] }])));
  }

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => preset("lock")} data-testid="pp-lock">
            {ui.lockAll}
          </button>
          <button type="button" className="btn btn-ghost min-h-9 px-3 text-sm" onClick={() => preset("clear")} data-testid="pp-clear">
            {ui.clearAll}
          </button>
        </div>
        <div className="divide-border divide-y">
          {PERMISSIONS.map((f) => {
            const rule = rules[f];
            return (
              <div key={f} className="grid gap-2 py-2 sm:grid-cols-[1fr_14rem] sm:items-center">
                <label htmlFor={`pp-${f}`} className="font-mono text-sm">
                  {f}
                </label>
                <select id={`pp-${f}`} className="input" value={rule?.allow ?? ""} onChange={(e) => setChoice(f, e.target.value as Choice)} data-testid={`pp-${f}`}>
                  {(["", "none", "self", "all", "origins"] as Choice[]).map((c) => (
                    <option key={c} value={c}>
                      {choices[c || "unset"]}
                    </option>
                  ))}
                </select>
                {rule?.allow === "origins" && (
                  <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={rule.self} onChange={(e) => (touch(), setRules((rs) => ({ ...rs, [f]: { ...rule, self: e.target.checked } })))} />
                      self
                    </label>
                    <input
                      className="input min-w-0 flex-1 font-mono text-sm"
                      value={originText[f] ?? ""}
                      placeholder="https://example.com"
                      aria-label={format(ui.originsOf as string, { feature: f })}
                      onChange={(e) => {
                        const v = e.target.value.slice(0, 2000);
                        touch();
                        setOriginText((o) => ({ ...o, [f]: v }));
                        setRules((rs) => ({ ...rs, [f]: { ...rule, origins: v.split(/[\s,]+/).filter(Boolean) } }));
                      }}
                      spellCheck={false}
                      data-testid={`pp-origins-${f}`}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className="card space-y-4 p-4 sm:p-5" aria-live="polite">
        {r.invalid.length > 0 && (
          <p className="text-danger text-sm" role="alert" data-testid="pp-invalid">
            {format(ui.invalid as string, { items: r.invalid.join(", ") })}
          </p>
        )}
        {r.value ? (
          <>
            <Snippet label={ui.header as string} text={r.header} testId="pp-header" />
            <Snippet label={ui.iframe as string} text={r.iframe} testId="pp-iframe" />
            <Snippet label="nginx" text={r.nginx} testId="pp-nginx" />
            <Snippet label="Apache" text={r.apache} testId="pp-apache" />
          </>
        ) : (
          <p className="text-muted">{ui.empty}</p>
        )}
        <p className="text-muted text-xs">{ui.note}</p>
      </div>
    </div>
  );
}
