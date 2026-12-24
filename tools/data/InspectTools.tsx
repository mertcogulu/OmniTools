"use client";

/** CSV missing value report, CSV profiler, CSV → HTML table, HTML table → CSV, JSON table viewer and JSON flattener. */
import { ArrowDown, ArrowUp, Download, FileText, X } from "lucide-react";
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton } from "@/tools/math/fields";
import { readTextFile, TEXT_FILE_LIMIT } from "@/tools/text/read-text-file";
import type { ToolUiProps } from "@/tools/types";
import { formatNumber } from "@/tools/units/units";
import { detectDelimiter, jsonToRows, parseCsv, writeCsv, type Delimiter, type JsonValue } from "./csv";
import { toNumber } from "./csv-ops";
import { Check, DelimiterSelect, Preview } from "./CsvTools";
import { csvToHtml, flattenJson, missingReport, parseHtmlTables, profileTable, unflattenJson, type ColumnProfile } from "./inspect";

type Ui = Record<string, string> & { types?: Record<string, string>; errors?: Record<string, string> };
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;
const SHOWN_CHARS = 200_000;
const CSV_EXAMPLE =
  "id,name,city,joined,score,active\n1,Ada,London,2023-01-15,92,yes\n2,Alan,,2023-03-02,88,no\n3,Grace,New York,2022-11-30,N/A,yes\n4,Katherine,Hampton,,90,yes\n5,Linus,Helsinki,2024-06-01,75,\n";

/* ---------- shared pieces ---------- */

function useSource(slug: string, example: string, maxChars: number) {
  const { locale, common } = useI18n();
  const [text, setText] = useState(example);
  const [fileName, setFileName] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (text !== example) recordRecent(slug);
  }, [text, example, slug]);
  const change = (value: string) => {
    setNotice(value.length > maxChars ? format(common.textTool.truncated, { chars: maxChars.toLocaleString(locale) }) : "");
    setText(value.slice(0, maxChars));
  };
  const open = async (file: File | undefined) => {
    if (!file) return;
    const r = await readTextFile(file);
    if (!r.ok) return setNotice(r.reason === "too_large" ? format(common.textTool.fileTooLarge, { size: formatBytes(TEXT_FILE_LIMIT, locale) }) : common.textTool.notText);
    setFileName(file.name.replace(/\.[^.]+$/, ""));
    change(r.text);
  };
  return { text, change, open, notice, fileName };
}

function SourceCard({ label, accept, source, children }: { label: string; accept: string; source: ReturnType<typeof useSource>; children?: React.ReactNode }) {
  const { common } = useI18n();
  const fileRef = useRef<HTMLInputElement>(null);
  const id = useId();
  return (
    <div className="card space-y-3 p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={id} className="text-sm font-semibold">
          {label}
        </label>
        <div className="ml-auto flex gap-2">
          <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => fileRef.current?.click()}>
            <FileText size={16} aria-hidden="true" /> {common.textTool.openFile}
          </button>
          <button type="button" className="btn btn-ghost min-h-9 px-3 text-sm" onClick={() => source.change("")} disabled={!source.text}>
            <X size={16} aria-hidden="true" /> {common.textTool.clear}
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept={accept}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="text-file-input"
          onChange={(e) => {
            void source.open(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>
      <textarea id={id} className="input min-h-40 w-full resize-y py-2 font-mono text-sm" value={source.text} onChange={(e) => source.change(e.target.value)} spellCheck={false} autoCapitalize="off" autoCorrect="off" data-testid="data-input" />
      {source.notice && (
        <p role="status" className="text-muted text-sm">
          {source.notice}
        </p>
      )}
      {children}
    </div>
  );
}

function useDownload() {
  const url = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (url.current) URL.revokeObjectURL(url.current);
    },
    [],
  );
  return (content: string, name: string, type: string) => {
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement("a");
    a.href = url.current;
    a.download = name;
    a.click();
  };
}

function OutputCard({ label, text, onDownload, downloadLabel, children }: { label: string; text: string; onDownload: () => void; downloadLabel: string; children?: React.ReactNode }) {
  const { locale, common } = useI18n();
  const id = useId();
  return (
    <div className="card space-y-3 p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={id} className="text-sm font-semibold">
          {label}
        </label>
        <div className="ml-auto flex items-center gap-1">
          <CopyButton text={text} />
          <button type="button" className="btn btn-primary min-h-9 px-3 text-sm" onClick={onDownload} disabled={!text} data-testid="data-download">
            <Download size={16} aria-hidden="true" /> {downloadLabel}
          </button>
        </div>
      </div>
      <textarea id={id} readOnly className="input min-h-40 w-full resize-y py-2 font-mono text-sm" value={text.length > SHOWN_CHARS ? text.slice(0, SHOWN_CHARS) : text} data-testid="data-output" />
      {text.length > SHOWN_CHARS && <p className="text-muted text-xs">{format(common.csv.truncatedOutput, { size: formatBytes(text.length, locale) })}</p>}
      {children}
    </div>
  );
}

/** Parsed CSV with the delimiter and header controls shared by the CSV tools. */
function useCsv(text: string) {
  const [inDelim, setInDelim] = useState<Delimiter | "auto">("auto");
  const [header, setHeader] = useState(true);
  const deferred = useDeferredValue(text);
  const delimiter = inDelim === "auto" ? detectDelimiter(deferred) : inDelim;
  const parsed = useMemo(() => parseCsv(deferred, delimiter), [deferred, delimiter]);
  const rows = parsed.rows;
  const head = header && rows.length ? rows[0]! : [];
  const body = header ? rows.slice(1) : rows;
  return { inDelim, setInDelim, header, setHeader, delimiter, rows, head, body };
}

function CsvControls({ csv }: { csv: ReturnType<typeof useCsv> }) {
  const { common } = useI18n();
  return (
    <div className="flex flex-wrap items-end gap-x-5 gap-y-2">
      <DelimiterSelect label={common.csv.inputDelimiter} value={csv.inDelim} onChange={csv.setInDelim} auto={common.csv.auto} testId="csv-in-delim" />
      <Check label={common.csv.header} checked={csv.header} onChange={csv.setHeader} testId="csv-header" />
    </div>
  );
}

function ScrollTable({ label, children, testId }: { label: string; children: React.ReactNode; testId: string }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <p id={id} className="text-sm font-semibold">
        {label}
      </p>
      <div className="max-h-[32rem] overflow-auto rounded-lg border border-[var(--color-border)]" tabIndex={0} role="region" aria-labelledby={id}>
        <table className="w-full text-sm" data-testid={testId}>
          {children}
        </table>
      </div>
    </div>
  );
}

const Th = ({ children, right }: { children: React.ReactNode; right?: boolean }) => (
  <th scope="col" className={`bg-surface-2 sticky top-0 px-3 py-1.5 font-semibold whitespace-nowrap ${right ? "text-right" : "text-left"}`}>
    {children}
  </th>
);
const csvAccept = ".csv,.tsv,.tab,.txt,text/csv,text/tab-separated-values,text/plain";

/* ---------- T266 missing values ---------- */

export function MissingValuesTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const source = useSource(slug, CSV_EXAMPLE, input.maxChars);
  const csv = useCsv(source.text);
  const [markers, setMarkers] = useState(true);
  const download = useDownload();
  const report = useMemo(() => missingReport(csv.head, csv.body, markers), [csv.head, csv.body, markers]);
  const pct = (x: number) => `${formatNumber(Math.round(x * 10) / 10, locale)}%`;
  const reportCsv = writeCsv([[ui.column!, ui.empty!, ui.markers!, ui.missing!, "%"], ...report.columns.map((c) => [c.name, String(c.empty), String(c.markers), String(c.missing), (Math.round(c.percent * 10) / 10).toString()])], { delimiter: "," });

  return (
    <div className="space-y-4">
      <SourceCard label="CSV" accept={csvAccept} source={source}>
        <CsvControls csv={csv} />
        <Check label={ui.useMarkers!} checked={markers} onChange={setMarkers} testId="mv-markers" />
      </SourceCard>
      {report.rows > 0 && (
        <div className="card space-y-4 p-3 sm:p-4" aria-live="polite">
          <p data-testid="mv-summary">{format(ui.summary!, { missing: report.totalMissing, rows: report.incompleteCount, total: report.rows })}</p>
          <ScrollTable label={ui.byColumn!} testId="mv-table">
            <thead>
              <tr>
                <Th>{ui.column}</Th>
                <Th right>{ui.empty}</Th>
                {markers && <Th right>{ui.markers}</Th>}
                <Th right>{ui.missing}</Th>
                <Th>{ui.share}</Th>
              </tr>
            </thead>
            <tbody>
              {report.columns.map((c, i) => (
                <tr key={i} className="border-border border-t">
                  <td className="px-3 py-1.5">{c.name}</td>
                  <td className="px-3 py-1.5 text-right font-mono">{c.empty}</td>
                  {markers && <td className="px-3 py-1.5 text-right font-mono">{c.markers}</td>}
                  <td className="px-3 py-1.5 text-right font-mono font-semibold">{c.missing}</td>
                  <td className="px-3 py-1.5">
                    <span className="flex items-center gap-2">
                      <span className="bg-surface-2 h-2 w-24 overflow-hidden rounded" aria-hidden="true">
                        <span className={`block h-full ${c.missing ? "bg-[var(--color-danger)]" : ""}`} style={{ width: `${c.percent}%` }} />
                      </span>
                      <span className="font-mono text-xs">{pct(c.percent)}</span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </ScrollTable>
          {report.incompleteCount > 0 && (
            <p className="text-sm" data-testid="mv-rows">
              <span className="font-semibold">{ui.incompleteRows}</span> {report.incompleteRows.join(", ")}
              {report.incompleteCount > report.incompleteRows.length && " …"}
            </p>
          )}
          <p className="text-muted text-xs">{ui.markersNote}</p>
          <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => download("﻿" + reportCsv, `${source.fileName || "data"}-missing.csv`, "text/csv;charset=utf-8")} data-testid="data-download">
            <Download size={16} aria-hidden="true" /> {ui.downloadReport}
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------- T267 profiler ---------- */

function Stats({ p, ui }: { p: ColumnProfile; ui: Ui }) {
  const { locale } = useI18n();
  const n = (x: number) => formatNumber(Math.round(x * 1000) / 1000, locale);
  if (p.numeric) return <>{format(ui.numericStats!, { min: n(p.numeric.min), max: n(p.numeric.max), mean: n(p.numeric.mean), median: n(p.numeric.median) })}</>;
  if (p.dates) return <>{format(ui.dateStats!, { min: p.dates.min, max: p.dates.max })}</>;
  return <>{format(ui.lengthStats!, { min: p.minLength, max: p.maxLength })}</>;
}

export function CsvProfilerTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = uiOf(messages);
  const source = useSource(slug, CSV_EXAMPLE, input.maxChars);
  const csv = useCsv(source.text);
  const download = useDownload();
  const profiles = useMemo(() => profileTable(csv.head, csv.body), [csv.head, csv.body]);
  const { locale } = useI18n();

  return (
    <div className="space-y-4">
      <SourceCard label="CSV" accept={csvAccept} source={source}>
        <CsvControls csv={csv} />
      </SourceCard>
      {csv.body.length > 0 && (
        <div className="card space-y-4 p-3 sm:p-4" aria-live="polite">
          <p data-testid="prof-summary">
            {plural(locale, csv.body.length, ui.rows as never)} · {plural(locale, profiles.length, ui.columns as never)}
          </p>
          <ScrollTable label={ui.profile!} testId="prof-table">
            <thead>
              <tr>
                <Th>{ui.column}</Th>
                <Th>{ui.type}</Th>
                <Th right>{ui.filled}</Th>
                <Th right>{ui.distinct}</Th>
                <Th>{ui.stats}</Th>
                <Th>{ui.top}</Th>
              </tr>
            </thead>
            <tbody>
              {profiles.map((p, i) => (
                <tr key={i} className="border-border border-t align-top">
                  <td className="px-3 py-1.5 font-semibold">{p.name}</td>
                  <td className="px-3 py-1.5" data-testid={`prof-type-${i}`}>
                    {ui.types?.[p.type] ?? p.type}
                  </td>
                  <td className="px-3 py-1.5 text-right font-mono">
                    {p.filled}
                    {p.empty > 0 && <span className="text-muted text-xs"> (−{p.empty})</span>}
                  </td>
                  <td className="px-3 py-1.5 text-right font-mono">{p.distinct}</td>
                  <td className="px-3 py-1.5 font-mono text-xs" data-testid={`prof-stats-${i}`}>
                    {p.type !== "empty" && <Stats p={p} ui={ui} />}
                  </td>
                  <td className="max-w-64 px-3 py-1.5 text-xs [overflow-wrap:anywhere]">{p.top.map(([v, c]) => `${v} (${c})`).join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </ScrollTable>
          <p className="text-muted text-xs">{ui.note}</p>
          <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => download(JSON.stringify(profiles, null, 2) + "\n", `${source.fileName || "data"}-profile.json`, "application/json")} data-testid="data-download">
            <Download size={16} aria-hidden="true" /> {ui.downloadProfile}
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------- T269 CSV → HTML ---------- */

export function CsvToHtmlTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = uiOf(messages);
  const source = useSource(slug, CSV_EXAMPLE, input.maxChars);
  const csv = useCsv(source.text);
  const [caption, setCaption] = useState("");
  const [className, setClassName] = useState("");
  const [styled, setStyled] = useState(true);
  const [doc, setDoc] = useState(false);
  const download = useDownload();
  const ids = { caption: useId(), cls: useId() };
  const { common } = useI18n();
  const html = csv.rows.length ? csvToHtml(csv.rows, { header: csv.header, caption, className, styled, document: doc }) : "";

  return (
    <div className="space-y-4">
      <SourceCard label="CSV" accept={csvAccept} source={source}>
        <CsvControls csv={csv} />
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor={ids.caption} className="block text-sm font-semibold">
              {ui.caption}
            </label>
            <input id={ids.caption} className="input mt-1 w-full" value={caption} onChange={(e) => setCaption(e.target.value.slice(0, 200))} data-testid="html-caption" />
          </div>
          <div>
            <label htmlFor={ids.cls} className="block text-sm font-semibold">
              {ui.className}
            </label>
            <input id={ids.cls} className="input mt-1 w-full font-mono" value={className} onChange={(e) => setClassName(e.target.value.slice(0, 80))} spellCheck={false} data-testid="html-class" />
          </div>
        </div>
        <div className="flex flex-wrap gap-x-5">
          <Check label={ui.styled!} checked={styled} onChange={setStyled} testId="html-styled" />
          <Check label={ui.document!} checked={doc} onChange={setDoc} testId="html-document" />
        </div>
      </SourceCard>
      {html && (
        <OutputCard label={ui.outputLabel!} text={html} onDownload={() => download(html, `${source.fileName || "table"}.html`, "text/html;charset=utf-8")} downloadLabel={ui.download!}>
          <Preview rows={csv.rows} c={common.csv} header={csv.header} />
          <p className="text-muted text-xs">{ui.note}</p>
        </OutputCard>
      )}
    </div>
  );
}

/* ---------- T270 HTML → CSV ---------- */

const HTML_EXAMPLE = `<table>
  <caption>Opening hours</caption>
  <tr><th>Day</th><th>Opens</th><th>Closes</th></tr>
  <tr><td>Monday&ndash;Friday</td><td>09:00</td><td>18:00</td></tr>
  <tr><td>Saturday</td><td colspan="2">10:00 &amp; by appointment</td></tr>
  <tr><td>Sunday</td><td colspan="2"><em>Closed</em></td></tr>
</table>`;

export function HtmlTableToCsvTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = uiOf(messages);
  const { locale, common } = useI18n();
  const source = useSource(slug, HTML_EXAMPLE, input.maxChars);
  const deferred = useDeferredValue(source.text);
  const tables = useMemo(() => parseHtmlTables(deferred), [deferred]);
  const [pick, setPick] = useState(0);
  const [outDelim, setOutDelim] = useState<Delimiter | "auto">(",");
  const download = useDownload();
  const id = useId();
  const index = Math.min(pick, Math.max(0, tables.length - 1));
  const table = tables[index];
  const delimiter = outDelim === "auto" ? "," : outDelim;
  const out = table ? writeCsv(table.rows, { delimiter }) : "";
  const ext = delimiter === "\t" ? ".tsv" : ".csv";

  return (
    <div className="space-y-4">
      <SourceCard label="HTML" accept=".html,.htm,.xhtml,.txt,text/html,text/plain" source={source}>
        <div className="flex flex-wrap items-end gap-x-5 gap-y-2">
          {tables.length > 1 && (
            <div>
              <label htmlFor={id} className="block text-sm font-semibold">
                {ui.table}
              </label>
              <select id={id} className="input mt-1 max-w-72" value={index} onChange={(e) => setPick(Number(e.target.value))} data-testid="html-table-pick">
                {tables.map((t, i) => (
                  <option key={i} value={i}>
                    {format(ui.tableOption!, { n: i + 1, caption: t.caption || format(ui.size!, { rows: t.rows.length, columns: t.rows[0]?.length ?? 0 }) })}
                  </option>
                ))}
              </select>
            </div>
          )}
          <DelimiterSelect label={common.csv.outputDelimiter} value={outDelim} onChange={setOutDelim} testId="csv-out-delim" />
        </div>
        <p className="text-muted text-sm" role="status" data-testid="html-found">
          {tables.length ? plural(locale, tables.length, ui.found as never) : ui.none}
        </p>
      </SourceCard>
      {table && (
        <OutputCard label={ui.outputLabel!} text={out} onDownload={() => download("﻿" + out, `${source.fileName || "table"}${ext}`, "text/csv;charset=utf-8")} downloadLabel={format(common.csv.download, { ext })}>
          <Preview rows={table.rows} c={common.csv} header={false} />
          <p className="text-muted text-xs">{ui.note}</p>
        </OutputCard>
      )}
    </div>
  );
}

/* ---------- T271 JSON table viewer ---------- */

const JSON_EXAMPLE = `[
  { "id": 1, "name": "Ada", "address": { "city": "London" }, "score": 92 },
  { "id": 2, "name": "Alan", "address": { "city": "Manchester" }, "score": 88 },
  { "id": 3, "name": "Grace", "address": { "city": "New York" }, "score": 95, "tags": ["navy", "cobol"] }
]`;

export function JsonTableViewerTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = uiOf(messages);
  const { locale, common } = useI18n();
  const source = useSource(slug, JSON_EXAMPLE, input.maxChars);
  const deferred = useDeferredValue(source.text);
  const [flat, setFlat] = useState(true);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ col: number; desc: boolean } | null>(null);
  const download = useDownload();
  const qid = useId();
  const result = useMemo(() => jsonToRows(deferred, flat), [deferred, flat]);
  const rows = useMemo(() => (result.ok ? result.rows : []), [result]);
  const head = rows[0] ?? [];
  const view = useMemo(() => {
    const q = query.trim().toLocaleLowerCase(locale);
    let body = rows.slice(1);
    if (q) body = body.filter((r) => r.some((c) => c.toLocaleLowerCase(locale).includes(q)));
    if (sort) {
      const coll = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
      body = body.slice().sort((a, b) => {
        const x = a[sort.col] ?? "";
        const y = b[sort.col] ?? "";
        const nx = toNumber(x);
        const ny = toNumber(y);
        const d = nx !== null && ny !== null ? nx - ny : coll.compare(x, y);
        return sort.desc ? -d : d;
      });
    }
    return body;
  }, [rows, query, sort, locale]);
  const shown = view.slice(0, 1000);
  const errorText = !result.ok ? common.csv.jsonErrors[result.error] : "";

  return (
    <div className="space-y-4">
      <SourceCard label="JSON" accept=".json,.txt,application/json,text/plain" source={source}>
        <Check label={common.csv.flatten} checked={flat} onChange={setFlat} testId="jt-flatten" />
      </SourceCard>
      {errorText && deferred.trim() && (
        <p className="text-danger" role="alert" data-testid="jt-error">
          {errorText}
        </p>
      )}
      {result.ok && (
        <div className="card space-y-3 p-3 sm:p-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-0 flex-1 basis-56">
              <label htmlFor={qid} className="block text-sm font-semibold">
                {ui.search}
              </label>
              <input id={qid} type="search" className="input mt-1 w-full" value={query} onChange={(e) => setQuery(e.target.value)} data-testid="jt-search" />
            </div>
            <p className="text-muted text-sm" role="status" data-testid="jt-count">
              {format(ui.count!, { shown: view.length, total: rows.length - 1 })}
            </p>
          </div>
          <ScrollTable label={ui.table!} testId="jt-table">
            <thead>
              <tr>
                {head.map((h, i) => (
                  <th key={i} scope="col" aria-sort={sort?.col === i ? (sort.desc ? "descending" : "ascending") : undefined} className="bg-surface-2 sticky top-0 p-0 text-left font-semibold whitespace-nowrap">
                    <button type="button" className="flex min-h-9 w-full items-center gap-1 px-3 py-1.5 text-left" onClick={() => setSort((s) => (s?.col === i ? (s.desc ? null : { col: i, desc: true }) : { col: i, desc: false }))} data-testid={`jt-sort-${i}`}>
                      {h}
                      {sort?.col === i && (sort.desc ? <ArrowDown size={14} aria-hidden="true" /> : <ArrowUp size={14} aria-hidden="true" />)}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((r, ri) => (
                <tr key={ri} className="border-border border-t align-top">
                  {head.map((_, i) => (
                    <td key={i} className="max-w-64 px-3 py-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
                      {r[i] ?? ""}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </ScrollTable>
          {view.length > shown.length && <p className="text-muted text-xs">{format(ui.limited!, { n: shown.length })}</p>}
          <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => download("﻿" + writeCsv([head, ...view], { delimiter: "," }), `${source.fileName || "table"}.csv`, "text/csv;charset=utf-8")} data-testid="data-download">
            <Download size={16} aria-hidden="true" /> {ui.downloadCsv}
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------- T272 flatten JSON ---------- */

const NESTED_EXAMPLE = `{
  "user": { "name": "Ada", "address": { "city": "London", "zip": "N1" } },
  "roles": ["admin", "editor"],
  "active": true
}`;

export function FlattenJsonTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = uiOf(messages);
  const source = useSource(slug, NESTED_EXAMPLE, input.maxChars);
  const deferred = useDeferredValue(source.text);
  const [mode, setMode] = useState<"flatten" | "unflatten">("flatten");
  const [separator, setSeparator] = useState(".");
  const [arrays, setArrays] = useState<"dot" | "bracket">("dot");
  const download = useDownload();
  const ids = { mode: useId(), sep: useId(), arr: useId() };
  const result = useMemo((): { ok: true; text: string } | { ok: false; error: string } => {
    if (!deferred.trim()) return { ok: true, text: "" };
    let value: JsonValue;
    try {
      value = JSON.parse(deferred.replace(/^﻿/, "")) as JsonValue;
    } catch {
      return { ok: false, error: "not_json" };
    }
    const sep = separator || ".";
    if (mode === "flatten") return { ok: true, text: JSON.stringify(flattenJson(value, { separator: sep, arrays }), null, 2) + "\n" };
    if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, error: "not_object" };
    const back = unflattenJson(value as Record<string, JsonValue>, { separator: sep, arrays });
    return back.ok ? { ok: true, text: JSON.stringify(back.value, null, 2) + "\n" } : { ok: false, error: back.error };
  }, [deferred, mode, separator, arrays]);

  return (
    <div className="space-y-4">
      <SourceCard label="JSON" accept=".json,.txt,application/json,text/plain" source={source}>
        <div className="flex flex-wrap items-end gap-x-5 gap-y-2">
          <div>
            <label htmlFor={ids.mode} className="block text-sm font-semibold">
              {ui.mode}
            </label>
            <select id={ids.mode} className="input mt-1" value={mode} onChange={(e) => setMode(e.target.value as "flatten" | "unflatten")} data-testid="fj-mode">
              <option value="flatten">{ui.flatten}</option>
              <option value="unflatten">{ui.unflatten}</option>
            </select>
          </div>
          <div>
            <label htmlFor={ids.sep} className="block text-sm font-semibold">
              {ui.separator}
            </label>
            <input id={ids.sep} className="input mt-1 w-20 font-mono" value={separator} onChange={(e) => setSeparator(e.target.value.slice(0, 3))} spellCheck={false} data-testid="fj-sep" />
          </div>
          <div>
            <label htmlFor={ids.arr} className="block text-sm font-semibold">
              {ui.arrays}
            </label>
            <select id={ids.arr} className="input mt-1" value={arrays} onChange={(e) => setArrays(e.target.value as "dot" | "bracket")} data-testid="fj-arrays">
              <option value="dot">{format(ui.arraysDot!, { sep: separator || "." })}</option>
              <option value="bracket">{format(ui.arraysBracket!, { sep: separator || "." })}</option>
            </select>
          </div>
        </div>
      </SourceCard>
      {!result.ok && (
        <p className="text-danger" role="alert" data-testid="fj-error">
          {ui.errors?.[result.error]}
        </p>
      )}
      {result.ok && result.text && <OutputCard label={ui.outputLabel!} text={result.text} onDownload={() => download(result.text, `${source.fileName || "data"}-${mode === "flatten" ? "flat" : "nested"}.json`, "application/json")} downloadLabel={ui.download!} />}
    </div>
  );
}
