"use client";

/** JSON formatter, validator and minifier: one screen, exact error positions. */
import { Check, CircleAlert, CircleCheck, Copy, Download, FileText, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { readTextFile, TEXT_FILE_LIMIT } from "@/tools/text/read-text-file";
import type { ToolUiProps } from "@/tools/types";
import { formatJson, jsonStats, JsonSyntaxError, parseJson, type Indent, type JsonErrorInfo, type JsonStats } from "./json-format";

type Style = Indent | "minify";
type Mode = "format" | "validate" | "minify";
type Result = { kind: "ok"; text: string; duplicates: string[]; stats: JsonStats; bytesIn: number; bytesOut: number } | { kind: "error"; info: JsonErrorInfo } | null;

const bytes = (s: string) => new TextEncoder().encode(s).length;

export const JsonFormatterTool = makeJsonTool("format");
export const JsonValidatorTool = makeJsonTool("validate");
export const JsonMinifierTool = makeJsonTool("minify");

function makeJsonTool(mode: Mode) {
  return function JsonTool(props: ToolUiProps<TextInputSpec>) {
    return <JsonToolScreen mode={mode} {...props} />;
  };
}

function JsonToolScreen({ mode, slug, input, messages: toolMessages }: ToolUiProps<TextInputSpec> & { mode: Mode }) {
  const ui = (toolMessages as Messages["tools"]["json-formatter"]).ui;
  const { locale, common } = useI18n();
  const [source, setSource] = useState("");
  const [style, setStyle] = useState<Style>(mode === "minify" ? "minify" : 2);
  const [sortKeys, setSortKeys] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState(false);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const outputId = useId();

  useEffect(() => {
    if (!downloadUrl) return;
    return () => URL.revokeObjectURL(downloadUrl);
  }, [downloadUrl]);

  function run(text = source, s = style, sort = sortKeys) {
    setCopied(false);
    setDownloadUrl(null);
    if (!text.trim()) return setResult(null);
    try {
      const parsed = parseJson(text);
      const out = formatJson(parsed.root, { indent: s === "minify" ? null : s, sortKeys: sort });
      setResult({ kind: "ok", text: out, duplicates: parsed.duplicateKeys, stats: jsonStats(parsed.root), bytesIn: bytes(text), bytesOut: bytes(out) });
      setDownloadUrl(URL.createObjectURL(new Blob([out + (s === "minify" ? "" : "\n")], { type: "application/json" })));
      recordRecent(slug);
    } catch (err) {
      if (err instanceof JsonSyntaxError) setResult({ kind: "error", info: err.info });
      else throw err;
    }
  }

  function change(value: string) {
    setNotice(value.length > input.maxChars ? format(common.textTool.truncated, { chars: input.maxChars.toLocaleString(locale) }) : "");
    setSource(value.slice(0, input.maxChars));
    setResult(null);
    setDownloadUrl(null);
  }

  async function open(file: File | undefined) {
    if (!file) return;
    const r = await readTextFile(file);
    if (!r.ok) return setNotice(r.reason === "too_large" ? format(common.textTool.fileTooLarge, { size: formatBytes(TEXT_FILE_LIMIT, locale) }) : common.textTool.notText);
    change(r.text);
    run(r.text.slice(0, input.maxChars));
  }

  function showError(info: JsonErrorInfo) {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(info.offset, Math.min(info.offset + 1, source.length));
  }

  async function copy() {
    if (result?.kind !== "ok") return;
    await navigator.clipboard.writeText(result.text);
    setCopied(true);
  }

  const styles: [Style, string][] = [
    [2, ui.indent2],
    [4, ui.indent4],
    ["tab", ui.indentTab],
    ["minify", ui.minify],
  ];

  return (
    <div className="space-y-4">
      <div className="card p-3 sm:p-4">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <label htmlFor={inputId} className="text-sm font-semibold">
            {ui.inputLabel}
          </label>
          <div className="ml-auto flex gap-2">
            <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => fileRef.current?.click()}>
              <FileText size={16} aria-hidden="true" /> {common.textTool.openFile}
            </button>
            <button type="button" className="btn btn-ghost min-h-9 px-3 text-sm" onClick={() => change("")} disabled={!source}>
              <X size={16} aria-hidden="true" /> {common.textTool.clear}
            </button>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".json,.geojson,.txt,application/json,text/*"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            data-testid="text-file-input"
            onChange={(e) => {
              void open(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>
        <textarea
          ref={inputRef}
          id={inputId}
          className="input min-h-56 w-full resize-y py-3 font-mono text-sm"
          value={source}
          onChange={(e) => change(e.target.value)}
          placeholder='{"name": "Tulyra", "tools": 20}'
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          data-testid="json-input"
        />
        {notice && (
          <p role="status" className="text-muted mt-2 text-sm">
            {notice}
          </p>
        )}

        <div className="mt-3 flex flex-wrap items-end gap-x-6 gap-y-3">
          {mode !== "validate" && (
            <>
              <fieldset>
                <legend className="mb-1.5 text-sm font-semibold">{ui.style}</legend>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {styles.map(([s, label]) => (
                    <label key={String(s)} className="flex items-center gap-2 text-sm">
                      <input
                        type="radio"
                        name="json-style"
                        checked={style === s}
                        onChange={() => {
                          setStyle(s);
                          if (result) run(source, s, sortKeys);
                        }}
                        className="accent-[var(--color-accent)] size-4"
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={sortKeys}
                  onChange={(e) => {
                    setSortKeys(e.target.checked);
                    if (result) run(source, style, e.target.checked);
                  }}
                  className="accent-[var(--color-accent)] size-4"
                />
                {ui.sortKeys}
              </label>
            </>
          )}
          <button type="button" className="btn btn-primary ml-auto px-6" onClick={() => run()} disabled={!source.trim()}>
            {ui.action}
          </button>
        </div>
      </div>

      {result?.kind === "error" && (
        <div role="alert" className="bg-danger-soft text-danger flex flex-wrap items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid="json-error">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span className="min-w-0 flex-1">
            <strong>{format(ui.errorAt, { line: result.info.line, column: result.info.column })}</strong>{" "}
            {format(ui.reasons[result.info.reason], { found: result.info.found ?? "" })}
          </span>
          <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => showError(result.info)}>
            {ui.showError}
          </button>
        </div>
      )}

      {result?.kind === "ok" && (
        <div className="card p-3 sm:p-4">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <p className="text-success flex items-center gap-1.5 text-sm font-semibold" role="status" data-testid="json-valid">
              <CircleCheck size={18} aria-hidden="true" /> {ui.valid}
            </p>
            {mode !== "validate" && (
              <div className="ml-auto flex gap-2">
                <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={copy}>
                  {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />} {copied ? ui.copied : ui.copy}
                </button>
                {downloadUrl && (
                  <a href={downloadUrl} download={`${ui.fileName}.json`} className="btn btn-primary min-h-9 px-3 text-sm" data-testid="download-link">
                    <Download size={16} aria-hidden="true" /> {common.actions.download}
                  </a>
            )}
            </div>
            )}
          </div>
          <p className="text-muted mb-2 text-sm" data-testid="json-stats">
            {format(ui.stats, { type: ui.types[result.stats.type], values: result.stats.values.toLocaleString(locale), depth: result.stats.depth })}
            {mode !== "validate" && ` · ${format(ui.sizeChange, { before: formatBytes(result.bytesIn, locale), after: formatBytes(result.bytesOut, locale) })}`}
          </p>
          {result.duplicates.length > 0 && (
            <p className="text-muted mb-2 text-sm" data-testid="json-duplicates">
              {format(ui.duplicates, { keys: result.duplicates.map((k) => `“${k}”`).join(", ") })}
            </p>
          )}
          {mode !== "validate" && (
            <>
              <label htmlFor={outputId} className="sr-only">
                {ui.outputLabel}
              </label>
              <textarea
                id={outputId}
                readOnly
                className="input min-h-56 w-full resize-y py-3 font-mono text-sm"
                value={result.text}
                spellCheck={false}
                data-testid="json-output"
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}
