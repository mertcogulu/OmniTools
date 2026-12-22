"use client";

/** GCD and LCM of any number of whole numbers, exact for any size, with Euclid's steps for two. */
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { ValuesInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { CopyButton } from "./fields";
import { euclidSteps, formatInteger, gcdAll, lcmAll, parseIntegerList } from "./integers";

const MAX_NUMBERS = 1000;

export function makeGcdLcmTool(mode: "gcd" | "lcm") {
  return function GcdLcmTool({ slug, messages: toolMessages }: ToolUiProps<ValuesInputSpec>) {
    const ui = (toolMessages as Messages["tools"]["gcd-calculator"]).ui;
    const { locale, common } = useI18n();
    const c = common.calculator;
    const [text, setText] = useState("12, 18, 30");
    const deferred = useDeferredValue(text);
    const id = useId();
    const touched = useRef(false);
    const { numbers, bad } = useMemo(() => parseIntegerList(deferred), [deferred]);
    const tooMany = numbers.length > MAX_NUMBERS;
    const ready = numbers.length >= 2 && !bad.length && !tooMany;
    const g = useMemo(() => (ready ? gcdAll(numbers) : null), [ready, numbers]);
    const l = useMemo(() => (ready ? lcmAll(numbers) : null), [ready, numbers]);
    const main = mode === "gcd" ? g : l;
    const other = mode === "gcd" ? l : g;
    const steps = ready && numbers.length === 2 ? euclidSteps(numbers[0], numbers[1]) : [];
    const fmt = (n: bigint) => formatInteger(n, locale);

    useEffect(() => {
      if (!touched.current && text !== "12, 18, 30") {
        touched.current = true;
        recordRecent(slug);
      }
    }, [text, slug]);

    return (
      <div className="space-y-4">
        <div className="card p-4 sm:p-5">
          <label htmlFor={id} className="text-sm font-semibold">
            {c.numbersLabel}
          </label>
          <textarea id={id} className="input mt-1 min-h-24 w-full resize-y py-3 font-mono" value={text} onChange={(e) => setText(e.target.value.slice(0, 200_000))} spellCheck={false} data-testid="int-list" />
          <p className="text-muted mt-1 text-xs">{c.numbersHint}</p>
          {bad.length > 0 && (
            <p className="text-danger mt-2 text-sm" role="status" data-testid="int-error">
              {format(c.notWhole, { items: bad.slice(0, 5).join(", ") })}
            </p>
          )}
          {!bad.length && numbers.length < 2 && (
            <p className="text-muted mt-2 text-sm" role="status">
              {c.needTwo}
            </p>
          )}
          {tooMany && (
            <p className="text-danger mt-2 text-sm" role="status">
              {format(c.tooMany, { max: MAX_NUMBERS })}
            </p>
          )}
        </div>

        <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
          <div>
            <p className="text-muted text-sm">{ui.resultLabel}</p>
            <p className="flex items-center gap-2">
              <output className="font-mono text-3xl font-bold [overflow-wrap:anywhere]" data-testid="int-result">
                {main === null ? "—" : fmt(main)}
              </output>
              <CopyButton text={main === null ? "" : main.toString()} />
            </p>
          </div>
          <p className="text-sm">
            <span className="text-muted">{ui.otherLabel}: </span>
            <span className="font-mono font-semibold [overflow-wrap:anywhere]" data-testid="int-other">
              {other === null ? "—" : fmt(other)}
            </span>
          </p>
          {ready && numbers.length === 2 && mode === "lcm" && g !== null && l !== null && (
            <p className="text-muted font-mono text-sm [overflow-wrap:anywhere]">
              {ui.formula}: |{fmt(numbers[0])} × {fmt(numbers[1])}| ÷ {fmt(g)} = {fmt(l)}
            </p>
          )}
        </div>

        {mode === "gcd" && steps.length > 0 && (
          <section className="card p-4 sm:p-5" aria-labelledby={`${id}-steps`}>
            <h2 id={`${id}-steps`} className="text-sm font-semibold">
              {ui.stepsTitle}
            </h2>
            <ol className="mt-2 space-y-1 font-mono text-sm [overflow-wrap:anywhere]" data-testid="int-steps">
              {steps.map((s, i) => (
                <li key={i}>
                  {fmt(s.a)} = {fmt(s.q)} × {fmt(s.b)} + {fmt(s.r)}
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
    );
  };
}
