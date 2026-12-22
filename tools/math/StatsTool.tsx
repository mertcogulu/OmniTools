"use client";

/** Statistics and standard deviation: a list of numbers in, descriptive statistics out. */
import { useDeferredValue, useEffect, useId, useMemo, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { formatNumber, plainNumber } from "@/tools/units/units";
import { CopyButton } from "./fields";
import { describe, MAX_VALUES, parseNumberList, type Stats } from "./stats";

const MAX_STEPS = 200;
type StatKey = Exclude<keyof Stats, "modes" | "modeCount">;
type Ui = Messages["tools"]["statistics-calculator"]["ui"];

export function makeStatsTool(variant: "stats" | "sd") {
  return function StatsTool({ slug, input, messages: toolMessages }: ToolUiProps<TextInputSpec>) {
    const ui = (toolMessages as { ui: Ui }).ui;
    const { locale } = useI18n();
    const [text, setText] = useState(variant === "sd" ? "2 4 4 4 5 5 7 9" : "12 15 11 18 15 20 14 15 9 16");
    const [kind, setKind] = useState<"sample" | "population">("sample");
    const [touched, setTouched] = useState(false);
    const listId = useId();
    const deferred = useDeferredValue(text);
    useEffect(() => {
      if (touched) recordRecent(slug);
    }, [touched, slug]);

    const parsed = useMemo(() => parseNumberList(deferred, locale), [deferred, locale]);
    const stats = useMemo(() => (parsed.values.length ? describe(parsed.values) : null), [parsed]);
    const f = (x: number) => formatNumber(x, locale);
    // The coefficient of variation reads best as a percentage.
    const show = (k: StatKey) => (k === "cv" ? `${formatNumber(Math.round(stats!.cv * 10_000) / 100, locale)}%` : f(stats![k]));

    const rows: StatKey[] =
      variant === "stats"
        ? ["count", "sum", "mean", "median", "min", "max", "range", "q1", "q3", "iqr", "sampleSD", "populationSD", "sampleVariance", "populationVariance", "standardError", "cv", "geometricMean"]
        : ["count", "mean", "sampleSD", "populationSD", "sampleVariance", "populationVariance", "standardError", "sum"];
    const main: StatKey[] = variant === "stats" ? ["mean", "median", "sampleSD"] : kind === "sample" ? ["sampleSD", "sampleVariance"] : ["populationSD", "populationVariance"];
    const summary = stats ? rows.map((k) => `${ui.stats[k]}: ${k === "cv" ? `${plainNumber(stats.cv * 100)}%` : plainNumber(stats[k])}`).join("\n") : "";
    const modeText = stats ? (stats.modes.length === 0 ? ui.noMode : `${stats.modes.slice(0, 10).map(f).join(", ")}${stats.modes.length > 10 ? "…" : ""} (${format(ui.timesEach, { n: stats.modeCount })})`) : "";

    return (
      <div className="space-y-4">
        <div className="card space-y-3 p-4 sm:p-5">
          <label htmlFor={listId} className="block text-sm font-semibold">
            {ui.numbers}
          </label>
          <textarea
            id={listId}
            className="input min-h-32 w-full resize-y py-2 font-mono text-sm"
            value={text}
            onChange={(e) => {
              setText(e.target.value.slice(0, input.maxChars));
              setTouched(true);
            }}
            spellCheck={false}
            data-testid="stats-input"
          />
          <p className="text-muted text-xs">{ui.hint}</p>
          {parsed.bad.length > 0 && (
            <p className="text-danger text-sm" data-testid="stats-bad">
              {format(ui.ignored, { items: parsed.bad.slice(0, 5).join(", ") })}
            </p>
          )}
          {parsed.tooMany && <p className="text-danger text-sm">{format(ui.tooMany, { n: MAX_VALUES.toLocaleString(locale) })}</p>}
          {variant === "sd" && (
            <fieldset>
              <legend className="text-sm font-semibold">{ui.kind}</legend>
              <div className="mt-1 flex flex-wrap gap-x-5 gap-y-2">
                {(["sample", "population"] as const).map((k) => (
                  <label key={k} className="flex items-center gap-2 text-sm">
                    <input type="radio" name={`${listId}-kind`} checked={kind === k} onChange={() => setKind(k)} className="accent-[var(--color-accent)] size-4" data-testid={`stats-kind-${k}`} />
                    {ui.kinds[k]}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
        </div>

        {!stats ? (
          <p className="card text-muted p-4 text-sm">{ui.prompt}</p>
        ) : (
          <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
            <div className="flex flex-wrap gap-x-8 gap-y-3">
              {main.map((k) => (
                <div key={k}>
                  <p className="text-muted text-sm">{ui.stats[k]}</p>
                  <p className="flex items-center gap-1">
                    <output className="text-3xl font-bold tabular-nums [overflow-wrap:anywhere]" data-testid={`stats-main-${k}`}>
                      {f(stats[k])}
                    </output>
                    <CopyButton text={plainNumber(stats[k])} />
                  </p>
                </div>
              ))}
            </div>
            <dl className="divide-border divide-y border-t text-sm">
              {rows
                .filter((k) => !main.includes(k))
                .map((k) => (
                  <div key={k} className="flex flex-wrap items-baseline justify-between gap-2 py-1.5">
                    <dt className="text-muted">{ui.stats[k]}</dt>
                    <dd className="font-mono font-semibold" data-testid={`stats-${k}`}>
                      {show(k)}
                    </dd>
                  </div>
                ))}
              {variant === "stats" && (
                <div className="flex flex-wrap items-baseline justify-between gap-2 py-1.5">
                  <dt className="text-muted">{ui.mode}</dt>
                  <dd className="font-mono font-semibold" data-testid="stats-mode">
                    {modeText}
                  </dd>
                </div>
              )}
            </dl>
            <div className="flex flex-wrap items-center gap-2">
              <CopyButton text={summary} label={ui.copyAll} />
              <span className="text-muted text-xs">{ui.copyAll}</span>
            </div>
            {variant === "stats" && <p className="text-muted text-xs">{ui.quartileNote}</p>}
          </div>
        )}

        {variant === "sd" && stats && stats.count <= MAX_STEPS && (
          <section className="card overflow-hidden" aria-labelledby={`${listId}-steps`}>
            <h2 id={`${listId}-steps`} className="px-4 pt-4 text-sm font-semibold">
              {ui.steps}
            </h2>
            <p className="text-muted px-4 text-xs">{kind === "sample" ? ui.formulaSample : ui.formulaPopulation}</p>
            <div className="mt-2 max-h-80 overflow-auto" tabIndex={0} role="region" aria-labelledby={`${listId}-steps`}>
              <table className="w-full text-sm" data-testid="stats-steps">
                <thead className="bg-surface-2 sticky top-0">
                  <tr>
                    {[ui.columns.value, ui.columns.deviation, ui.columns.squared].map((h, i) => (
                      <th key={h} scope="col" className={`px-3 py-2 font-semibold ${i ? "text-right" : "text-left"}`}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="font-mono">
                  {parsed.values.map((x, i) => (
                    <tr key={i} className="border-border border-t">
                      <td className="px-3 py-1">{f(x)}</td>
                      <td className="px-3 py-1 text-right">{f(x - stats.mean)}</td>
                      <td className="px-3 py-1 text-right">{f((x - stats.mean) ** 2)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-border border-t-2 font-mono font-semibold">
                  <tr>
                    <td className="px-3 py-1.5">{format(ui.columns.total, { n: stats.count })}</td>
                    <td className="px-3 py-1.5 text-right">0</td>
                    <td className="px-3 py-1.5 text-right" data-testid="stats-ss">
                      {f(stats.populationVariance * stats.count)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>
        )}
      </div>
    );
  };
}
