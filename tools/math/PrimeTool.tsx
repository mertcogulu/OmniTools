"use client";

/** Prime checker and prime factorization, exact below 10^24. */
import { CircleCheck, CircleX } from "lucide-react";
import { Fragment, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { ValuesInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { CopyButton } from "./fields";
import { divisorCount, factorize, formatInteger, isPrime, nextPrime, parseInteger, previousPrime, PRIME_LIMIT } from "./integers";

const TWO = BigInt(2);

export function makePrimeTool(mode: "check" | "factor") {
  return function PrimeTool({ slug, messages: toolMessages }: ToolUiProps<ValuesInputSpec>) {
    const ui = (toolMessages as Messages["tools"]["prime-number-checker"]).ui;
    const { locale, common } = useI18n();
    const c = common.calculator;
    const initial = mode === "check" ? "97" : "360";
    const [text, setText] = useState(initial);
    const deferred = useDeferredValue(text);
    const id = useId();
    const touched = useRef(false);
    const fmt = (n: bigint) => formatInteger(n, locale);

    const state = useMemo(() => {
      if (!deferred.trim()) return { kind: "empty" as const };
      const n = parseInteger(deferred);
      if (n === null) return { kind: "error" as const, message: c.notWholeOne };
      if (n >= PRIME_LIMIT) return { kind: "error" as const, message: format(c.tooLarge, { max: "10²⁴" }) };
      if (n < TWO) return { kind: "small" as const, n };
      const prime = isPrime(n);
      const factors = prime ? [{ prime: n, exp: 1 }] : factorize(n);
      return { kind: "ok" as const, n, prime, factors, next: nextPrime(n), previous: previousPrime(n) };
    }, [deferred, c.notWholeOne, c.tooLarge]);

    useEffect(() => {
      if (!touched.current && text !== initial) {
        touched.current = true;
        recordRecent(slug);
      }
    }, [text, initial, slug]);

    const product =
      state.kind === "ok"
        ? state.factors.map(({ prime, exp }, i) => (
            <Fragment key={i}>
              {i > 0 && " × "}
              {fmt(prime)}
              {exp > 1 && <sup>{exp}</sup>}
            </Fragment>
          ))
        : null;
    const productText = state.kind === "ok" ? state.factors.map(({ prime, exp }) => (exp > 1 ? `${prime}^${exp}` : `${prime}`)).join(" × ") : "";

    return (
      <div className="space-y-4">
        <div className="card p-4 sm:p-5">
          <label htmlFor={id} className="text-sm font-semibold">
            {c.wholeNumber}
          </label>
          <input id={id} type="text" inputMode="numeric" autoComplete="off" spellCheck={false} className="input mt-1 w-full font-mono text-lg" value={text} onChange={(e) => setText(e.target.value.slice(0, 64))} data-testid="prime-input" />
          <p className="text-muted mt-1 text-xs">{format(c.primeLimit, { max: "10²⁴" })}</p>
          {state.kind === "error" && (
            <p className="text-danger mt-2 text-sm" role="status" data-testid="prime-error">
              {state.message}
            </p>
          )}
        </div>

        {state.kind === "small" && (
          <p className="card p-4 sm:p-5" role="status" data-testid="prime-verdict">
            {format(ui.belowTwo, { n: fmt(state.n) })}
          </p>
        )}

        {state.kind === "ok" && (
          <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
            {mode === "check" ? (
              <p className={`flex items-start gap-2 text-xl font-bold [overflow-wrap:anywhere] ${state.prime ? "text-success" : ""}`} data-testid="prime-verdict">
                {state.prime ? <CircleCheck size={24} aria-hidden="true" className="mt-0.5 shrink-0" /> : <CircleX size={24} aria-hidden="true" className="text-danger mt-0.5 shrink-0" />}
                <span>{format(state.prime ? ui.isPrime : ui.notPrime, { n: fmt(state.n) })}</span>
              </p>
            ) : (
              <p className="flex flex-wrap items-center gap-2">
                <output className="font-mono text-2xl font-bold [overflow-wrap:anywhere]" data-testid="prime-factors">
                  {fmt(state.n)} = {product}
                </output>
                <CopyButton text={productText} />
              </p>
            )}
            <dl className="space-y-1 text-sm">
              {mode === "check" && !state.prime && (
                <>
                  <div className="flex flex-wrap gap-x-2">
                    <dt className="text-muted">{ui.smallestFactor}:</dt>
                    <dd className="font-mono font-semibold">{fmt(state.factors[0].prime)}</dd>
                  </div>
                  <div className="flex flex-wrap gap-x-2">
                    <dt className="text-muted">{ui.factors}:</dt>
                    <dd className="font-mono font-semibold [overflow-wrap:anywhere]" data-testid="prime-factors">
                      {product}
                    </dd>
                  </div>
                </>
              )}
              {mode === "factor" && (
                <>
                  <div className="flex flex-wrap gap-x-2">
                    <dt className="text-muted">{ui.isItPrime}:</dt>
                    <dd className="font-semibold">{state.prime ? ui.yes : ui.no}</dd>
                  </div>
                  <div className="flex flex-wrap gap-x-2">
                    <dt className="text-muted">{ui.divisors}:</dt>
                    <dd className="font-mono font-semibold" data-testid="prime-divisors">
                      {fmt(divisorCount(state.factors))}
                    </dd>
                  </div>
                </>
              )}
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted">{ui.previous}:</dt>
                <dd className="font-mono font-semibold">{state.previous === null ? "—" : fmt(state.previous)}</dd>
              </div>
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted">{ui.next}:</dt>
                <dd className="font-mono font-semibold" data-testid="prime-next">
                  {fmt(state.next)}
                </dd>
              </div>
            </dl>
          </div>
        )}
      </div>
    );
  };
}
