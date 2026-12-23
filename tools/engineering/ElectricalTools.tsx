"use client";

/**
 * Electrical calculators. Inputs accept SI prefixes (4.7k, 20m, 4k7); results are
 * shown with the fitting prefix. Everything is computed in the page.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import type { ValuesInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { plainNumber } from "@/tools/units/units";
import { electricalPower, formatSI, ledResistor, ohmsLaw, parallelResistance, parseSI, seriesResistance, voltageDivider, type OhmPair } from "./electrical";

type Raw = Record<string, string>;
type Field =
  | { id: string; kind: "si"; unit: string; default: string; optional?: boolean; min?: number; max?: number; showIf?: (r: Raw) => boolean }
  | { id: string; kind: "count"; default: string; min: number; max: number }
  | { id: string; kind: "choice"; options: string[]; default: string }
  | { id: string; kind: "list"; unit: string; default: string };
type Values = Record<string, number | string | number[] | undefined>;
interface Out {
  id: string;
  value: number;
  unit: string;
  main?: boolean;
}
type Computed = { outputs: Out[]; note?: { key: string; vars?: Record<string, string | number> } } | { error: { key: string; vars?: Record<string, string | number> } } | null;
type Ui = { fields: Record<string, string>; outputs: Record<string, string>; options?: Record<string, string>; hint?: string; notes?: Record<string, string> };
type Common = { enterNumber: string; between: string; enterList: string };

export function makeElectrical(fields: Field[], compute: (v: Values) => Computed) {
  return function ElectricalCalculator({ slug, messages }: ToolUiProps<ValuesInputSpec>) {
    const ui = (messages as { ui: Ui }).ui;
    const { locale, common } = useI18n();
    const c: Common = common.electrical;
    const [raw, setRaw] = useState<Raw>(() => Object.fromEntries(fields.map((f) => [f.id, f.default])));
    const baseId = useId();
    const touched = useRef(false);
    useEffect(() => {
      if (!touched.current && fields.some((f) => raw[f.id] !== f.default)) {
        touched.current = true;
        recordRecent(slug);
      }
    }, [raw, slug]);

    const visible = (f: Field) => !("showIf" in f) || !f.showIf || f.showIf(raw);
    const { values, problems } = useMemo(() => {
      const values: Values = {};
      const problems: Record<string, string> = {};
      for (const f of fields) {
        if (!visible(f)) continue;
        const r = raw[f.id] ?? "";
        if (f.kind === "choice") values[f.id] = r;
        else if (f.kind === "list") {
          const parts = r.split(/[\n;]+/).map((s) => s.trim()).filter(Boolean);
          const nums = parts.map((p) => parseSI(p, locale));
          if (!nums.length || nums.some((n) => !(n >= 0))) problems[f.id] = c.enterList;
          values[f.id] = nums;
        } else if (f.kind === "si" && f.optional && r.trim() === "") values[f.id] = undefined;
        else {
          const n = f.kind === "si" ? parseSI(r, locale) : Number(r.trim());
          if (Number.isNaN(n) || (f.kind === "count" && !Number.isInteger(n))) problems[f.id] = c.enterNumber;
          else if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) problems[f.id] = format(c.between, { min: f.min ?? "", max: f.max ?? "" });
          values[f.id] = n;
        }
      }
      return { values, problems };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [raw, locale, c]);
    const ok = Object.keys(problems).length === 0;
    const result = ok ? compute(values) : null;
    const text = (k: { key: string; vars?: Record<string, string | number> }) => format(ui.notes?.[k.key] ?? k.key, k.vars ?? {});
    const outputs = result && "outputs" in result ? result.outputs : [];
    const main = outputs.filter((o) => o.main);
    const rest = outputs.filter((o) => !o.main);

    return (
      <div className="space-y-4">
        <div className="card grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
          {fields.filter(visible).map((f) => {
            const id = `${baseId}-${f.id}`;
            const label = (
              <label htmlFor={id} className="text-sm font-semibold">
                {ui.fields[f.id]}
              </label>
            );
            if (f.kind === "choice")
              return (
                <div key={f.id}>
                  {label}
                  <select id={id} className="input mt-1 w-full" value={raw[f.id]} onChange={(e) => setRaw((s) => ({ ...s, [f.id]: e.target.value }))} data-testid={`el-${f.id}`}>
                    {f.options.map((o) => (
                      <option key={o} value={o}>
                        {ui.options?.[o] ?? o}
                      </option>
                    ))}
                  </select>
                </div>
              );
            const error = problems[f.id];
            const attrs = {
              id,
              value: raw[f.id],
              "aria-invalid": Boolean(error),
              "aria-describedby": error ? `${id}-error` : undefined,
              "data-testid": `el-${f.id}`,
              spellCheck: false,
              autoComplete: "off",
            };
            return (
              <div key={f.id} className={f.kind === "list" ? "sm:col-span-2" : undefined}>
                {label}
                {f.kind === "list" ? (
                  <textarea {...attrs} className="input mt-1 min-h-28 w-full py-2 font-mono" onChange={(e) => setRaw((s) => ({ ...s, [f.id]: e.target.value.slice(0, 4000) }))} />
                ) : (
                  <div className="relative mt-1">
                    <input {...attrs} type="text" inputMode={f.kind === "count" ? "numeric" : "decimal"} className="input w-full pr-10 font-mono" onChange={(e) => setRaw((s) => ({ ...s, [f.id]: e.target.value.slice(0, 32) }))} />
                    {f.kind === "si" && <span className="text-muted pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm">{f.unit}</span>}
                  </div>
                )}
                {error && (
                  <p id={`${id}-error`} className="text-danger mt-1 text-sm">
                    {error}
                  </p>
                )}
              </div>
            );
          })}
          {ui.hint && <p className="text-muted text-xs sm:col-span-2">{ui.hint}</p>}
        </div>

        <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
          {result && "error" in result ? (
            <p className="text-danger font-semibold" data-testid="el-error">
              {text(result.error)}
            </p>
          ) : (
            <>
              <div className="flex flex-wrap gap-x-8 gap-y-3">
                {(main.length ? main : [{ id: "_", value: NaN, unit: "" }]).map((o) => (
                  <div key={o.id}>
                    <p className="text-muted text-sm">{ui.outputs[o.id] ?? ""}</p>
                    <p className="flex items-center gap-1">
                      <output className="text-3xl font-bold tabular-nums" data-testid={`el-out-${o.id}`}>
                        {formatSI(o.value, o.unit, locale)}
                      </output>
                      {Number.isFinite(o.value) && <CopyButton text={plainNumber(o.value)} />}
                    </p>
                  </div>
                ))}
              </div>
              {rest.length > 0 && (
                <dl className="divide-border divide-y border-t text-sm">
                  {rest.map((o) => (
                    <div key={o.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                      <dt className="text-muted">{ui.outputs[o.id]}</dt>
                      <dd className="font-mono font-semibold" data-testid={`el-out-${o.id}`}>
                        {formatSI(o.value, o.unit, locale)}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              {result && "note" in result && result.note && (
                <p className="text-muted text-sm" data-testid="el-note">
                  {text(result.note)}
                </p>
              )}
            </>
          )}
        </div>
      </div>
    );
  };
}

const num = (v: Values[string]) => v as number;
const PAIRS: OhmPair[] = ["VI", "VR", "IR", "PV", "PI", "PR"];
const has = (letter: string) => (r: Raw) => (r.pair ?? "VR").includes(letter);

export const OhmsLawTool = makeElectrical(
  [
    { id: "pair", kind: "choice", options: PAIRS, default: "VR" },
    { id: "V", kind: "si", unit: "V", default: "12", min: 0, showIf: has("V") },
    { id: "I", kind: "si", unit: "A", default: "500m", min: 0, showIf: has("I") },
    { id: "R", kind: "si", unit: "Ω", default: "24", min: 0, showIf: has("R") },
    { id: "P", kind: "si", unit: "W", default: "6", min: 0, showIf: has("P") },
  ],
  (v) => {
    const pair = v.pair as OhmPair;
    const r = ohmsLaw(pair, num(v[pair[0]!]), num(v[pair[1]!]));
    if (!r) return { error: { key: "invalid" } };
    const all: Out[] = [
      { id: "V", value: r.V, unit: "V" },
      { id: "I", value: r.I, unit: "A" },
      { id: "R", value: r.R, unit: "Ω" },
      { id: "P", value: r.P, unit: "W" },
    ];
    return { outputs: all.map((o) => ({ ...o, main: !pair.includes(o.id) })).sort((a, b) => Number(b.main) - Number(a.main)) };
  },
);

export const ElectricalPowerTool = makeElectrical(
  [
    { id: "phase", kind: "choice", options: ["single", "three"], default: "single" },
    { id: "V", kind: "si", unit: "V", default: "230", min: 0 },
    { id: "I", kind: "si", unit: "A", default: "10", min: 0 },
    { id: "pf", kind: "si", unit: "", default: "1", min: 0, max: 1 },
  ],
  (v) => {
    const r = electricalPower(num(v.V), num(v.I), num(v.pf), v.phase as "single" | "three");
    if (!r) return { error: { key: "invalid" } };
    return {
      outputs: [
        { id: "real", value: r.real, unit: "W", main: true },
        { id: "apparent", value: r.apparent, unit: "VA" },
        { id: "reactive", value: r.reactive, unit: "var" },
      ],
    };
  },
);

export const SeriesResistorTool = makeElectrical([{ id: "values", kind: "list", unit: "Ω", default: "100\n220\n4.7k" }], (v) => {
  const list = v.values as number[];
  const r = seriesResistance(list);
  return r === null ? null : { outputs: [{ id: "total", value: r, unit: "Ω", main: true }], note: { key: "count", vars: { count: list.length } } };
});

export const ParallelResistorTool = makeElectrical([{ id: "values", kind: "list", unit: "Ω", default: "1k\n2.2k\n4.7k" }], (v) => {
  const list = v.values as number[];
  const r = parallelResistance(list);
  return r === null ? null : { outputs: [{ id: "total", value: r, unit: "Ω", main: true }], note: { key: list.includes(0) ? "short" : "count", vars: { count: list.length } } };
});

export const VoltageDividerTool = makeElectrical(
  [
    { id: "vin", kind: "si", unit: "V", default: "12", min: 0 },
    { id: "r1", kind: "si", unit: "Ω", default: "10k", min: 0 },
    { id: "r2", kind: "si", unit: "Ω", default: "4.7k", min: 0 },
    { id: "load", kind: "si", unit: "Ω", default: "", optional: true, min: 0 },
  ],
  (v) => {
    const r = voltageDivider(num(v.vin), num(v.r1), num(v.r2), v.load === undefined ? undefined : num(v.load));
    if (!r) return { error: { key: "invalid" } };
    return {
      outputs: [
        { id: "vout", value: r.vout, unit: "V", main: true },
        { id: "current", value: r.current, unit: "A" },
        { id: "pR1", value: r.pR1, unit: "W" },
        { id: "pR2", value: r.pR2, unit: "W" },
      ],
      note: { key: "ratio", vars: { ratio: Number(r.ratio.toPrecision(4)) } },
    };
  },
);

export const LedResistorTool = makeElectrical(
  [
    { id: "supply", kind: "si", unit: "V", default: "5", min: 0 },
    { id: "forward", kind: "si", unit: "V", default: "2", min: 0 },
    { id: "current", kind: "si", unit: "A", default: "20m", min: 0 },
    { id: "count", kind: "count", default: "1", min: 1, max: 100 },
    { id: "series", kind: "choice", options: ["E12", "E24"], default: "E12" },
  ],
  (v) => {
    const r = ledResistor(num(v.supply), num(v.forward), num(v.current), num(v.count), v.series as "E12" | "E24");
    if (!r) return { error: { key: "invalid" } };
    if ("error" in r) return { error: { key: "supplyTooLow", vars: { needed: Number(r.needed.toPrecision(4)) } } };
    return {
      outputs: [
        { id: "standard", value: r.standard, unit: "Ω", main: true },
        { id: "exact", value: r.exact, unit: "Ω" },
        { id: "actual", value: r.actual, unit: "A" },
        { id: "power", value: r.power, unit: "W" },
        { id: "rating", value: r.rating, unit: "W" },
      ],
    };
  },
);
