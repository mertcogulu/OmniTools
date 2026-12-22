"use client";

/** CSV ↔ JSON, TSV ↔ CSV and delimiter conversion, live, with a preview and a download. */
import { CircleAlert, Download, FileText, X } from "lucide-react";
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton } from "@/tools/math/fields";
import { readTextFile, TEXT_FILE_LIMIT } from "@/tools/text/read-text-file";
import type { ToolUiProps } from "@/tools/types";
import { csvToJson, DELIMITERS, detectDelimiter, jsonToRows, parseCsv, type CsvProblem, type Delimiter, type JsonToCsvError, writeCsv } from "./csv";

type Mode = "csv-to-json" | "json-to-csv" | "tsv-to-csv" | "csv-to-tsv" | "csv-delimiter-converter";
type C = Messages["common"]["csv"];

const SHOWN_CHARS = 200_000;
const PREVIEW_ROWS = 10;

const EXAMPLES: Record<Mode, string> = {
  "csv-to-json": 'id,name,city,active\n1,Ada Lovelace,London,true\n2,"Doe, Jane",Paris,false\n',
  "json-to-csv": '[\n  {"id": 1, "name": "Ada Lovelace", "address": {"city": "London"}},\n  {"id": 2, "name": "Doe, Jane", "address": {"city": "Paris"}}\n]\n',
  "tsv-to-csv": "id\tname\tcity\n1\tAda Lovelace\tLondon\n2\tDoe, Jane\tParis\n",
  "csv-to-tsv": 'id,name,city\n1,Ada Lovelace,London\n2,"Doe, Jane",Paris\n',
  "csv-delimiter-converter": 'id,name,price\n1,Coffee,"3,50"\n2,Tea,"2,80"\n',
};

type Result =
  | { ok: true; text: string; rows: string[][]; problems: CsvProblem[]; delimiterUsed?: Delimiter; ext: string; mime: string }
  | { ok: false; error: JsonToCsvError };

export function delimiterLabel(d: Delimiter, c: C) {
  return d === "," ? c.delimiters.comma : d === ";" ? c.delimiters.semicolon : d === "\t" ? c.delimiters.tab : c.delimiters.pipe;
}

export function DelimiterSelect({ label, value, onChange, auto, testId }: { label: string; value: Delimiter | "auto"; onChange: (d: Delimiter | "auto") => void; auto?: string; testId: string }) {
  const { common } = useI18n();
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <select id={id} className="input mt-1" value={value === "\t" ? "tab" : value} onChange={(e) => onChange(e.target.value === "tab" ? "\t" : (e.target.value as Delimiter | "auto"))} data-testid={testId}>
        {auto && <option value="auto">{auto}</option>}
        {DELIMITERS.map((d) => (
          <option key={d} value={d === "\t" ? "tab" : d}>
            {delimiterLabel(d, common.csv)}
          </option>
        ))}
      </select>
    </div>
  );
}

export function Check({ label, checked, onChange, testId }: { label: string; checked: boolean; onChange: (v: boolean) => void; testId: string }) {
  return (
    <label className="flex min-h-10 items-center gap-2 text-sm">
      <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      <span>{label}</span>
    </label>
  );
}

export function Preview({ rows, c, header }: { rows: string[][]; c: C; header: boolean }) {
  const id = useId();
  if (!rows.length) return null;
  const width = Math.max(...rows.slice(0, PREVIEW_ROWS + 1).map((r) => r.length));
  const head = header ? rows[0] : null;
  const body = (header ? rows.slice(1) : rows).slice(0, PREVIEW_ROWS);
  return (
    <div className="space-y-1">
      <p id={id} className="text-sm font-semibold">
        {c.preview}
      </p>
      <div className="max-h-72 overflow-auto rounded-lg border border-[var(--color-border)]" tabIndex={0} role="region" aria-labelledby={id}>
        <table className="w-full text-sm" data-testid="csv-preview">
          {head && (
            <thead className="bg-surface-2 sticky top-0">
              <tr>
                {Array.from({ length: width }, (_, i) => (
                  <th key={i} scope="col" className="px-3 py-1.5 text-left font-semibold whitespace-nowrap">
                    {head[i] ?? ""}
                  </th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {body.map((r, ri) => (
              <tr key={ri} className="border-border border-t align-top">
                {Array.from({ length: width }, (_, i) => (
                  <td key={i} className="max-w-64 px-3 py-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
                    {r[i] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CsvTool({ mode, slug, input, ui }: { mode: Mode; slug: string; input: TextInputSpec; ui: { inputLabel: string; outputLabel: string } }) {
  const { locale, common } = useI18n();
  const c = common.csv;
  const [text, setText] = useState(EXAMPLES[mode]);
  const [fileName, setFileName] = useState("");
  const [notice, setNotice] = useState("");
  const [inDelim, setInDelim] = useState<Delimiter | "auto">(mode === "tsv-to-csv" ? "\t" : "auto");
  const [outDelim, setOutDelim] = useState<Delimiter>(mode === "csv-delimiter-converter" ? ";" : ",");
  const [header, setHeader] = useState(true);
  const [infer, setInfer] = useState(true);
  const [pretty, setPretty] = useState(true);
  const [flatten, setFlatten] = useState(true);
  const [protect, setProtect] = useState(false);
  const [crlf, setCrlf] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<string | null>(null);
  const ids = { input: useId(), output: useId() };
  const deferred = useDeferredValue(text);
  useEffect(() => {
    if (text !== EXAMPLES[mode]) recordRecent(slug);
  }, [text, mode, slug]);
  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  const result: Result | null = useMemo(() => {
    if (!deferred.trim()) return null;
    const write = { lineEnding: crlf ? ("\r\n" as const) : ("\n" as const), protectFormulas: protect };
    if (mode === "json-to-csv") {
      const r = jsonToRows(deferred, flatten);
      if (!r.ok) return r;
      return { ok: true, text: writeCsv(r.rows, { delimiter: outDelim, ...write }), rows: r.rows, problems: [], ext: outDelim === "\t" ? ".tsv" : ".csv", mime: "text/csv" };
    }
    const d = inDelim === "auto" ? detectDelimiter(deferred) : inDelim;
    const parsed = parseCsv(deferred, d);
    if (mode === "csv-to-json") {
      const json = csvToJson(parsed.rows, { header, infer });
      return { ok: true, text: JSON.stringify(json, null, pretty ? 2 : undefined) + "\n", rows: parsed.rows, problems: parsed.problems, delimiterUsed: d, ext: ".json", mime: "application/json" };
    }
    const target: Delimiter = mode === "csv-to-tsv" ? "\t" : mode === "tsv-to-csv" ? "," : outDelim;
    return { ok: true, text: writeCsv(parsed.rows, { delimiter: target, ...write }), rows: parsed.rows, problems: parsed.problems, delimiterUsed: d, ext: target === "\t" ? ".tsv" : ".csv", mime: target === "\t" ? "text/tab-separated-values" : "text/csv" };
  }, [deferred, mode, inDelim, outDelim, header, infer, pretty, flatten, protect, crlf]);

  function change(value: string) {
    setNotice(value.length > input.maxChars ? format(common.textTool.truncated, { chars: input.maxChars.toLocaleString(locale) }) : "");
    setText(value.slice(0, input.maxChars));
  }

  async function open(file: File | undefined) {
    if (!file) return;
    const r = await readTextFile(file);
    if (!r.ok) return setNotice(r.reason === "too_large" ? format(common.textTool.fileTooLarge, { size: formatBytes(TEXT_FILE_LIMIT, locale) }) : common.textTool.notText);
    setFileName(file.name.replace(/\.[^.]+$/, ""));
    change(r.text);
  }

  function download() {
    if (!result?.ok) return;
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    // A BOM helps Excel read UTF-8 CSV correctly; JSON stays without one.
    const bom = result.ext === ".json" ? "" : "﻿";
    urlRef.current = URL.createObjectURL(new Blob([bom + result.text], { type: `${result.mime};charset=utf-8` }));
    const a = document.createElement("a");
    a.href = urlRef.current;
    a.download = `${fileName || "converted"}${result.ext}`;
    a.click();
  }

  const isCsvIn = mode !== "json-to-csv";
  const columns = result?.ok ? Math.max(0, ...result.rows.map((r) => r.length)) : 0;
  const records = result?.ok ? (mode === "csv-to-json" && header ? Math.max(0, result.rows.length - 1) : result.rows.length) : 0;

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={ids.input} className="text-sm font-semibold">
            {ui.inputLabel}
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
            accept={isCsvIn ? ".csv,.tsv,.tab,.txt,text/csv,text/tab-separated-values,text/plain" : ".json,.txt,application/json,text/plain"}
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
          id={ids.input}
          className="input min-h-48 w-full resize-y py-2 font-mono text-sm"
          value={text}
          onChange={(e) => change(e.target.value)}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          data-testid="csv-input"
        />
        {notice && (
          <p role="status" className="text-muted text-sm">
            {notice}
          </p>
        )}
        <div className="flex flex-wrap items-end gap-x-5 gap-y-2">
          {isCsvIn && mode !== "tsv-to-csv" && <DelimiterSelect label={c.inputDelimiter} value={inDelim} onChange={setInDelim} auto={c.auto} testId="csv-in-delim" />}
          {(mode === "json-to-csv" || mode === "csv-delimiter-converter") && (
            <DelimiterSelect label={c.outputDelimiter} value={outDelim} onChange={(d) => d !== "auto" && setOutDelim(d)} testId="csv-out-delim" />
          )}
          {mode === "csv-to-json" && (
            <>
              <Check label={c.header} checked={header} onChange={setHeader} testId="csv-header" />
              <Check label={c.infer} checked={infer} onChange={setInfer} testId="csv-infer" />
              <Check label={c.pretty} checked={pretty} onChange={setPretty} testId="csv-pretty" />
            </>
          )}
          {mode === "json-to-csv" && <Check label={c.flatten} checked={flatten} onChange={setFlatten} testId="csv-flatten" />}
          {mode !== "csv-to-json" && (
            <>
              <Check label={c.protect} checked={protect} onChange={setProtect} testId="csv-protect" />
              <Check label={c.crlf} checked={crlf} onChange={setCrlf} testId="csv-crlf" />
            </>
          )}
        </div>
      </div>

      {result && !result.ok && (
        <p role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid="csv-error">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
          {c.jsonErrors[result.error]}
        </p>
      )}

      {result?.ok && (
        <div className="card space-y-3 p-3 sm:p-4" aria-live="polite">
          <p className="text-sm" data-testid="csv-summary">
            {plural(locale, records, c.records)} · {plural(locale, columns, c.columns)}
            {result.delimiterUsed && inDelim === "auto" && ` · ${format(c.detected, { delimiter: delimiterLabel(result.delimiterUsed, c) })}`}
          </p>
          {result.problems.length > 0 && (
            <ul className="text-warning space-y-1 text-sm" data-testid="csv-problems">
              {result.problems.slice(0, 5).map((p) => (
                <li key={`${p.line}-${p.kind}`}>{format(c.problems[p.kind], { line: p.line })}</li>
              ))}
            </ul>
          )}
          <Preview rows={result.rows} c={c} header={mode !== "csv-to-json" || header} />
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={ids.output} className="text-sm font-semibold">
              {ui.outputLabel}
            </label>
            <div className="ml-auto flex items-center gap-1">
              <CopyButton text={result.text} />
              <button type="button" className="btn btn-primary min-h-9 px-3 text-sm" onClick={download} data-testid="csv-download">
                <Download size={16} aria-hidden="true" /> {format(c.download, { ext: result.ext })}
              </button>
            </div>
          </div>
          <textarea
            id={ids.output}
            readOnly
            className="input min-h-48 w-full resize-y py-2 font-mono text-sm"
            value={result.text.length > SHOWN_CHARS ? result.text.slice(0, SHOWN_CHARS) : result.text}
            data-testid="csv-output"
          />
          {result.text.length > SHOWN_CHARS && <p className="text-muted text-xs">{format(c.truncatedOutput, { size: formatBytes(result.text.length, locale) })}</p>}
          <p className="text-muted text-xs">{mode === "csv-to-json" ? c.noteJson : c.noteCsv}</p>
        </div>
      )}
    </div>
  );
}

const make = (mode: Mode) =>
  function Tool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
    return <CsvTool mode={mode} slug={slug} input={input} ui={(messages as Messages["tools"]["csv-to-json"]).ui} />;
  };

export const CsvToJsonTool = make("csv-to-json");
export const JsonToCsvTool = make("json-to-csv");
export const TsvToCsvTool = make("tsv-to-csv");
export const CsvToTsvTool = make("csv-to-tsv");
export const CsvDelimiterTool = make("csv-delimiter-converter");
