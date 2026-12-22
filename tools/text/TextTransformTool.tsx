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
import { transformText, type NormalForm, type TransformMode } from "./transform";

const LOCALE_RULES: TransformMode[] = ["upper", "lower", "title", "sentence", "sort", "dedupe"];
const LINE_MODES: TransformMode[] = ["dedupe", "sort", "reverse", "shuffle", "remove-empty", "normalize", "strip-html"];
const FORMS: NormalForm[] = ["NFC", "NFD", "NFKC", "NFKD"];

/**
 * The browser's own HTML entity decoder, which knows all 2,000+ named entities.
 * The text goes into a textarea, parsed as RCDATA (character references only,
 * never tags), inside an inert DOMParser document: nothing can run or load.
 */
let decoderDoc: Document | null = null;
function browserHtmlDecode(s: string): string {
  decoderDoc ??= new DOMParser().parseFromString("", "text/html");
  const ta = decoderDoc.createElement("textarea");
  ta.innerHTML = s;
  return ta.value;
}
const SEPARATORS = [". ", ") ", ": ", " - ", "\t", " "];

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
    const [htmlBreaks, setHtmlBreaks] = useState(true);
    const [decodeEntities, setDecodeEntities] = useState(true);
    const [specialLetters, setSpecialLetters] = useState(true);
    const [normalForm, setNormalForm] = useState<NormalForm>("NFC");
    const [numberStartText, setNumberStartText] = useState("1");
    const [numberSeparator, setNumberSeparator] = useState(". ");
    const [numberSkipEmpty, setNumberSkipEmpty] = useState(false);
    const [numberPad, setNumberPad] = useState(false);
    const [find, setFind] = useState("");
    const [replace, setReplace] = useState("");
    const [matchCase, setMatchCase] = useState(false);
    const [wholeWord, setWholeWord] = useState(false);
    const [base64UrlSafe, setBase64UrlSafe] = useState(false);
    const [urlWhole, setUrlWhole] = useState(false);
    const [urlForm, setUrlForm] = useState(false);
    const [urlPlusIsSpace, setUrlPlusIsSpace] = useState(true);
    const [htmlEncodeAll, setHtmlEncodeAll] = useState(false);
    const findId = useId();
    const replaceId = useId();
    const startId = useId();
    const sepId = useId();
    const formId = useId();
    const numberStart = Math.max(0, Math.min(1_000_000_000, Math.floor(Number(numberStartText)) || 0));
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
          ? transformText(deferred, mode, {
              locale: rulesLocale,
              keepCapitals,
              ignoreCase,
              trimCompare,
              descending,
              numeric,
              whitespaceIsEmpty,
              maxBlankLines,
              htmlBreaks,
              decodeEntities,
              specialLetters,
              normalForm,
              numberStart,
              numberSeparator,
              numberSkipEmpty,
              numberPad,
              find,
              replace,
              matchCase,
              wholeWord,
              base64UrlSafe,
              urlWhole,
              urlForm,
              urlPlusIsSpace,
              htmlEncodeAll,
              htmlDecoder: browserHtmlDecode,
            })
          : null,
      // `shuffles` re-runs the shuffle on request.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [deferred, rulesLocale, keepCapitals, ignoreCase, trimCompare, descending, numeric, whitespaceIsEmpty, maxBlankLines, shuffles, htmlBreaks, decodeEntities, specialLetters, normalForm, numberStart, numberSeparator, numberSkipEmpty, numberPad, find, replace, matchCase, wholeWord, base64UrlSafe, urlWhole, urlForm, urlPlusIsSpace, htmlEncodeAll],
    );
    const downloadUrl = useMemo(() => (result && !result.error ? URL.createObjectURL(new Blob([result.text], { type: "text/plain;charset=utf-8" })) : null), [result]);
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
      mode === "find-replace" && (
        <div className="grid w-full gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor={findId} className="text-sm font-medium">
              {c.find}
            </label>
            <input id={findId} className="input mt-1" value={find} onChange={(e) => setFind(e.target.value)} spellCheck={false} autoComplete="off" data-testid="find-input" />
          </div>
          <div>
            <label htmlFor={replaceId} className="text-sm font-medium">
              {c.replaceWith}
            </label>
            <input id={replaceId} className="input mt-1" value={replace} onChange={(e) => setReplace(e.target.value)} spellCheck={false} autoComplete="off" data-testid="replace-input" />
          </div>
        </div>
      ),
      mode === "find-replace" && check(c.matchCase, matchCase, setMatchCase),
      mode === "find-replace" && check(c.wholeWord, wholeWord, setWholeWord),
      mode === "strip-html" && check(c.htmlBreaks, htmlBreaks, setHtmlBreaks),
      mode === "strip-html" && check(c.decodeEntities, decodeEntities, setDecodeEntities),
      mode === "strip-accents" && check(c.specialLetters, specialLetters, setSpecialLetters),
      mode === "unicode-normalize" && (
        <label htmlFor={formId} className="flex flex-wrap items-center gap-2 text-sm">
          {c.normalForm}
          <select id={formId} className="input min-h-9 w-auto py-1" value={normalForm} onChange={(e) => setNormalForm(e.target.value as NormalForm)}>
            {FORMS.map((f) => (
              <option key={f} value={f}>
                {c.forms[f]}
              </option>
            ))}
          </select>
        </label>
      ),
      mode === "number-lines" && (
        <div className="flex flex-wrap items-center gap-4">
          <label htmlFor={startId} className="flex items-center gap-2 text-sm">
            {c.numberStart}
            <input
              id={startId}
              type="number"
              inputMode="numeric"
              min={0}
              className="input min-h-9 w-24 py-1"
              value={numberStartText}
              onChange={(e) => setNumberStartText(e.target.value)}
              onBlur={() => setNumberStartText(String(numberStart))}
            />
          </label>
          <label htmlFor={sepId} className="flex items-center gap-2 text-sm">
            {c.numberSeparator}
            <select id={sepId} className="input min-h-9 w-auto py-1 font-mono" value={numberSeparator} onChange={(e) => setNumberSeparator(e.target.value)}>
              {SEPARATORS.map((s) => (
                <option key={s} value={s}>
                  {s === "\t" ? c.tab : s === " " ? c.space : `1${s.trimEnd()}`}
                </option>
              ))}
            </select>
          </label>
        </div>
      ),
      mode === "number-lines" && check(c.numberSkipEmpty, numberSkipEmpty, setNumberSkipEmpty),
      mode === "number-lines" && check(c.numberPad, numberPad, setNumberPad),
      mode === "base64-encode" && check(c.base64UrlSafe, base64UrlSafe, setBase64UrlSafe),
      mode === "url-encode" && check(c.urlWhole, urlWhole, setUrlWhole),
      mode === "url-encode" && !urlWhole && check(c.urlForm, urlForm, setUrlForm),
      mode === "url-decode" && check(c.urlPlusIsSpace, urlPlusIsSpace, setUrlPlusIsSpace),
      mode === "html-encode" && check(c.htmlEncodeAll, htmlEncodeAll, setHtmlEncodeAll),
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
              <div className="flex flex-wrap gap-x-6 gap-y-2">{options.map((o, i) => (
                <div key={i} className="contents">
                  {o}
                </div>
              ))}</div>
            </fieldset>
          )}
        </div>

        <div className="card p-3 sm:p-4">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <label htmlFor={outputId} className="text-sm font-semibold">
              {ui.outputLabel}
            </label>
            {result && mode === "find-replace" && (
              <span className="text-muted text-sm" role="status" data-testid="replace-summary">
                {format(c.replacements, { count: nf.format(result.replacements ?? 0) })}
              </span>
            )}
            {result && LINE_MODES.includes(mode) && (
              <span className="text-muted text-sm" role="status" data-testid="line-summary">
                {format(c.lineSummary, { before: nf.format(result.linesBefore), after: nf.format(result.linesAfter) })}
              </span>
            )}
            <div className="ml-auto flex flex-wrap gap-2">
              {mode === "shuffle" && (
                <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => setShuffles((n) => n + 1)} disabled={!result || !!result.error}>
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
                disabled={!result || !!result.error}
              >
                <ArrowUp size={16} aria-hidden="true" /> {c.useAsInput}
              </button>
              <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={copy} disabled={!result || !!result.error}>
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
          {result?.error && (
            <p role="alert" className="bg-danger-soft text-danger mb-2 rounded-xl px-4 py-3 text-sm" data-testid="transform-error">
              {c.errors[result.error]}
            </p>
          )}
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
