"use client";

/** Sample CSV and sample JSON generators: seeded fake rows for testing, built in the browser. */
import { Dices, Download, Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { writeCsv, type Delimiter } from "./csv";
import { COLUMN_TYPES, generateRows, toCells, toJson, validateColumns, type Column, type ColumnType } from "./sample";

type Ui = Record<string, string> & { types?: Record<string, string>; errors?: Record<string, string> };
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;
const MAX_ROWS = 100_000;
const MAX_COLS = 30;
const PREVIEW = 10;

const col = (name: string, type: ColumnType, extra: Partial<Column> = {}): Column => ({ name, type, min: "", max: "", digits: 2, choices: "", blanks: 0, ...extra });
const DEFAULTS: Column[] = [
  col("id", "id"),
  col("name", "fullName"),
  col("email", "email"),
  col("age", "integer", { min: "18", max: "80" }),
  col("signup_date", "date", { min: "2024-01-01", max: "2026-12-31" }),
  col("plan", "choice", { choices: "free, pro, team" }),
  col("country", "country"),
];
const PRESET: Partial<Record<ColumnType, Partial<Column>>> = {
  integer: { min: "1", max: "100" },
  decimal: { min: "0", max: "1000", digits: 2 },
  date: { min: "2025-01-01", max: "2025-12-31" },
  choice: { choices: "red, green, blue" },
  words: { digits: 5 },
};
const newSeed = () => (crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000) + 1;

function SampleTool({ kind, slug, messages }: { kind: "csv" | "json" } & ToolUiProps) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const [cols, setCols] = useState<(Column & { key: number })[]>(() => DEFAULTS.map((c, i) => ({ ...c, key: i })));
  const nextKey = useRef(DEFAULTS.length);
  const [count, setCount] = useState("100");
  const [seed, setSeed] = useState("12345");
  const [delimiter, setDelimiter] = useState<Delimiter>(",");
  const [style, setStyle] = useState<"pretty" | "compact" | "ndjson">("pretty");
  const url = useRef<string | null>(null);
  const ids = { count: useId(), seed: useId(), opt: useId() };
  useEffect(
    () => () => {
      if (url.current) URL.revokeObjectURL(url.current);
    },
    [],
  );
  const touch = () => recordRecent(slug);
  const update = (k: number, patch: Partial<Column>) => (touch(), setCols((cs) => cs.map((c) => (c.key === k ? { ...c, ...patch } : c))));
  const n = parseInt(count, 10);
  const s = parseInt(seed, 10);
  const err = validateColumns(cols);
  const badCount = !(n >= 1 && n <= MAX_ROWS);
  const badSeed = !(Number.isInteger(s) && s >= 0);
  const ok = !err && !badCount && !badSeed && cols.length > 0;
  const preview = ok ? generateRows(cols, Math.min(n, PREVIEW), s, locale) : [];
  const render = (rows: ReturnType<typeof generateRows>) => (kind === "csv" ? writeCsv([cols.map((c) => c.name.trim()), ...toCells(rows)], { delimiter, protectFormulas: true }) : toJson(cols, rows, style));

  function download() {
    if (!ok) return;
    touch();
    const text = render(generateRows(cols, n, s, locale));
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = URL.createObjectURL(new Blob([kind === "csv" ? "﻿" + text : text], { type: kind === "csv" ? "text/csv;charset=utf-8" : style === "ndjson" ? "application/x-ndjson" : "application/json" }));
    const a = document.createElement("a");
    a.href = url.current;
    a.download = kind === "csv" ? "sample-data.csv" : style === "ndjson" ? "sample-data.ndjson" : "sample-data.json";
    a.click();
  }

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <h2 className="text-sm font-semibold">{ui.columns}</h2>
        {cols.map((c, i) => (
          <div key={c.key} className="flex flex-wrap items-center gap-2 border-b border-[var(--color-border)] pb-2">
            <input className="input w-36 font-mono text-sm" value={c.name} aria-label={format(ui.nameOf!, { n: i + 1 })} aria-invalid={err?.column === i && (err.error === "bad_name" || err.error === "duplicate_name")} onChange={(e) => update(c.key, { name: e.target.value.slice(0, 60) })} data-testid={`sd-name-${i}`} />
            <select className="input text-sm" value={c.type} aria-label={format(ui.typeOf!, { n: i + 1 })} onChange={(e) => update(c.key, { type: e.target.value as ColumnType, ...PRESET[e.target.value as ColumnType] })} data-testid={`sd-type-${i}`}>
              {COLUMN_TYPES.map((t) => (
                <option key={t} value={t}>
                  {ui.types![t]}
                </option>
              ))}
            </select>
            {(c.type === "integer" || c.type === "decimal" || c.type === "date") && (
              <>
                <input className="input w-32 font-mono text-sm" type={c.type === "date" ? "date" : "text"} inputMode="decimal" value={c.min} aria-label={format(ui.minOf!, { n: i + 1 })} aria-invalid={err?.column === i && err.error === "bad_range"} onChange={(e) => update(c.key, { min: e.target.value.slice(0, 20) })} data-testid={`sd-min-${i}`} />
                <span className="text-muted">–</span>
                <input className="input w-32 font-mono text-sm" type={c.type === "date" ? "date" : "text"} inputMode="decimal" value={c.max} aria-label={format(ui.maxOf!, { n: i + 1 })} aria-invalid={err?.column === i && err.error === "bad_range"} onChange={(e) => update(c.key, { max: e.target.value.slice(0, 20) })} data-testid={`sd-max-${i}`} />
              </>
            )}
            {(c.type === "decimal" || c.type === "words") && (
              <input className="input w-16 font-mono text-sm" inputMode="numeric" value={String(c.digits)} aria-label={format(c.type === "decimal" ? ui.digitsOf! : ui.wordsOf!, { n: i + 1 })} onChange={(e) => update(c.key, { digits: Math.min(50, Math.max(0, parseInt(e.target.value, 10) || 0)) })} data-testid={`sd-digits-${i}`} />
            )}
            {c.type === "choice" && (
              <input className="input min-w-40 flex-1 text-sm" value={c.choices} placeholder={ui.choicesHint} aria-label={format(ui.choicesOf!, { n: i + 1 })} aria-invalid={err?.column === i && err.error === "no_choices"} onChange={(e) => update(c.key, { choices: e.target.value.slice(0, 2000) })} data-testid={`sd-choices-${i}`} />
            )}
            {c.type !== "id" && (
              <label className="text-muted flex items-center gap-1 text-xs">
                {ui.blanks}
                <input className="input min-h-9 w-14 font-mono text-xs" inputMode="numeric" value={String(c.blanks)} onChange={(e) => update(c.key, { blanks: Math.min(100, Math.max(0, parseInt(e.target.value, 10) || 0)) })} data-testid={`sd-blanks-${i}`} />%
              </label>
            )}
            <button type="button" className="btn btn-ghost ml-auto min-h-10 px-2" disabled={cols.length <= 1} onClick={() => (touch(), setCols((cs) => cs.filter((x) => x.key !== c.key)))} aria-label={format(ui.remove!, { name: c.name })}>
              <Trash2 size={16} aria-hidden="true" />
            </button>
          </div>
        ))}
        <button type="button" className="btn btn-secondary min-h-10 px-3 text-sm" disabled={cols.length >= MAX_COLS} onClick={() => (touch(), setCols((cs) => [...cs, { ...col(`column_${cs.length + 1}`, "words", { digits: 3 }), key: nextKey.current++ }]))} data-testid="sd-add">
          <Plus size={16} aria-hidden="true" /> {ui.add}
        </button>
        {err && <p className="text-danger text-sm">{format(ui.errors![err.error]!, { n: err.column + 1 })}</p>}
      </div>
      <div className="card flex flex-wrap items-end gap-4 p-4 sm:p-5">
        <div>
          <label htmlFor={ids.count} className="block text-sm font-semibold">
            {ui.rows}
          </label>
          <input id={ids.count} className="input mt-1 w-28 font-mono" inputMode="numeric" value={count} aria-invalid={badCount} onChange={(e) => setCount(e.target.value.slice(0, 6))} data-testid="sd-count" />
        </div>
        <div>
          <label htmlFor={ids.seed} className="block text-sm font-semibold">
            {ui.seed}
          </label>
          <div className="mt-1 flex gap-1">
            <input id={ids.seed} className="input w-28 font-mono" inputMode="numeric" value={seed} aria-invalid={badSeed} onChange={(e) => setSeed(e.target.value.slice(0, 10))} data-testid="sd-seed" />
            <button type="button" className="btn btn-secondary min-h-11 px-3" onClick={() => setSeed(String(newSeed()))} aria-label={ui.newSeed} data-testid="sd-new-seed">
              <Dices size={18} aria-hidden="true" />
            </button>
          </div>
        </div>
        <div>
          <label htmlFor={ids.opt} className="block text-sm font-semibold">
            {kind === "csv" ? ui.delimiter : ui.style}
          </label>
          {kind === "csv" ? (
            <select id={ids.opt} className="input mt-1" value={delimiter} onChange={(e) => setDelimiter(e.target.value as Delimiter)} data-testid="sd-delimiter">
              <option value=",">{ui.comma}</option>
              <option value=";">{ui.semicolon}</option>
              <option value={"\t"}>{ui.tab}</option>
            </select>
          ) : (
            <select id={ids.opt} className="input mt-1" value={style} onChange={(e) => setStyle(e.target.value as typeof style)} data-testid="sd-style">
              <option value="pretty">{ui.pretty}</option>
              <option value="compact">{ui.compact}</option>
              <option value="ndjson">NDJSON</option>
            </select>
          )}
        </div>
        <button type="button" className="btn btn-primary" disabled={!ok} onClick={download} data-testid="download-link">
          <Download size={18} aria-hidden="true" /> {format(ui.download!, { n: ok ? new Intl.NumberFormat(locale).format(n) : "—" })}
        </button>
        {(badCount || badSeed) && <p className="text-danger w-full text-sm">{format(ui.badRows!, { max: new Intl.NumberFormat(locale).format(MAX_ROWS) })}</p>}
      </div>
      {ok && (
        <div className="card space-y-2 p-4 sm:p-5">
          <h2 className="text-sm font-semibold">{format(ui.previewTitle!, { n: preview.length })}</h2>
          <pre className="bg-surface-2 max-h-80 overflow-auto rounded-lg p-3 font-mono text-xs" tabIndex={0} role="region" aria-label={ui.previewTitle} data-testid="sd-preview">
            {render(preview)}
          </pre>
          <p className="text-muted text-xs">{ui.note}</p>
        </div>
      )}
    </div>
  );
}

export const SampleCsvTool = (p: ToolUiProps) => <SampleTool kind="csv" {...p} />;
export const SampleJsonTool = (p: ToolUiProps) => <SampleTool kind="json" {...p} />;
