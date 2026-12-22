"use client";

/** Unit converter: one value, from/to units, and the value in every unit of the quantity. */
import { ArrowLeftRight, Check, Copy, Info } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import type { Messages } from "@/lib/i18n/messages";
import type { ValuesInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { belowAbsoluteZero, convert, formatNumber, parseNumber, plainNumber, unitIds, type Quantity } from "./units";

export function makeUnitConverter(quantity: Quantity, defaults: { from: string; to: string; value: string }) {
  return function UnitConverterTool({ slug, messages: toolMessages }: ToolUiProps<ValuesInputSpec>) {
    const ui = (toolMessages as Messages["tools"]["length-converter"]).ui;
    const { locale, common } = useI18n();
    const c = common.unitConverter;
    const names = (common.units as Record<Quantity, Record<string, string>>)[quantity];
    const ids = unitIds(quantity);
    const [valueText, setValueText] = useState(defaults.value);
    const [from, setFrom] = useState(defaults.from);
    const [to, setTo] = useState(defaults.to);
    const [copied, setCopied] = useState<string | null>(null);
    const valueId = useId();
    const fromId = useId();
    const toId = useId();
    const recorded = useRef(false);

    const value = parseNumber(valueText, locale);
    const invalid = valueText.trim() !== "" && Number.isNaN(value);
    const impossible = !Number.isNaN(value) && belowAbsoluteZero(quantity, value, from);
    const ok = !Number.isNaN(value) && !impossible;
    const result = ok ? convert(quantity, value, from, to) : NaN;

    useEffect(() => {
      if (!recorded.current && valueText !== defaults.value && ok) {
        recorded.current = true;
        recordRecent(slug);
      }
    }, [valueText, ok, slug]);

    const select = (id: string, label: string, unit: string, set: (u: string) => void) => (
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="text-sm font-semibold">
          {label}
        </label>
        <select id={id} className="input mt-1 w-full" value={unit} onChange={(e) => set(e.target.value)}>
          {ids.map((u) => (
            <option key={u} value={u}>
              {names[u]}
            </option>
          ))}
        </select>
      </div>
    );

    async function copy(key: string, x: number) {
      await navigator.clipboard.writeText(plainNumber(x));
      setCopied(key);
    }

    return (
      <div className="space-y-4">
        <div className="card space-y-4 p-4 sm:p-5">
          <div>
            <label htmlFor={valueId} className="text-sm font-semibold">
              {c.value}
            </label>
            <input
              id={valueId}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              spellCheck={false}
              className="input mt-1 w-full font-mono text-lg"
              value={valueText}
              onChange={(e) => setValueText(e.target.value.slice(0, 64))}
              aria-invalid={invalid || impossible}
              aria-describedby={invalid || impossible ? `${valueId}-error` : undefined}
              data-testid="unit-value"
            />
            {(invalid || impossible) && (
              <p id={`${valueId}-error`} className="text-danger mt-1 text-sm" data-testid="unit-error">
                {invalid ? c.badNumber : c.belowAbsoluteZero}
              </p>
            )}
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            {select(fromId, c.from, from, setFrom)}
            <button
              type="button"
              className="btn btn-secondary min-h-11 self-center px-3 sm:self-end"
              onClick={() => {
                setFrom(to);
                setTo(from);
              }}
              aria-label={c.swap}
              title={c.swap}
            >
              <ArrowLeftRight size={18} aria-hidden="true" />
            </button>
            {select(toId, c.to, to, setTo)}
          </div>
        </div>

        <div className="card flex flex-wrap items-center gap-3 p-4 sm:p-5" aria-live="polite">
          <p className="w-full min-w-0 sm:w-auto sm:flex-1" data-testid="unit-result">
            <span className="block text-2xl font-bold tabular-nums [overflow-wrap:anywhere] sm:text-3xl">{ok ? formatNumber(result, locale) : "—"}</span>
            <span className="text-muted block text-sm">{names[to]}</span>
          </p>
          <button type="button" className="btn btn-primary min-h-10 px-3 text-sm" disabled={!ok} onClick={() => copy("main", result)}>
            {copied === "main" ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />} {copied === "main" ? c.copied : c.copy}
          </button>
        </div>

        <div className="flex items-start gap-2 rounded-xl bg-surface-2 px-4 py-3 text-sm">
          <Info size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
          <p>{ui.note}</p>
        </div>

        {ok && (
          <section className="card overflow-hidden" aria-labelledby={`${valueId}-all`}>
            <h2 id={`${valueId}-all`} className="px-4 pt-4 text-sm font-semibold">
              {c.allUnits}
            </h2>
            <table className="mt-2 w-full text-sm" data-testid="unit-table">
              <tbody>
                {ids.map((u) => {
                  const x = convert(quantity, value, from, u);
                  return (
                    <tr key={u} className={`border-border border-t ${u === to ? "bg-accent-soft" : ""}`}>
                      <th scope="row" className="text-muted px-4 py-2 text-left font-normal">
                        {names[u]}
                      </th>
                      <td className="px-2 py-2 text-right font-mono whitespace-nowrap">{formatNumber(x, locale)}</td>
                      <td className="w-10 pr-2">
                        <button type="button" className="btn btn-ghost min-h-9 px-2" onClick={() => copy(u, x)} aria-label={`${c.copy}: ${names[u]}`}>
                          {copied === u ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        )}
      </div>
    );
  };
}
