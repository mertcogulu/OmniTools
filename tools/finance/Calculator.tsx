"use client";

/**
 * A form calculator described by data: fields in, labelled results out,
 * optionally a table (with CSV download) or a list of shares.
 */
import { Download } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, plural } from "@/lib/i18n/format";
import type { ValuesInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { formatNumber, parseNumber } from "@/tools/units/units";
import { formatMoney, roundCents } from "./finance";

export type NumberKind = "money" | "percent" | "count" | "years" | "number";
type Raw = Record<string, string | boolean>;
/** `showIf` hides a field (and skips its validation) unless it returns true for the current inputs. */
type FieldBase = { id: string; showIf?: (raw: Raw) => boolean };
export type FieldSpec = FieldBase &
  (
    | { kind: NumberKind; default: string; min?: number; max?: number; integer?: boolean }
    | { kind: "choice"; options: string[]; default: string }
    | { kind: "toggle"; default: boolean }
  );
export type Values = Record<string, number | string | boolean>;
export interface OutputSpec {
  id: string;
  value: number;
  /** "duration" is in seconds; "months" is a whole number of months, shown as years and months. */
  kind: "money" | "percent" | "number" | "duration" | "months";
  main?: boolean;
}
export interface CalcResult {
  outputs: OutputSpec[];
  table?: { columns: string[]; rows: number[][]; fileName: string };
  shares?: number[];
  /** A sentence under the results, from `ui.notes[key]`; string vars are looked up in `ui.options`. */
  note?: { key: string; vars?: Record<string, string | number> };
}

type CalcUi = {
  fields: Record<string, string>;
  outputs: Record<string, string>;
  options?: Record<string, string>;
  columns?: Record<string, string>;
  hint?: string;
  notes?: Record<string, string>;
};

export function makeCalculator(fields: FieldSpec[], compute: (v: Values) => CalcResult) {
  return function Calculator({ slug, messages: toolMessages }: ToolUiProps<ValuesInputSpec>) {
    const ui = (toolMessages as { ui: CalcUi }).ui;
    const { locale, common } = useI18n();
    const c = common.calculator;
    const [raw, setRaw] = useState<Raw>(() => Object.fromEntries(fields.map((f) => [f.id, f.default])));
    const baseId = useId();
    const touched = useRef(false);

    useEffect(() => {
      if (!touched.current && fields.some((f) => raw[f.id] !== f.default)) {
        touched.current = true;
        recordRecent(slug);
      }
    }, [raw, slug]);

    // Parse and validate every field; any problem blocks the result.
    const { values, problems } = useMemo(() => {
      const values: Values = {};
      const problems: Record<string, string> = {};
      for (const f of fields) {
        const r = raw[f.id];
        if (f.showIf && !f.showIf(raw)) continue;
        if (f.kind === "choice" || f.kind === "toggle") {
          values[f.id] = r;
          continue;
        }
        const n = parseNumber(String(r), locale);
        if (Number.isNaN(n)) problems[f.id] = c.enterNumber;
        else if (f.integer && !Number.isInteger(n)) problems[f.id] = c.enterWhole;
        else if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) problems[f.id] = format(c.between, { min: formatNumber(f.min ?? -Infinity, locale), max: formatNumber(f.max ?? Infinity, locale) });
        values[f.id] = n;
      }
      return { values, problems };
    }, [raw, locale, c.enterNumber, c.enterWhole, c.between]);
    const ok = Object.keys(problems).length === 0;
    const result = useMemo(() => (ok ? compute(values) : null), [ok, values]);

    const duration = (seconds: number) => {
      if (seconds < 1) return c.underSecond;
      const total = Math.round(seconds);
      const parts: [keyof typeof c.units, number][] = [
        ["days", Math.floor(total / 86_400)],
        ["hours", Math.floor((total % 86_400) / 3600)],
        ["minutes", Math.floor((total % 3600) / 60)],
        ["seconds", total % 60],
      ];
      const first = parts.findIndex(([, v]) => v > 0);
      return parts
        .slice(first, first + 2)
        .filter(([, v]) => v > 0)
        .map(([u, v]) => plural(locale, v, c.units[u]))
        .join(" ");
    };
    const months = (m: number) => {
      const y = Math.floor(m / 12);
      const rest = m % 12;
      return [y && plural(locale, y, common.dates.units.years), (rest || !y) && plural(locale, rest, common.dates.units.months)].filter(Boolean).join(", ");
    };
    const show = (o: OutputSpec) =>
      !Number.isFinite(o.value)
        ? o.kind === "months" || o.kind === "duration"
          ? c.never
          : "—"
        : o.kind === "money"
          ? formatMoney(o.value, locale)
          : o.kind === "percent"
            ? formatNumber(Math.round(o.value * 100) / 100, locale) + "%"
            : o.kind === "duration"
              ? duration(o.value)
              : o.kind === "months"
                ? months(o.value)
                : formatNumber(o.value, locale);
    const plain = (o: OutputSpec) =>
      !Number.isFinite(o.value) ? "" : o.kind === "money" ? roundCents(o.value).toFixed(2) : o.kind === "duration" || o.kind === "months" ? show(o) : String(Math.round(o.value * 100) / 100);

    const csvUrl = useMemo(() => {
      if (!result?.table) return null;
      const lines = [result.table.columns.map((k) => ui.columns?.[k] ?? k).join(","), ...result.table.rows.map((r) => r.map((x, i) => (i === 0 ? String(x) : roundCents(x).toFixed(2))).join(","))];
      return URL.createObjectURL(new Blob([lines.join("\n") + "\n"], { type: "text/csv" }));
    }, [result, ui.columns]);
    useEffect(() => () => void (csvUrl && URL.revokeObjectURL(csvUrl)), [csvUrl]);

    const main = result?.outputs.filter((o) => o.main) ?? [];
    const rest = result?.outputs.filter((o) => !o.main) ?? [];

    return (
      <div className="space-y-4">
        <div className="card grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
          {fields.map((f) => {
            if (f.showIf && !f.showIf(raw)) return null;
            const id = `${baseId}-${f.id}`;
            if (f.kind === "toggle")
              return (
                <label key={f.id} className="flex items-center gap-2 self-end text-sm sm:col-span-2">
                  <input type="checkbox" checked={raw[f.id] as boolean} onChange={(e) => setRaw((s) => ({ ...s, [f.id]: e.target.checked }))} className="accent-[var(--color-accent)] size-4" data-testid={`calc-${f.id}`} />
                  {ui.fields[f.id]}
                </label>
              );
            if (f.kind === "choice")
              return (
                <div key={f.id}>
                  <label htmlFor={id} className="text-sm font-semibold">
                    {ui.fields[f.id]}
                  </label>
                  <select id={id} className="input mt-1 w-full" value={raw[f.id] as string} onChange={(e) => setRaw((s) => ({ ...s, [f.id]: e.target.value }))} data-testid={`calc-${f.id}`}>
                    {f.options.map((o) => (
                      <option key={o} value={o}>
                        {ui.options?.[o] ?? o}
                      </option>
                    ))}
                  </select>
                </div>
              );
            return (
              <div key={f.id}>
                <label htmlFor={id} className="text-sm font-semibold">
                  {ui.fields[f.id]}
                </label>
                <div className="relative mt-1">
                  <input
                    id={id}
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    spellCheck={false}
                    className={`input w-full font-mono ${f.kind === "percent" ? "pr-8" : ""}`}
                    value={raw[f.id] as string}
                    onChange={(e) => setRaw((s) => ({ ...s, [f.id]: e.target.value.slice(0, 32) }))}
                    aria-invalid={Boolean(problems[f.id])}
                    aria-describedby={problems[f.id] ? `${id}-error` : undefined}
                    data-testid={`calc-${f.id}`}
                  />
                  {f.kind === "percent" && <span className="text-muted pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm">%</span>}
                </div>
                {problems[f.id] && (
                  <p id={`${id}-error`} className="text-danger mt-1 text-sm">
                    {problems[f.id]}
                  </p>
                )}
              </div>
            );
          })}
          {ui.hint && <p className="text-muted text-xs sm:col-span-2">{ui.hint}</p>}
        </div>

        <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
          <div className="flex flex-wrap gap-x-8 gap-y-3">
            {(main.length ? main : [{ id: "_", value: NaN, kind: "number" as const }]).map((o) => (
              <div key={o.id}>
                <p className="text-muted text-sm">{ui.outputs[o.id] ?? ""}</p>
                <p className="flex items-center gap-1">
                  <output className="text-3xl font-bold tabular-nums [overflow-wrap:anywhere]" data-testid={`calc-out-${o.id}`}>
                    {show(o)}
                  </output>
                  <CopyButton text={plain(o)} />
                </p>
              </div>
            ))}
          </div>
          {result?.note && (
            <p className="text-sm" data-testid="calc-note">
              {format(
                ui.notes?.[result.note.key] ?? result.note.key,
                // Words are translated through ui.options; numbers are formatted for the locale.
                Object.fromEntries(Object.entries(result.note.vars ?? {}).map(([k, x]) => [k, typeof x === "number" ? formatNumber(x, locale) : (ui.options?.[x] ?? x)])),
              )}
            </p>
          )}
          {rest.length > 0 && (
            <dl className="divide-border divide-y border-t text-sm">
              {rest.map((o) => (
                <div key={o.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                  <dt className="text-muted">{ui.outputs[o.id]}</dt>
                  <dd className="font-mono font-semibold" data-testid={`calc-out-${o.id}`}>
                    {show(o)}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>

        {result?.shares && (
          <section className="card p-4 sm:p-5" aria-labelledby={`${baseId}-shares`}>
            <h2 id={`${baseId}-shares`} className="text-sm font-semibold">
              {ui.outputs.shares}
            </h2>
            <ol className="mt-2 grid gap-1 font-mono text-sm sm:grid-cols-2" data-testid="calc-shares">
              {result.shares.map((s, i) => (
                <li key={i} className="flex justify-between gap-4">
                  <span className="text-muted">{format(c.person, { n: i + 1 })}</span>
                  <span className="font-semibold">{formatMoney(s, locale)}</span>
                </li>
              ))}
            </ol>
          </section>
        )}

        {result?.table && (
          <section className="card overflow-hidden" aria-labelledby={`${baseId}-table`}>
            <div className="flex flex-wrap items-center gap-2 px-4 pt-4">
              <h2 id={`${baseId}-table`} className="text-sm font-semibold">
                {ui.outputs.table}
              </h2>
              {csvUrl && (
                <a href={csvUrl} download={`${result.table.fileName}.csv`} className="btn btn-secondary ml-auto min-h-9 px-3 text-sm" data-testid="download-link">
                  <Download size={16} aria-hidden="true" /> {c.downloadCsv}
                </a>
              )}
            </div>
            <div className="mt-2 max-h-96 overflow-auto" tabIndex={0} role="region" aria-labelledby={`${baseId}-table`}>
              <table className="w-full text-sm" data-testid="calc-table">
                <thead className="bg-surface-2 sticky top-0">
                  <tr>
                    {result.table.columns.map((k, i) => (
                      <th key={k} scope="col" className={`px-3 py-2 font-semibold ${i ? "text-right" : "text-left"}`}>
                        {ui.columns?.[k] ?? k}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.table.rows.map((row, r) => (
                    <tr key={r} className="border-border border-t">
                      {row.map((x, i) => (
                        <td key={i} className={`px-3 py-1.5 font-mono whitespace-nowrap ${i ? "text-right" : "text-left"}`}>
                          {i === 0 ? formatNumber(x, locale) : formatMoney(x, locale)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    );
  };
}
