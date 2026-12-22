"use client";

/** CSV column selector, row filter, deduplicator, sorter and transpose. */
import { ArrowDown, ArrowUp, CircleAlert, Download, FileText, X } from "lucide-react";
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton } from "@/tools/math/fields";
import { readTextFile, TEXT_FILE_LIMIT } from "@/tools/text/read-text-file";
import type { ToolUiProps } from "@/tools/types";
import { detectDelimiter, parseCsv, writeCsv, type Delimiter } from "./csv";
import { columnNames, dedupe, filterRows, fromTable, selectColumns, sortRows, toTable, transpose, type FilterOp, type SortKey } from "./csv-ops";
import { Check, DelimiterSelect, delimiterLabel, Preview } from "./CsvTools";

type Mode = "csv-column-selector" | "csv-row-filter" | "csv-deduplicator" | "csv-sorter" | "csv-transpose";
type Ui = Messages["common"]["csvOps"];

const SHOWN_CHARS = 200_000;
const EXAMPLE =
  "name,city,score,email\nAda Lovelace,London,92,ada@example.com\nAlan Turing,Manchester,88,alan@example.com\nGrace Hopper,New York,95,grace@example.com\nAda Lovelace,London,92,ada@example.com\nKatherine Johnson,Hampton,90,katherine@example.com\n";
const OPS: FilterOp[] = ["contains", "not_contains", "equals", "not_equals", "starts", "ends", "empty", "not_empty", "gt", "lt", "regex"];

function Select({ label, value, onChange, options, testId }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][]; testId: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <select id={id} className="input mt-1 max-w-64" value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </div>
  );
}

function CsvOpsTool({ mode, slug, input, toolUi }: { mode: Mode; slug: string; input: TextInputSpec; toolUi: { outputLabel: string } }) {
  const { locale, common } = useI18n();
  const c = common.csv;
  const u: Ui = common.csvOps;
  const [text, setText] = useState(EXAMPLE);
  const [fileName, setFileName] = useState("");
  const [notice, setNotice] = useState("");
  const [inDelim, setInDelim] = useState<Delimiter | "auto">("auto");
  const [header, setHeader] = useState(true);
  // Column selector: the chosen columns in output order.
  const [picked, setPicked] = useState<number[] | null>(null);
  // Row filter
  const [fColumn, setFColumn] = useState(1);
  const [fOp, setFOp] = useState<FilterOp>("contains");
  const [fValue, setFValue] = useState("London");
  const [fCase, setFCase] = useState(false);
  // Deduplicator
  const [dColumns, setDColumns] = useState<number[]>([]);
  const [dKeep, setDKeep] = useState<"first" | "last">("first");
  const [dCase, setDCase] = useState(true);
  // Sorter
  const [keys, setKeys] = useState<SortKey[]>([{ column: 2, order: "desc", type: "auto" }]);
  const fileRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<string | null>(null);
  const ids = { input: useId(), output: useId(), cols: useId() };
  const deferred = useDeferredValue(text);
  useEffect(() => {
    if (text !== EXAMPLE) recordRecent(slug);
  }, [text, slug]);
  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  const delimiter = inDelim === "auto" ? detectDelimiter(deferred) : inDelim;
  const parsed = useMemo(() => parseCsv(deferred, delimiter), [deferred, delimiter]);
  const names = columnNames(parsed.rows, header, (n) => format(u.column, { n }));
  const order = (picked ?? names.map((_, i) => i)).filter((i) => i < names.length);

  const result = useMemo(():
    | { ok: true; rows: string[][]; removed?: number }
    | { ok: false; error: "bad_regex" | "not_number" } => {
    const table = toTable(parsed.rows, header);
    switch (mode) {
      case "csv-column-selector":
        return { ok: true, rows: selectColumns(parsed.rows, order) };
      case "csv-row-filter": {
        const r = filterRows(table, { column: fColumn, op: fOp, value: fValue, caseSensitive: fCase });
        return r.ok ? { ok: true, rows: fromTable(r.table), removed: r.removed } : r;
      }
      case "csv-deduplicator": {
        const r = dedupe(table, { columns: dColumns, keep: dKeep, ignoreCase: dCase, trim: true });
        return { ok: true, rows: fromTable(r.table), removed: r.removed };
      }
      case "csv-sorter":
        return { ok: true, rows: fromTable(sortRows(table, keys, locale)) };
      case "csv-transpose":
        return { ok: true, rows: transpose(parsed.rows) };
    }
    // `order` is derived from picked and the column count.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parsed, header, mode, picked, names.length, fColumn, fOp, fValue, fCase, dColumns, dKeep, dCase, keys, locale]);
  const output = result.ok ? writeCsv(result.rows, { delimiter }) : "";

  function change(value: string) {
    setNotice(value.length > input.maxChars ? format(common.textTool.truncated, { chars: input.maxChars.toLocaleString(locale) }) : "");
    setText(value.slice(0, input.maxChars));
    setPicked(null);
  }
  async function open(file: File | undefined) {
    if (!file) return;
    const r = await readTextFile(file);
    if (!r.ok) return setNotice(r.reason === "too_large" ? format(common.textTool.fileTooLarge, { size: formatBytes(TEXT_FILE_LIMIT, locale) }) : common.textTool.notText);
    setFileName(file.name.replace(/\.[^.]+$/, ""));
    change(r.text);
  }
  function download() {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = URL.createObjectURL(new Blob(["﻿" + output], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = urlRef.current;
    a.download = `${fileName || "result"}${delimiter === "\t" ? ".tsv" : ".csv"}`;
    a.click();
  }
  const move = (pos: number, by: number) =>
    setPicked(() => {
      const next = [...order];
      const [x] = next.splice(pos, 1);
      next.splice(pos + by, 0, x);
      return next;
    });
  const columnOptions: [string, string][] = names.map((n, i) => [String(i), n]);
  // Transpose has no header option: every row counts.
  const hasHeader = header && mode !== "csv-transpose";
  const dataRows = hasHeader ? Math.max(0, parsed.rows.length - 1) : parsed.rows.length;
  const outRows = result.ok ? (hasHeader ? Math.max(0, result.rows.length - 1) : result.rows.length) : 0;

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={ids.input} className="text-sm font-semibold">
            CSV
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
            accept=".csv,.tsv,.tab,.txt,text/csv,text/tab-separated-values,text/plain"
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
        <textarea id={ids.input} className="input min-h-40 w-full resize-y py-2 font-mono text-sm" value={text} onChange={(e) => change(e.target.value)} spellCheck={false} autoCapitalize="off" autoCorrect="off" data-testid="csv-input" />
        {notice && (
          <p role="status" className="text-muted text-sm">
            {notice}
          </p>
        )}
        <div className="flex flex-wrap items-end gap-x-5 gap-y-2">
          <DelimiterSelect label={c.inputDelimiter} value={inDelim} onChange={setInDelim} auto={c.auto} testId="csv-in-delim" />
          {mode !== "csv-transpose" && <Check label={c.header} checked={header} onChange={setHeader} testId="csv-header" />}
        </div>
      </div>

      {parsed.rows.length > 0 && mode !== "csv-transpose" && (
        <div className="card space-y-3 p-3 sm:p-4">
          {mode === "csv-column-selector" && (
            <fieldset>
              <legend className="mb-1 text-sm font-semibold">{u.columnsToKeep}</legend>
              <ul className="space-y-1" data-testid="col-list">
                {order.map((col, pos) => (
                  <li key={col} className="flex items-center gap-2">
                    <span className="text-muted w-6 text-right text-xs">{pos + 1}</span>
                    <span className="min-w-0 flex-1 truncate text-sm">{names[col]}</span>
                    <button type="button" className="btn btn-ghost min-h-8 px-2" onClick={() => move(pos, -1)} disabled={pos === 0} aria-label={format(u.moveUp, { name: names[col] })}>
                      <ArrowUp size={14} aria-hidden="true" />
                    </button>
                    <button type="button" className="btn btn-ghost min-h-8 px-2" onClick={() => move(pos, 1)} disabled={pos === order.length - 1} aria-label={format(u.moveDown, { name: names[col] })}>
                      <ArrowDown size={14} aria-hidden="true" />
                    </button>
                    <button type="button" className="btn btn-ghost min-h-8 px-2" onClick={() => setPicked(order.filter((x) => x !== col))} disabled={order.length === 1} aria-label={format(u.removeColumn, { name: names[col] })} data-testid={`col-remove-${col}`}>
                      <X size={14} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
              {order.length < names.length && (
                <div className="mt-2 flex flex-wrap gap-1">
                  <span className="text-muted text-sm">{u.removed}</span>
                  {names.map((n, i) =>
                    order.includes(i) ? null : (
                      <button key={i} type="button" className="btn btn-secondary min-h-8 px-2 text-xs" onClick={() => setPicked([...order, i])} data-testid={`col-add-${i}`}>
                        + {n}
                      </button>
                    ),
                  )}
                </div>
              )}
            </fieldset>
          )}

          {mode === "csv-row-filter" && (
            <div className="flex flex-wrap items-end gap-3">
              <Select label={u.column} value={String(fColumn)} onChange={(v) => setFColumn(Number(v))} options={columnOptions} testId="filter-column" />
              <Select label={u.condition} value={fOp} onChange={(v) => setFOp(v as FilterOp)} options={OPS.map((o) => [o, u.ops[o]])} testId="filter-op" />
              {fOp !== "empty" && fOp !== "not_empty" && (
                <FilterValue label={u.value} value={fValue} onChange={setFValue} />
              )}
              {!["empty", "not_empty", "gt", "lt"].includes(fOp) && <Check label={u.caseSensitive} checked={fCase} onChange={setFCase} testId="filter-case" />}
            </div>
          )}

          {mode === "csv-deduplicator" && (
            <div className="space-y-2">
              <fieldset>
                <legend className="text-sm font-semibold">{u.compareBy}</legend>
                <p className="text-muted text-xs">{u.compareHint}</p>
                <div className="mt-1 flex flex-wrap gap-x-4">
                  {names.map((n, i) => (
                    <Check key={i} label={n} checked={dColumns.includes(i)} onChange={(on) => setDColumns((d) => (on ? [...d, i].sort((a, b) => a - b) : d.filter((x) => x !== i)))} testId={`dedupe-col-${i}`} />
                  ))}
                </div>
              </fieldset>
              <div className="flex flex-wrap items-end gap-3">
                <Select label={u.keep} value={dKeep} onChange={(v) => setDKeep(v as "first" | "last")} options={[["first", u.keepFirst], ["last", u.keepLast]]} testId="dedupe-keep" />
                <Check label={u.ignoreCase} checked={dCase} onChange={setDCase} testId="dedupe-case" />
              </div>
            </div>
          )}

          {mode === "csv-sorter" && (
            <div className="space-y-2">
              {keys.map((k, i) => (
                <div key={i} className="flex flex-wrap items-end gap-3" data-testid={`sort-key-${i}`}>
                  <Select label={i === 0 ? u.sortBy : u.thenBy} value={String(k.column)} onChange={(v) => setKeys((ks) => ks.map((x, j) => (j === i ? { ...x, column: Number(v) } : x)))} options={columnOptions} testId={`sort-column-${i}`} />
                  <Select label={u.order} value={k.order} onChange={(v) => setKeys((ks) => ks.map((x, j) => (j === i ? { ...x, order: v as "asc" | "desc" } : x)))} options={[["asc", u.asc], ["desc", u.desc]]} testId={`sort-order-${i}`} />
                  <Select label={u.sortAs} value={k.type} onChange={(v) => setKeys((ks) => ks.map((x, j) => (j === i ? { ...x, type: v as SortKey["type"] } : x)))} options={[["auto", u.types.auto], ["text", u.types.text], ["number", u.types.number]]} testId={`sort-type-${i}`} />
                  {i > 0 && (
                    <button type="button" className="btn btn-ghost min-h-10 px-2" onClick={() => setKeys((ks) => ks.filter((_, j) => j !== i))} aria-label={u.removeKey}>
                      <X size={16} aria-hidden="true" />
                    </button>
                  )}
                </div>
              ))}
              {keys.length < 3 && (
                <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => setKeys((ks) => [...ks, { column: 0, order: "asc", type: "auto" }])} data-testid="sort-add">
                  {u.addKey}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {!result.ok && (
        <p role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid="csv-error">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
          {u.errors[result.error]}
        </p>
      )}

      {result.ok && parsed.rows.length > 0 && (
        <div className="card space-y-3 p-3 sm:p-4" aria-live="polite">
          <p className="text-sm" data-testid="csv-summary">
            {format(u.summary, { from: plural(locale, dataRows, c.records), to: plural(locale, outRows, c.records) })}
            {result.removed !== undefined && ` · ${plural(locale, result.removed, u.removedRows)}`}
            {inDelim === "auto" && ` · ${format(c.detected, { delimiter: delimiterLabel(delimiter, c) })}`}
          </p>
          {parsed.problems.length > 0 && (
            <ul className="text-warning space-y-1 text-sm">
              {parsed.problems.slice(0, 5).map((p) => (
                <li key={`${p.line}-${p.kind}`}>{format(c.problems[p.kind], { line: p.line })}</li>
              ))}
            </ul>
          )}
          <Preview rows={result.rows} c={c} header={hasHeader} />
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={ids.output} className="text-sm font-semibold">
              {toolUi.outputLabel}
            </label>
            <div className="ml-auto flex items-center gap-1">
              <CopyButton text={output} />
              <button type="button" className="btn btn-primary min-h-9 px-3 text-sm" onClick={download} data-testid="csv-download">
                <Download size={16} aria-hidden="true" /> {format(c.download, { ext: delimiter === "\t" ? ".tsv" : ".csv" })}
              </button>
            </div>
          </div>
          <textarea id={ids.output} readOnly className="input min-h-40 w-full resize-y py-2 font-mono text-sm" value={output.length > SHOWN_CHARS ? output.slice(0, SHOWN_CHARS) : output} data-testid="csv-output" />
          {output.length > SHOWN_CHARS && <p className="text-muted text-xs">{format(c.truncatedOutput, { size: formatBytes(output.length, locale) })}</p>}
          <p className="text-muted text-xs">{u.note}</p>
        </div>
      )}
    </div>
  );
}

function FilterValue({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <div className="min-w-0 basis-48">
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <input id={id} type="text" className="input mt-1 w-full" value={value} onChange={(e) => onChange(e.target.value)} spellCheck={false} data-testid="filter-value" />
    </div>
  );
}

const make = (mode: Mode) =>
  function Tool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
    return <CsvOpsTool mode={mode} slug={slug} input={input} toolUi={(messages as Messages["tools"]["csv-sorter"]).ui} />;
  };

export const CsvColumnSelectorTool = make("csv-column-selector");
export const CsvRowFilterTool = make("csv-row-filter");
export const CsvDeduplicatorTool = make("csv-deduplicator");
export const CsvSorterTool = make("csv-sorter");
export const CsvTransposeTool = make("csv-transpose");
