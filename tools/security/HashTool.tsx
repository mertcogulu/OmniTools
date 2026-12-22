"use client";

/** Hash generator: text or a file, with copy and a compare field. */
import { Check, CircleAlert, CircleCheck, Copy, FileUp, Info, X } from "lucide-react";
import { useDeferredValue, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { createHashClient } from "./client";
import { digest, MAX_HASH_FILE_BYTES, sameHash, toBase64, toHex, type HashAlgorithm } from "./hash";

type Source = "text" | "file";

export function makeHashTool(algorithm: HashAlgorithm) {
  return function HashTool({ slug, input, messages: toolMessages }: ToolUiProps<TextInputSpec>) {
    const ui = (toolMessages as Messages["tools"]["sha-256-text-hash"]).ui;
    const { locale, common } = useI18n();
    const c = common.hashTool;
    const [source, setSource] = useState<Source>("text");
    const [text, setText] = useState("");
    const [file, setFile] = useState<File | null>(null);
    const [hash, setHash] = useState<Uint8Array | null>(null);
    const [busy, setBusy] = useState<number | null>(null);
    const [fileError, setFileError] = useState("");
    const [upper, setUpper] = useState(false);
    const [expected, setExpected] = useState("");
    const [copied, setCopied] = useState<string | null>(null);
    const deferred = useDeferredValue(text);
    const fileRef = useRef<HTMLInputElement>(null);
    const textId = useId();
    const compareId = useId();
    const recorded = useRef(false);

    // Text: hash as you type. A stale result is dropped when a newer one starts.
    useEffect(() => {
      if (source !== "text") return;
      let current = true;
      void digest(algorithm, new TextEncoder().encode(deferred)).then((h) => current && setHash(h));
      return () => {
        current = false;
      };
    }, [deferred, source]);

    // File: hash in a worker, with progress; changing source or file cancels it.
    useEffect(() => {
      if (source !== "file" || !file) return;
      const client = createHashClient();
      const controller = new AbortController();
      client
        .call("hashFile", { file, algorithm }, { signal: controller.signal, onProgress: (done, total) => setBusy(total ? done / total : 0) })
        .then((h) => {
          setHash(h);
          setBusy(null);
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setFileError(c.fileFailed);
            setBusy(null);
          }
        });
      return () => {
        controller.abort();
        client.dispose();
      };
    }, [file, source, c.fileFailed]);

    useEffect(() => {
      if (hash && !recorded.current && (source === "file" || deferred)) {
        recorded.current = true;
        recordRecent(slug);
      }
    }, [hash, source, deferred, slug]);

    function pick(f: File | undefined) {
      setFileError("");
      setHash(null);
      if (!f) return;
      if (f.size > MAX_HASH_FILE_BYTES) {
        setFile(null);
        setFileError(format(c.fileTooLarge, { size: formatBytes(MAX_HASH_FILE_BYTES, locale) }));
        return;
      }
      setFile(f);
      setBusy(source === "file" ? 0 : null);
    }

    function switchSource(s: Source) {
      setSource(s);
      setHash(null);
      setBusy(s === "file" && file ? 0 : null);
    }

    async function copy(key: string, value: string) {
      await navigator.clipboard.writeText(value);
      setCopied(key);
    }

    const showHash = hash && busy === null && (source === "text" || file);
    const hex = hash ? toHex(hash, upper) : "";
    const b64 = hash ? toBase64(hash) : "";
    const match = showHash && expected.trim() ? sameHash(expected, hash) : null;

    return (
      <div className="space-y-4">
        <div className={`flex items-start gap-2 rounded-xl px-4 py-3 text-sm ${algorithm === "MD5" || algorithm === "SHA-1" ? "bg-danger-soft text-danger" : "bg-surface-2"}`} data-testid="hash-note">
          <Info size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
          <p>{ui.note}</p>
        </div>

        <div className="card space-y-3 p-3 sm:p-4">
          <fieldset>
            <legend className="sr-only">{c.source}</legend>
            <div className="flex flex-wrap gap-2">
              {(["text", "file"] as const).map((s) => (
                <button key={s} type="button" aria-pressed={source === s} onClick={() => switchSource(s)} className={`btn min-h-9 px-3 text-sm transition-none ${source === s ? "btn-primary" : "btn-secondary"}`}>
                  {s === "text" ? c.sourceText : c.sourceFile}
                </button>
              ))}
            </div>
          </fieldset>

          {source === "text" ? (
            <div>
              <label htmlFor={textId} className="text-sm font-semibold">
                {c.textLabel}
              </label>
              <textarea
                id={textId}
                className="input mt-1 min-h-36 w-full resize-y py-3 font-mono text-sm"
                value={text}
                onChange={(e) => setText(e.target.value.slice(0, input.maxChars))}
                placeholder={c.textPlaceholder}
                spellCheck={false}
                data-testid="hash-text"
              />
              <p className="text-muted mt-1 text-xs">{c.utf8Note}</p>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className="btn btn-primary" onClick={() => fileRef.current?.click()}>
                <FileUp size={18} aria-hidden="true" /> {c.chooseFile}
              </button>
              <input
                ref={fileRef}
                type="file"
                className="sr-only"
                tabIndex={-1}
                aria-hidden="true"
                data-testid="hash-file-input"
                onChange={(e) => {
                  pick(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              {file && (
                <span className="text-sm" data-testid="hash-file-name">
                  <strong>{file.name}</strong> <span className="text-muted">· {formatBytes(file.size, locale)}</span>
                </span>
              )}
              <span className="text-muted w-full text-xs">{format(c.fileLimit, { size: formatBytes(MAX_HASH_FILE_BYTES, locale) })}</span>
              {busy !== null && (
                <p role="status" className="text-muted w-full text-sm">
                  {format(c.hashing, { percent: Math.round(busy * 100) })}
                </p>
              )}
              {fileError && (
                <p role="alert" className="text-danger w-full text-sm">
                  {fileError}
                </p>
              )}
            </div>
          )}
        </div>

        <section className="card space-y-3 p-3 sm:p-4" aria-label={c.resultLabel}>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold">{format(c.resultTitle, { algorithm })}</h2>
            <label className="ml-auto flex items-center gap-2 text-sm">
              <input type="checkbox" checked={upper} onChange={(e) => setUpper(e.target.checked)} className="accent-[var(--color-accent)] size-4" />
              {c.uppercase}
            </label>
          </div>
          {[
            ["hex", c.hex, hex],
            ["base64", "Base64", b64],
          ].map(([key, label, value]) => (
            <div key={key} className="flex items-center gap-2">
              <span className="text-muted w-14 shrink-0 text-xs">{label}</span>
              <code className="bg-surface-2 min-w-0 flex-1 rounded-lg px-3 py-2 text-sm break-all" data-testid={`hash-${key}`}>
                {showHash ? value : "—"}
              </code>
              <button type="button" className="btn btn-ghost min-h-9 shrink-0 px-2" disabled={!showHash} onClick={() => copy(key, value)} aria-label={`${c.copy}: ${label}`}>
                {copied === key ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
              </button>
            </div>
          ))}
          <div>
            <label htmlFor={compareId} className="text-sm font-medium">
              {c.compare}
            </label>
            <div className="mt-1 flex gap-2">
              <input id={compareId} className="input min-w-0 flex-1 font-mono text-sm" value={expected} onChange={(e) => setExpected(e.target.value)} placeholder={c.comparePlaceholder} spellCheck={false} autoComplete="off" data-testid="hash-compare" />
              {expected && (
                <button type="button" className="btn btn-ghost min-h-11 px-2" onClick={() => setExpected("")} aria-label={common.textTool.clear}>
                  <X size={16} aria-hidden="true" />
                </button>
              )}
            </div>
            {match !== null && (
              <p role="status" className={`mt-2 flex items-center gap-1.5 text-sm font-semibold ${match ? "text-success" : "text-danger"}`} data-testid="hash-match">
                {match ? <CircleCheck size={18} aria-hidden="true" /> : <CircleAlert size={18} aria-hidden="true" />} {match ? c.match : c.noMatch}
              </p>
            )}
          </div>
        </section>
      </div>
    );
  };
}
