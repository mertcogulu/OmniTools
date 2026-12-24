"use client";

/** CSV pivot table and chart from CSV, computed and drawn in the browser. */
import { Download, FileText, X } from "lucide-react";
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes } from "@/lib/i18n/format";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { sanitizeFileName } from "@/lib/validation/files";
import { CopyButton } from "@/tools/math/fields";
import { readTextFile, TEXT_FILE_LIMIT } from "@/tools/text/read-text-file";
import type { ToolUiProps } from "@/tools/types";
import { detectDelimiter, parseCsv, writeCsv } from "./csv";
import { columnNames, toNumber } from "./csv-ops";
import { AGGREGATES, chartSvg, pivot, pivotRows, type Aggregate, type ChartType } from "./pivot";

type Ui = Record<string, string> & { aggregates?: Record<string, string>; types?: Record<string, string> };
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;

const EXAMPLE = "region,quarter,product,revenue\nNorth,Q1,Widgets,1200\nNorth,Q2,Widgets,1500\nNorth,Q1,Gadgets,800\nSouth,Q1,Widgets,950\nSouth,Q2,Gadgets,1100\nSouth,Q2,Widgets,700\nEast,Q1,Gadgets,640\nEast,Q2,Widgets,1320\n";

function save(data: BlobPart, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Sel({ label, value, onChange, options, testId }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][]; testId: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <select id={id} className="input mt-1 max-w-56" value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </div>
  );
}

/** CSV text box with file opening; returns the parsed header and body. */
function useCsvSource(slug: string, input: TextInputSpec) {
  const { common, locale } = useI18n();
  const [text, setText] = useState(EXAMPLE);
  const [fileName, setFileName] = useState("");
  const [notice, setNotice] = useState("");
  const [header, setHeader] = useState(true);
  const deferred = useDeferredValue(text);
  useEffect(() => {
    if (text !== EXAMPLE) recordRecent(slug);
  }, [text, slug]);
  const parsed = useMemo(() => parseCsv(deferred, detectDelimiter(deferred)), [deferred]);
  const names = columnNames(parsed.rows, header, (n) => format(common.csvOps.column, { n }));
  const body = header ? parsed.rows.slice(1) : parsed.rows;
  function change(v: string) {
    setNotice(v.length > input.maxChars ? format(common.textTool.truncated, { chars: input.maxChars.toLocaleString(locale) }) : "");
    setText(v.slice(0, input.maxChars));
  }
  async function open(file: File | undefined) {
    if (!file) return;
    const r = await readTextFile(file);
    if (!r.ok) return setNotice(r.reason === "too_large" ? format(common.textTool.fileTooLarge, { size: formatBytes(TEXT_FILE_LIMIT, locale) }) : common.textTool.notText);
    setFileName(file.name.replace(/\.[^.]+$/, ""));
    change(r.text);
  }
  return { text, change, open, notice, header, setHeader, names, body, fileName };
}

function CsvBox({ src }: { src: ReturnType<typeof useCsvSource> }) {
  const { common } = useI18n();
  const fileRef = useRef<HTMLInputElement>(null);
  const id = useId();
  return (
    <div className="card space-y-3 p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={id} className="text-sm font-semibold">
          CSV
        </label>
        <div className="ml-auto flex gap-2">
          <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => fileRef.current?.click()}>
            <FileText size={16} aria-hidden="true" /> {common.textTool.openFile}
          </button>
          <button type="button" className="btn btn-ghost min-h-9 px-3 text-sm" onClick={() => src.change("")} disabled={!src.text}>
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
            void src.open(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>
      <textarea id={id} className="input min-h-36 w-full resize-y py-2 font-mono text-sm" value={src.text} onChange={(e) => src.change(e.target.value)} spellCheck={false} autoCapitalize="off" autoCorrect="off" data-testid="csv-input" />
      {src.notice && (
        <p role="status" className="text-muted text-sm">
          {src.notice}
        </p>
      )}
      <label className="flex min-h-10 items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={src.header} onChange={(e) => src.setHeader(e.target.checked)} data-testid="csv-header" />
        {common.csv.header}
      </label>
    </div>
  );
}

/* ---------- pivot ---------- */

export function PivotTableTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const src = useCsvSource(slug, input);
  const [row1, setRow1] = useState("0");
  const [row2, setRow2] = useState("");
  const [col, setCol] = useState("1");
  const [val, setVal] = useState("3");
  const [agg, setAgg] = useState<Aggregate>("sum");
  const n = src.names.length;
  const ok = (v: string) => v !== "" && Number(v) < n;
  const cols: [string, string][] = src.names.map((name, i) => [String(i), name]);
  const fmtN = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 4 }), [locale]);
  const fmt = (v: number | null) => (v === null ? "" : fmtN.format(v));
  const plain = (v: number | null) => (v === null ? "" : String(Number(v.toPrecision(12))));
  const rows = [row1, row2].filter(ok).map(Number);
  const p = rows.length && src.body.length ? pivot(src.body, { rows, column: ok(col) ? Number(col) : null, value: ok(val) ? Number(val) : null, aggregate: agg }) : null;
  const rowNames = rows.map((i) => src.names[i]!);
  const blank = ui.blank!;
  const csv = p ? writeCsv(pivotRows(p, rowNames, ui.total!, plain, (k) => k || blank), { delimiter: ",", protectFormulas: true }) : "";
  const single = p ? p.colKeys.length === 1 && p.colKeys[0] === "" : true;
  return (
    <div className="space-y-4">
      <CsvBox src={src} />
      <div className="card flex flex-wrap items-end gap-4 p-3 sm:p-4">
        <Sel label={ui.rows!} value={row1} onChange={setRow1} options={cols} testId="pv-row" />
        <Sel label={ui.rows2!} value={row2} onChange={setRow2} options={[["", ui.none!], ...cols]} testId="pv-row2" />
        <Sel label={ui.columns!} value={col} onChange={setCol} options={[["", ui.none!], ...cols]} testId="pv-col" />
        <Sel label={ui.aggregate!} value={agg} onChange={(v) => setAgg(v as Aggregate)} options={AGGREGATES.map((a) => [a, ui.aggregates![a]!])} testId="pv-agg" />
        {agg !== "count" && <Sel label={ui.values!} value={val} onChange={setVal} options={cols} testId="pv-val" />}
      </div>
      {p && (
        <div className="card space-y-3 p-3 sm:p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold" data-testid="pv-summary">
              {format(ui.summary!, { rows: fmtN.format(p.rowKeys.length), cols: fmtN.format(single ? 0 : p.colKeys.length) })}
            </h2>
            <span className="ml-auto flex gap-2">
              <CopyButton text={csv} />
              <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => save("﻿" + csv, sanitizeFileName(`${src.fileName || "data"}-pivot`, ".csv", "pivot"), "text/csv;charset=utf-8")} data-testid="download-link">
                <Download size={16} aria-hidden="true" /> CSV
              </button>
            </span>
          </div>
          <div className="max-h-[32rem] overflow-auto" tabIndex={0} role="region" aria-label={ui.tableLabel}>
            <table className="w-full text-sm" data-testid="pv-table">
              <thead className="bg-surface-2 sticky top-0">
                <tr>
                  {rowNames.map((r) => (
                    <th key={r} scope="col" className="px-2 py-1.5 text-left font-semibold">
                      {r}
                    </th>
                  ))}
                  {!single &&
                    p.colKeys.map((k) => (
                      <th key={k} scope="col" className="px-2 py-1.5 text-right font-semibold">
                        {k || blank}
                      </th>
                    ))}
                  <th scope="col" className="px-2 py-1.5 text-right font-semibold">
                    {ui.total}
                  </th>
                </tr>
              </thead>
              <tbody>
                {p.rowKeys.map((k, r) => (
                  <tr key={k.join("\u0000")} className="border-t border-[var(--color-border)]">
                    {k.map((v, i) => (
                      <th key={i} scope="row" className="px-2 py-1 text-left font-normal">
                        {v || blank}
                      </th>
                    ))}
                    {!single &&
                      p.cells[r]!.map((v, c) => (
                        <td key={c} className="px-2 py-1 text-right tabular-nums">
                          {fmt(v)}
                        </td>
                      ))}
                    <td className="px-2 py-1 text-right font-semibold tabular-nums">{fmt(p.rowTotals[r]!)}</td>
                  </tr>
                ))}
                <tr className="border-t-2 border-[var(--color-border)] font-semibold">
                  <th scope="row" colSpan={rowNames.length} className="px-2 py-1.5 text-left">
                    {ui.total}
                  </th>
                  {!single &&
                    p.colTotals.map((v, c) => (
                      <td key={c} className="px-2 py-1.5 text-right tabular-nums">
                        {fmt(v)}
                      </td>
                    ))}
                  <td className="px-2 py-1.5 text-right tabular-nums" data-testid="pv-grand">
                    {fmt(p.grand)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          {p.nonNumeric > 0 && <p className="text-muted text-xs">{format(ui.nonNumeric!, { n: p.nonNumeric })}</p>}
          {p.droppedColumns > 0 && <p className="text-muted text-xs">{format(ui.dropped!, { n: p.droppedColumns })}</p>}
        </div>
      )}
    </div>
  );
}

/* ---------- chart ---------- */

const TYPES: ChartType[] = ["bar", "line", "pie", "scatter"];

export function ChartFromCsvTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const src = useCsvSource(slug, input);
  const [type, setType] = useState<ChartType>("bar");
  const [labelCol, setLabelCol] = useState("0");
  const [valueCols, setValueCols] = useState<number[]>([3]);
  const [title, setTitle] = useState("");
  const [sumDup, setSumDup] = useState(true);
  const titleId = useId();
  const n = src.names.length;
  const lc = Math.min(Number(labelCol), Math.max(0, n - 1));
  const vcs = valueCols.filter((c) => c < n && c !== lc);
  const fmtN = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }), [locale]);
  const MAX_POINTS = 2000;

  // Rows → labels and series; repeated labels are summed (bar, line, pie) when asked.
  let labels: string[] = [];
  let series: { name: string; values: (number | null)[] }[] = [];
  let xs: (number | null)[] = [];
  const rows = src.body.slice(0, MAX_POINTS);
  const seriesCols = type === "pie" ? vcs.slice(0, 1) : vcs;
  if (type === "scatter" || !sumDup) {
    labels = rows.map((r) => r[lc] ?? "");
    xs = rows.map((r) => toNumber(r[lc] ?? ""));
    series = seriesCols.map((c) => ({ name: src.names[c]!, values: rows.map((r) => toNumber(r[c] ?? "")) }));
  } else {
    const idx = new Map<string, number>();
    for (const r of rows) {
      const k = (r[lc] ?? "").trim();
      if (!idx.has(k)) idx.set(k, idx.size);
    }
    labels = [...idx.keys()];
    series = seriesCols.map((c) => {
      const v: (number | null)[] = labels.map(() => null);
      for (const r of rows) {
        const x = toNumber(r[c] ?? "");
        if (x === null) continue;
        const i = idx.get((r[lc] ?? "").trim())!;
        v[i] = (v[i] ?? 0) + x;
      }
      return { name: src.names[c]!, values: v };
    });
  }
  const hasData = series.some((s) => s.values.some((v) => v !== null)) && (type !== "scatter" || xs.some((x) => x !== null));
  const svg = hasData ? chartSvg({ type, title, labels, series, x: xs, width: 800, height: 480, fmt: (v) => fmtN.format(v), xTitle: type === "pie" ? undefined : src.names[lc], yTitle: series.length === 1 && type !== "pie" ? series[0]!.name : undefined, background: "#ffffff", textColor: "#1f2937" }) : "";
  const base = sanitizeFileName(title || src.fileName || "chart", ".svg", "chart").slice(0, -4);

  async function png() {
    const img = new Image();
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    try {
      img.src = url;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = 1600;
      c.height = 960;
      c.getContext("2d")!.drawImage(img, 0, 0, 1600, 960);
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
      if (blob) save(blob, `${base}.png`, "image/png");
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  return (
    <div className="space-y-4">
      <CsvBox src={src} />
      <div className="card space-y-3 p-3 sm:p-4">
        <div className="flex flex-wrap items-end gap-4">
          <Sel label={ui.type!} value={type} onChange={(v) => setType(v as ChartType)} options={TYPES.map((t) => [t, ui.types![t]!])} testId="ch-type" />
          <Sel label={type === "scatter" ? ui.xColumn! : ui.labelColumn!} value={String(lc)} onChange={setLabelCol} options={src.names.map((name, i) => [String(i), name])} testId="ch-label" />
          <div className="min-w-48 flex-1">
            <label htmlFor={titleId} className="block text-sm font-semibold">
              {ui.title}
            </label>
            <input id={titleId} className="input mt-1 w-full" value={title} onChange={(e) => setTitle(e.target.value.slice(0, 120))} data-testid="ch-title" />
          </div>
        </div>
        <fieldset>
          <legend className="mb-1 text-sm font-semibold">{type === "pie" ? ui.valueColumn : ui.valueColumns}</legend>
          <div className="flex flex-wrap gap-x-4">
            {src.names.map((name, i) =>
              i === lc ? null : (
                <label key={i} className="flex min-h-10 items-center gap-2 text-sm">
                  <input type={type === "pie" ? "radio" : "checkbox"} name="ch-values" className="size-4 accent-[var(--color-accent)]" checked={type === "pie" ? vcs[0] === i : vcs.includes(i)} onChange={(e) => setValueCols((v) => (type === "pie" ? [i] : e.target.checked ? [...v, i].sort((a, b) => a - b) : v.filter((x) => x !== i)))} data-testid={`ch-val-${i}`} />
                  {name}
                </label>
              ),
            )}
          </div>
        </fieldset>
        {type !== "scatter" && (
          <label className="flex min-h-10 items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={sumDup} onChange={(e) => setSumDup(e.target.checked)} data-testid="ch-sum" />
            {ui.sumRepeated}
          </label>
        )}
      </div>
      <div className="card space-y-3 p-3 sm:p-4">
        {hasData ? (
          <>
            {/* The SVG is generated by chartSvg, which escapes every piece of text from the CSV. */}
            <div className="overflow-x-auto rounded-lg border border-[var(--color-border)]" data-testid="ch-preview" dangerouslySetInnerHTML={{ __html: svg.replace("<svg ", '<svg style="width:100%;height:auto;max-width:800px" ') }} />
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn btn-primary min-h-10 px-3 text-sm" onClick={() => void png()} data-testid="download-link">
                <Download size={16} aria-hidden="true" /> PNG
              </button>
              <button type="button" className="btn btn-secondary min-h-10 px-3 text-sm" onClick={() => save(svg, `${base}.svg`, "image/svg+xml")} data-testid="ch-svg">
                <Download size={16} aria-hidden="true" /> SVG
              </button>
            </div>
            {src.body.length > MAX_POINTS && <p className="text-muted text-xs">{format(ui.firstRows!, { n: fmtN.format(MAX_POINTS) })}</p>}
          </>
        ) : (
          <p className="text-muted text-sm" data-testid="ch-empty">
            {ui.noNumbers}
          </p>
        )}
      </div>
    </div>
  );
}
