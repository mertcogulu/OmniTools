"use client";

/** Sales tax, inflation, kitchen units (form calculators) and the trip splitter, unit price and recipe scaler (row editors). */
import { Plus, Trash2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import type { ValuesInputSpec } from "@/lib/registry/types";
import { useTouch } from "@/tools/css/CssTools";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { formatNumber, parseNumber } from "@/tools/units/units";
import { makeCalculator, type CalcResult } from "./Calculator";
import { convertKitchen, DENSITIES, groupOf, inflation, KITCHEN_MASS, KITCHEN_VOLUME, salesTax, scaleRecipe, settle, UNIT_GROUPS, unitPrice, type UnitGroup } from "./daily";
import { formatMoney } from "./finance";

const n = (v: number | string | boolean) => v as number;
type Ui = Record<string, string> & { units?: Record<string, string> };
const uiOf = (messages: unknown) => (messages as { ui: Ui }).ui;

/* ---------- T313 sales tax ---------- */

export const SalesTaxTool = makeCalculator(
  [
    { id: "amount", kind: "money", default: "49.99", min: 0 },
    { id: "quantity", kind: "count", default: "1", min: 1, max: 100_000, integer: true },
    { id: "stateRate", kind: "percent", default: "6.25", min: 0, max: 100 },
    { id: "localRate", kind: "percent", default: "2", min: 0, max: 100 },
    { id: "mode", kind: "choice", options: ["add", "remove"], default: "add" },
  ],
  (v) => {
    const r = salesTax(n(v.amount), [n(v.stateRate), n(v.localRate)], v.mode === "add" ? n(v.quantity) : 1, v.mode as "add" | "remove");
    return {
      outputs: [
        { id: v.mode === "add" ? "gross" : "net", value: v.mode === "add" ? r.gross : r.net, kind: "money", main: true },
        { id: "tax", value: r.tax, kind: "money", main: true },
        { id: v.mode === "add" ? "net" : "gross", value: v.mode === "add" ? r.net : r.gross, kind: "money" },
        { id: "rate", value: r.rate, kind: "percent" },
      ],
    };
  },
);

/* ---------- T317 inflation ---------- */

export const InflationTool = makeCalculator(
  [
    { id: "amount", kind: "money", default: "1000", min: 0 },
    { id: "rate", kind: "percent", default: "3", min: -50, max: 1000 },
    { id: "years", kind: "years", default: "10", min: 1, max: 100, integer: true },
  ],
  (v) => {
    const rows = inflation(n(v.amount), n(v.rate), n(v.years));
    const last = rows[rows.length - 1]!;
    return {
      outputs: [
        { id: "price", value: last.price, kind: "money", main: true },
        { id: "power", value: last.power, kind: "money", main: true },
        { id: "change", value: (last.price / n(v.amount) - 1) * 100, kind: "percent" },
      ],
      table: { columns: ["year", "price", "power"], rows: rows.map((r) => [r.year, r.price, r.power]), fileName: "inflation" },
    };
  },
);

/* ---------- T324 recipe unit converter ---------- */

const KITCHEN_UNITS = [...Object.keys(KITCHEN_VOLUME), ...Object.keys(KITCHEN_MASS)];

export const RecipeUnitTool = makeCalculator(
  [
    { id: "amount", kind: "number", default: "1", min: 0 },
    { id: "from", kind: "choice", options: KITCHEN_UNITS, default: "cup" },
    { id: "to", kind: "choice", options: KITCHEN_UNITS, default: "g" },
    { id: "ingredient", kind: "choice", options: Object.keys(DENSITIES), default: "flour" },
  ],
  (v): CalcResult => {
    const from = v.from as string;
    const to = v.to as string;
    const r = convertKitchen(n(v.amount), from, to, v.ingredient as string);
    if (r === null) return { outputs: [], note: { key: "impossible" } };
    const crosses = (from in KITCHEN_MASS) !== (to in KITCHEN_MASS);
    return {
      outputs: [{ id: "result", value: Number(r.toPrecision(6)), kind: "number", main: true }],
      note: crosses ? { key: "density", vars: { ingredient: v.ingredient as string, density: DENSITIES[v.ingredient as string]! } } : { key: "exact" },
    };
  },
);

/* ---------- shared row editor ---------- */

function useRows<T>(initial: T[], max: number) {
  const key = useRef(initial.length);
  const [rows, setRows] = useState(() => initial.map((r, i) => ({ ...r, key: i })));
  return {
    rows,
    update: (k: number, patch: Partial<T>) => setRows((rs) => rs.map((r) => (r.key === k ? { ...r, ...patch } : r))),
    add: (row: T) => setRows((rs) => (rs.length >= max ? rs : [...rs, { ...row, key: key.current++ }])),
    remove: (k: number) => setRows((rs) => rs.filter((r) => r.key !== k)),
  };
}

function RowButtons({ onRemove, canRemove, label }: { onRemove: () => void; canRemove: boolean; label: string }) {
  return (
    <button type="button" className="btn btn-secondary min-h-11 px-3" onClick={onRemove} disabled={!canRemove} aria-label={label}>
      <Trash2 size={16} aria-hidden="true" />
    </button>
  );
}

/* ---------- T320 trip cost splitter ---------- */

const MAX_PEOPLE = 30;

export function TripSplitTool({ slug, messages }: ToolUiProps<ValuesInputSpec>) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const touch = useTouch(slug);
  const people = useRows(
    [
      { name: ui.sampleA!, paid: "120", weight: "1" },
      { name: ui.sampleB!, paid: "45.50", weight: "1" },
      { name: ui.sampleC!, paid: "0", weight: "1" },
    ],
    MAX_PEOPLE,
  );
  const baseId = useId();
  const parsed = people.rows.map((r) => ({ paid: parseNumber(r.paid, locale), weight: parseNumber(r.weight, locale) }));
  const bad = parsed.map((p) => !(p.paid >= 0) || !(p.weight >= 0));
  const ok = !bad.some(Boolean) && parsed.some((p) => p.weight > 0);
  const result = ok ? settle(parsed.map((p) => p.paid), parsed.map((p) => p.weight)) : null;
  const name = (i: number) => people.rows[i]?.name.trim() || format(ui.person!, { n: i + 1 });
  const summary = result ? result.payments.map((p) => `${name(p.from)} → ${name(p.to)}: ${formatMoney(p.amount, locale)}`).join("\n") : "";

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <div className="text-muted hidden grid-cols-[1fr_9rem_6rem_auto] gap-3 text-sm font-semibold sm:grid" aria-hidden="true">
          <span>{ui.name}</span>
          <span>{ui.paid}</span>
          <span>{ui.weight}</span>
          <span className="w-11" />
        </div>
        {people.rows.map((r, i) => (
          <div key={r.key} className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_9rem_6rem_auto]">
            <input className="input col-span-2 sm:col-span-1" value={r.name} aria-label={format(ui.nameOf!, { n: i + 1 })} onChange={(e) => (touch(), people.update(r.key, { name: e.target.value.slice(0, 40) }))} data-testid={`trip-name-${i}`} />
            <input className="input font-mono" inputMode="decimal" value={r.paid} aria-label={format(ui.paidOf!, { n: i + 1 })} aria-invalid={bad[i]} aria-describedby={bad[i] ? `${baseId}-err` : undefined} onChange={(e) => (touch(), people.update(r.key, { paid: e.target.value.slice(0, 20) }))} data-testid={`trip-paid-${i}`} />
            <div className="flex gap-2">
              <input className="input min-w-0 flex-1 font-mono" inputMode="decimal" value={r.weight} aria-label={format(ui.weightOf!, { n: i + 1 })} aria-invalid={bad[i]} onChange={(e) => (touch(), people.update(r.key, { weight: e.target.value.slice(0, 8) }))} data-testid={`trip-weight-${i}`} />
              <RowButtons onRemove={() => (touch(), people.remove(r.key))} canRemove={people.rows.length > 2} label={format(ui.removePerson!, { n: i + 1 })} />
            </div>
          </div>
        ))}
        {bad.some(Boolean) && (
          <p id={`${baseId}-err`} className="text-danger text-sm">
            {ui.invalid}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn btn-secondary min-h-10 px-3 text-sm" disabled={people.rows.length >= MAX_PEOPLE} onClick={() => (touch(), people.add({ name: "", paid: "0", weight: "1" }))} data-testid="trip-add">
            <Plus size={16} aria-hidden="true" /> {ui.addPerson}
          </button>
          <p className="text-muted text-xs">{ui.weightHint}</p>
        </div>
      </div>
      {result && (
        <div className="card space-y-4 p-4 sm:p-5" aria-live="polite">
          <div className="flex flex-wrap gap-x-8 gap-y-2">
            <p>
              <span className="text-muted block text-sm">{ui.total}</span>
              <output className="text-2xl font-bold tabular-nums" data-testid="trip-total">
                {formatMoney(result.total, locale)}
              </output>
            </p>
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-muted border-b text-left">
                <th className="py-2 font-semibold">{ui.name}</th>
                <th className="py-2 text-right font-semibold">{ui.paid}</th>
                <th className="py-2 text-right font-semibold">{ui.share}</th>
                <th className="py-2 text-right font-semibold">{ui.balance}</th>
              </tr>
            </thead>
            <tbody className="divide-border divide-y" data-testid="trip-table">
              {result.share.map((s, i) => (
                <tr key={i}>
                  <td className="py-2">{name(i)}</td>
                  <td className="py-2 text-right font-mono">{formatMoney(parsed[i]!.paid, locale)}</td>
                  <td className="py-2 text-right font-mono">{formatMoney(s, locale)}</td>
                  <td className={`py-2 text-right font-mono ${result.balance[i]! < 0 ? "text-danger" : ""}`}>{formatMoney(result.balance[i]!, locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div>
            <h2 className="mb-2 flex items-center gap-2 text-base font-semibold">
              {ui.payments}
              {summary && <CopyButton text={summary} />}
            </h2>
            {result.payments.length ? (
              <ul className="space-y-1" data-testid="trip-payments">
                {result.payments.map((p, i) => (
                  <li key={i} className="font-mono">
                    {`${name(p.from)} → ${name(p.to)}: ${formatMoney(p.amount, locale)}`}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted" data-testid="trip-payments">
                {ui.even}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- T321 unit price comparison ---------- */

const PER: Record<UnitGroup, { unit: string; factor: number }> = { mass: { unit: "kg", factor: 1000 }, volume: { unit: "l", factor: 1000 }, count: { unit: "piece", factor: 1 }, length: { unit: "m", factor: 1 } };
const ALL_UNITS = Object.values(UNIT_GROUPS).flatMap((g) => Object.keys(g));
const MAX_ITEMS = 20;

export function UnitPriceTool({ slug, messages }: ToolUiProps<ValuesInputSpec>) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const touch = useTouch(slug);
  const items = useRows(
    [
      { label: "A", price: "3.49", quantity: "500", unit: "g", packs: "1" },
      { label: "B", price: "5.99", quantity: "1", unit: "kg", packs: "1" },
      { label: "C", price: "1.99", quantity: "250", unit: "g", packs: "1" },
    ],
    MAX_ITEMS,
  );
  const unitName = (u: string) => ui.units?.[u] ?? u;
  const rows = items.rows.map((r) => {
    const per = unitPrice(parseNumber(r.price, locale), parseNumber(r.quantity, locale), r.unit, parseNumber(r.packs, locale));
    return { ...r, per, group: groupOf(r.unit) };
  });
  const groups = new Set(rows.filter((r) => r.per !== null).map((r) => r.group));
  const mixed = groups.size > 1;
  const valid = rows.filter((r) => r.per !== null);
  const best = !mixed && valid.length ? Math.min(...valid.map((r) => r.per!)) : null;
  const group = [...groups][0] as UnitGroup | undefined;

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        {items.rows.map((r, i) => (
          <fieldset key={r.key} className="border-border grid grid-cols-2 gap-3 rounded-lg border p-3 sm:grid-cols-[6rem_1fr_1fr_8rem_5rem_auto]">
            <legend className="sr-only">{format(ui.item!, { n: i + 1 })}</legend>
            <label className="text-sm">
              <span className="font-semibold">{ui.label}</span>
              <input className="input mt-1 w-full" value={r.label} onChange={(e) => (touch(), items.update(r.key, { label: e.target.value.slice(0, 30) }))} data-testid={`up-label-${i}`} />
            </label>
            <label className="text-sm">
              <span className="font-semibold">{ui.price}</span>
              <input className="input mt-1 w-full font-mono" inputMode="decimal" value={r.price} aria-invalid={rows[i]!.per === null} onChange={(e) => (touch(), items.update(r.key, { price: e.target.value.slice(0, 20) }))} data-testid={`up-price-${i}`} />
            </label>
            <label className="text-sm">
              <span className="font-semibold">{ui.quantity}</span>
              <input className="input mt-1 w-full font-mono" inputMode="decimal" value={r.quantity} aria-invalid={rows[i]!.per === null} onChange={(e) => (touch(), items.update(r.key, { quantity: e.target.value.slice(0, 20) }))} data-testid={`up-qty-${i}`} />
            </label>
            <label className="text-sm">
              <span className="font-semibold">{ui.unit}</span>
              <select className="input mt-1 w-full" value={r.unit} onChange={(e) => (touch(), items.update(r.key, { unit: e.target.value }))} data-testid={`up-unit-${i}`}>
                {ALL_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {unitName(u)}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="font-semibold">{ui.packs}</span>
              <input className="input mt-1 w-full font-mono" inputMode="numeric" value={r.packs} aria-invalid={rows[i]!.per === null} onChange={(e) => (touch(), items.update(r.key, { packs: e.target.value.slice(0, 6) }))} data-testid={`up-packs-${i}`} />
            </label>
            <div className="flex items-end">
              <RowButtons onRemove={() => (touch(), items.remove(r.key))} canRemove={items.rows.length > 2} label={format(ui.removeItem!, { n: i + 1 })} />
            </div>
          </fieldset>
        ))}
        <button type="button" className="btn btn-secondary min-h-10 px-3 text-sm" disabled={items.rows.length >= MAX_ITEMS} onClick={() => (touch(), items.add({ label: String.fromCharCode(65 + (items.rows.length % 26)), price: "", quantity: "", unit: rows[0]?.unit ?? "g", packs: "1" }))} data-testid="up-add">
          <Plus size={16} aria-hidden="true" /> {ui.addItem}
        </button>
      </div>
      <div className="card p-4 sm:p-5" aria-live="polite">
        {mixed ? (
          <p className="text-danger" data-testid="up-mixed">
            {ui.mixed}
          </p>
        ) : (
          <ol className="divide-border divide-y" data-testid="up-results">
            {rows
              .map((r, i) => ({ ...r, i }))
              .filter((r) => r.per !== null)
              .sort((a, b) => a.per! - b.per!)
              .map((r) => {
                const per = PER[r.group!];
                const more = best ? (r.per! / best - 1) * 100 : 0;
                return (
                  <li key={r.key} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                    <span className="font-semibold">
                      {r.label || format(ui.item!, { n: r.i + 1 })}
                      {r.per === best && <span className="bg-success/15 text-success ml-2 rounded px-2 py-0.5 text-xs font-semibold">{ui.best}</span>}
                    </span>
                    <span className="font-mono">
                      {format(ui.perUnit!, { price: formatMoney(r.per! * per.factor, locale), unit: unitName(per.unit) })}
                      {r.per !== best && <span className="text-muted ml-2 text-sm">{format(ui.moreExpensive!, { percent: formatNumber(Math.round(more * 10) / 10, locale) })}</span>}
                    </span>
                  </li>
                );
              })}
          </ol>
        )}
        {!mixed && group && <p className="text-muted mt-2 text-xs">{format(ui.compared!, { unit: unitName(PER[group].unit) })}</p>}
      </div>
    </div>
  );
}

/* ---------- T323 recipe scaler ---------- */

export function RecipeScalerTool({ slug, messages }: ToolUiProps<ValuesInputSpec>) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const touch = useTouch(slug);
  const [text, setText] = useState(ui.sample!);
  const [from, setFrom] = useState("4");
  const [to, setTo] = useState("6");
  const ids = { text: useId(), from: useId(), to: useId(), out: useId() };
  const F = parseNumber(from, locale);
  const T = parseNumber(to, locale);
  const ok = F > 0 && T > 0;
  const sep = (1.5).toLocaleString(locale).includes(",") ? "," : ".";
  const out = ok ? scaleRecipe(text, F, T, sep).join("\n") : "";

  return (
    <div className="space-y-4">
      <div className="card grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
        <div>
          <label htmlFor={ids.from} className="text-sm font-semibold">
            {ui.from}
          </label>
          <input id={ids.from} className="input mt-1 w-full font-mono" inputMode="decimal" value={from} aria-invalid={!(F > 0)} onChange={(e) => (touch(), setFrom(e.target.value.slice(0, 8)))} data-testid="rs-from" />
        </div>
        <div>
          <label htmlFor={ids.to} className="text-sm font-semibold">
            {ui.to}
          </label>
          <input id={ids.to} className="input mt-1 w-full font-mono" inputMode="decimal" value={to} aria-invalid={!(T > 0)} onChange={(e) => (touch(), setTo(e.target.value.slice(0, 8)))} data-testid="rs-to" />
        </div>
        {!ok && <p className="text-danger text-sm sm:col-span-2">{ui.positive}</p>}
        <div className="sm:col-span-2">
          <label htmlFor={ids.text} className="text-sm font-semibold">
            {ui.ingredients}
          </label>
          <textarea id={ids.text} className="input mt-1 min-h-40 w-full py-2" value={text} onChange={(e) => (touch(), setText(e.target.value.slice(0, 20000)))} aria-describedby={`${ids.text}-hint`} data-testid="rs-input" />
          <p id={`${ids.text}-hint`} className="text-muted mt-1 text-xs">
            {ui.hint}
          </p>
        </div>
      </div>
      <div className="card space-y-2 p-4 sm:p-5">
        <div className="flex items-center gap-2">
          <label htmlFor={ids.out} className="text-sm font-semibold">
            {ok ? format(ui.result!, { factor: formatNumber(Math.round((T / F) * 1000) / 1000, locale) }) : ui.resultPlain}
          </label>
          <span className="ml-auto">
            <CopyButton text={out} />
          </span>
        </div>
        <textarea id={ids.out} readOnly className="input min-h-40 w-full py-2" value={out} data-testid="rs-output" />
      </div>
    </div>
  );
}
