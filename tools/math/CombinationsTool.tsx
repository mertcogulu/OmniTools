"use client";

/** Combinations and permutations, with and without repetition, as exact integers. */
import { useEffect, useId, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { ValuesInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { formatNumber } from "@/tools/units/units";
import { combinations, combinationsWithRepetition, MAX_N, permutations, permutationsWithRepetition, scientific } from "./combinatorics";
import { CopyButton } from "./fields";
import { formatInteger } from "./integers";

type Key = "nCr" | "nPr" | "power" | "multichoose";

function parseCount(text: string): number | null {
  const t = text.trim();
  return /^\d{1,4}$/.test(t) && Number(t) <= MAX_N ? Number(t) : null;
}

export function CombinationsTool({ slug, messages: toolMessages }: ToolUiProps<ValuesInputSpec>) {
  const ui = (toolMessages as Messages["tools"]["probability-combination-calculator"]).ui;
  const { locale } = useI18n();
  const [nText, setN] = useState("49");
  const [kText, setK] = useState("6");
  const ids = { n: useId(), k: useId() };
  const n = parseCount(nText);
  const k = parseCount(kText);
  useEffect(() => {
    if (nText !== "49" || kText !== "6") recordRecent(slug);
  }, [nText, kText, slug]);

  const results: [Key, bigint, string][] | null =
    n === null || k === null
      ? null
      : [
          ["nCr", combinations(n, k), `C(${n}, ${k}) = ${n}! / (${k}! · ${Math.max(0, n - k)}!)`],
          ["nPr", permutations(n, k), `P(${n}, ${k}) = ${n}! / ${Math.max(0, n - k)}!`],
          ["power", permutationsWithRepetition(n, k), `${n}^${k}`],
          ["multichoose", combinationsWithRepetition(n, k), `C(${n} + ${k} − 1, ${k})`],
        ];
  const nCr = results?.[0][1];

  const field = (key: "n" | "k", value: string, set: (v: string) => void, valid: boolean) => (
    <div>
      <label htmlFor={ids[key]} className="block text-sm font-semibold">
        {ui.fields[key]}
      </label>
      <input id={ids[key]} type="text" inputMode="numeric" autoComplete="off" className="input mt-1 w-32 font-mono" value={value} onChange={(e) => set(e.target.value.slice(0, 6))} aria-invalid={!valid} data-testid={`comb-${key}`} />
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap gap-4">
          {field("n", nText, setN, n !== null)}
          {field("k", kText, setK, k !== null)}
        </div>
        {(n === null || k === null) && <p className="text-danger text-sm">{format(ui.range, { max: MAX_N })}</p>}
        {n !== null && k !== null && k > n && <p className="text-muted text-sm">{ui.kAboveN}</p>}
      </div>
      {results && (
        <div className="card divide-border divide-y p-4 sm:p-5" aria-live="polite">
          {results.map(([key, value, formula]) => {
            const sci = scientific(value);
            return (
              <div key={key} className="space-y-1 py-3 first:pt-0 last:pb-0">
                <p className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-semibold">{ui.results[key]}</span>
                  <code className="text-muted font-mono text-xs">{formula}</code>
                </p>
                <p className="flex items-start gap-1">
                  <output className={`font-mono font-bold [overflow-wrap:anywhere] ${value.toString().length > 40 ? "text-sm" : "text-2xl"}`} data-testid={`comb-${key}`}>
                    {formatInteger(value, locale)}
                  </output>
                  <CopyButton text={value.toString()} />
                </p>
                {sci && (
                  <p className="text-muted text-xs">
                    ≈ {sci.mantissa.replace(".", formatNumber(1.5, locale).replace(/\d/g, ""))} × 10<sup>{sci.exponent}</sup> · {format(ui.digits, { n: value.toString().length })}
                  </p>
                )}
                <p className="text-muted text-xs">{ui.explain[key]}</p>
              </div>
            );
          })}
        </div>
      )}
      {nCr !== undefined && nCr > BigInt(0) && (
        <p className="card p-4 text-sm" data-testid="comb-odds">
          {format(ui.odds, { n: formatInteger(nCr, locale) })}
        </p>
      )}
    </div>
  );
}
