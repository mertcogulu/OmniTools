"use client";

/** Shared screen of the case and line tools: text in, transformed text out, live. */
import { ArrowUp, Check, Copy, Download, FileText, Shuffle, X } from "lucide-react";
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { readTextFile, TEXT_FILE_LIMIT } from "./read-text-file";
import { transformText, type TransformMode } from "./transform";

const LOCALE_RULES: TransformMode[] = ["upper", "lower", "title", "sentence", "sort", "dedupe"];
const LINE_MODES: TransformMode[] = ["dedupe", "sort", "reverse", "shuffle", "remove-empty", "normalize"];

export function makeTextTransformTool(mode: TransformMode) {
  return function TextTransformTool({ slug, input, messages: toolMessages }: ToolUiProps<TextInputSpec>) {
    const ui = (toolMessages as Messages["tools"]["uppercase-converter"]).ui;
    const { locale, common } = useI18n();
    const c = common.textTransform;
    const [text, setText] = useState("");
    const [notice, setNotice] = useState("");
    const [turkish, setTurkish] = useState(locale === "tr");
    const [keepCapitals, setKeepCapitals] = useState(true);
    const [ignoreCase, setIgnoreCase] = useState(false);
    const [trimCompare, setTrimCompare] = useState(true);
    const [descending, setDescending] = useState(false);
    const [numeric, setNumeric] = useState(true);
    const [whitespaceIsEmpty, setWhitespaceIsEmpty] = useState(true);
    const [maxBlankLines, setMaxBlankLines] = useState(1);
    const [shuffles, setShuffles] = useState(0);
    const [copiedText, setCopiedText] = useState<string | null>(null);
    const deferred = useDeferredValue(text);
    const fileRef = useRef<HTMLInputElement>(null);
    const inputRef = useRef<HTMLTextAreaElement>(null);
    const recorded = useRef(false);
    const inputId = useId();
    const outputId = useId();
    const nf = new Intl.NumberFormat(locale);

    const rulesLocale = turkish ? "tr" : locale === "tr" ? "en" : locale;
    const result = useMemo(
      () =>
        deferred
          ? transformText(deferred, mode, { locale: rulesLocale, keepCapitals, ignoreCase, trimCompare, descending, numeric, whitespaceIsEmpty, maxBlankLines })
          : null,
      // `shuffles` re-runs the shuffle on request.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [deferred, rulesLocale, keepCapitals, ignoreCase, trimCompare, descending, numeric, whitespaceIsEmpty, maxBlankLines, shuffles],
    );
    const downloadUrl = useMemo(() => (result ? URL.createObjectURL(new Blob([result.text], { type: "text/plain;charset=utf-8" })) : null), [result]);
    useEffect(() => {
      if (!downloadUrl) return;
      return () => URL.revokeObjectURL(downloadUrl);
    }, [downloadUrl]);

    const copied = !!result && copiedText === result.text;

    function change(value: string) {
      setNotice(value.length > input.maxChars ? format(common.textTool.truncated, { chars: nf.format(input.maxChars) }) : "");
      setText(value.slice(0, input.maxChars));
      if (!recorded.current && value) {
        recorded.current = true;
        recordRecent(slug);
      }
    }

    async function open(file: File | undefined) {
      if (!file) return;
      const r = await readTextFile(file);
      if (r.ok) change(r.text);
      else setNotice(r.reason === "too_large" ? format(common.textTool.fileTooLarge, { size: formatBytes(TEXT_FILE_LIMIT, locale) }) : common.textTool.notText);
    }

    async function copy() {
      if (!result) return;
      await navigator.clipboard.writeText(result.text);
      setCopiedText(result.text);
    }

    const check = (label: string, value: boolean, set: (v: boolean) => void) => (
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={value} onChange={(e) => set(e.target.checked)} className="accent-[var(--color-accent)] size-4" />
        {label}
      </label>
    );

    const options = [
      LOCALE_RULES.includes(mode) && check(c.turkishRules, turkish, setTurkish),
      (mode === "title" || mode === "sentence") && check(c.keepCapitals, keepCapitals, setKeepCapitals),
      (mode === "dedupe" || mode === "sort") && check(c.ignoreCase, ignoreCase, setIgnoreCase),
      mode === "dedupe" && check(c.trimCompare, trimCompare, setTrimCompare),
      mode === "sort" && check(c.descending, descending, setDescending),
      mode === "sort" && check(c.numeric, numeric, setNumeric),
      mode === "remove-empty" && check(c.whitespaceIsEmpty, whitespaceIsEmpty, setWhitespaceIsEmpty),
      mode === "normalize" && (
        <label className="flex items-center gap-2 text-sm">
          {c.maxBlankLines}
          <select className="input min-h-9 w-auto py-1" value={maxBlankLines} onChange={(e) => setMaxBlankLines(Number(e.target.value))}>
            {[0, 1, 2].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      ),
    ].filter(Boolean);

    return (
      <div className="space-y-4">
        <div className="card p-3 sm:p-4">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <label htmlFor={inputId} className="text-sm font-semibold">
              {c.inputLabel}
            </label>
            <div className="ml-auto flex gap-2">
              <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => fileRef.current?.click()}>
                <FileText size={16} aria-hidden="true" /> {common.textTool.openFile}
              </button>
              <button type="button" className="btn btn-ghost min-h-9 px-3 text-sm" onClick={() => change("")} disabled={!text}>
                <X size={16} aria-hidden="true" /> {common.textTool.clear}
              </button>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept=".txt,.md,.csv,.tsv,.srt,.log,text/*"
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
            className="input min-h-48 w-full resize-y py-3 leading-relaxed"
            value={text}
            onChange={(e) => change(e.target.value)}
            placeholder={c.placeholder}
            spellCheck={false}
            data-testid="text-input"
          />
          {notice && (
            <p role="status" className="text-muted mt-2 text-sm">
              {notice}
            </p>
          )}
          {options.length > 0 && (
            <fieldset className="mt-3">
              <legend className="sr-only">{c.options}</legend>
              <div className="flex flex-wrap gap-x-6 gap-y-2">{options.map((o, i) => <span key={i}>{o}</span>)}</div>
            </fieldset>
          )}
        </div>

        <div className="card p-3 sm:p-4">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <label htmlFor={outputId} className="text-sm font-semibold">
              {ui.outputLabel}
            </label>
            {result && LINE_MODES.includes(mode) && (
              <span className="text-muted text-sm" role="status" data-testid="line-summary">
                {format(c.lineSummary, { before: nf.format(result.linesBefore), after: nf.format(result.linesAfter) })}
              </span>
            )}
            <div className="ml-auto flex flex-wrap gap-2">
              {mode === "shuffle" && (
                <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => setShuffles((n) => n + 1)} disabled={!result}>
                  <Shuffle size={16} aria-hidden="true" /> {c.shuffleAgain}
                </button>
              )}
              <button
                type="button"
                className="btn btn-secondary min-h-9 px-3 text-sm"
                onClick={() => {
                  if (!result) return;
                  change(result.text);
                  inputRef.current?.focus();
                }}
                disabled={!result}
              >
                <ArrowUp size={16} aria-hidden="true" /> {c.useAsInput}
              </button>
              <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={copy} disabled={!result}>
                {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />} {copied ? c.copied : c.copy}
              </button>
              {downloadUrl ? (
                <a href={downloadUrl} download={`${ui.fileName}.txt`} className="btn btn-primary min-h-9 px-3 text-sm" data-testid="download-link">
                  <Download size={16} aria-hidden="true" /> {common.actions.download}
                </a>
              ) : (
                <button type="button" className="btn btn-primary min-h-9 px-3 text-sm" disabled>
                  <Download size={16} aria-hidden="true" /> {common.actions.download}
                </button>
              )}
            </div>
          </div>
          <textarea
            id={outputId}
            readOnly
            className="input min-h-48 w-full resize-y py-3 leading-relaxed"
            value={result?.text ?? ""}
            placeholder={c.emptyOutput}
            spellCheck={false}
            data-testid="text-output"
          />
        </div>
      </div>
    );
  };
}
