"use client";

/** Percentage change: from an old value to a new one. */
import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { ValuesInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { formatNumber, parseNumber, plainNumber } from "@/tools/units/units";
import { CopyButton } from "./fields";
import { percentChange, percentDifference } from "./percent";

export function PercentageChangeTool({ slug, messages: toolMessages }: ToolUiProps<ValuesInputSpec>) {
  const ui = (toolMessages as Messages["tools"]["percentage-change-calculator"]).ui;
  const { locale } = useI18n();
  const [fromText, setFromText] = useState("80");
  const [toText, setToText] = useState("100");
  const fromId = useId();
  const toId = useId();
  const touched = useRef(false);
  const a = parseNumber(fromText, locale);
  const b = parseNumber(toText, locale);
  const bad = [fromText, toText].some((t) => t.trim() !== "" && Number.isNaN(parseNumber(t, locale)));
  const change = percentChange(a, b);
  const diff = b - a;
  const sym = percentDifference(a, b);
  const fmt = (x: number, suffix = "") => (Number.isFinite(x) ? formatNumber(x, locale) + suffix : "—");

  useEffect(() => {
    if (!touched.current && (fromText !== "80" || toText !== "100")) {
      touched.current = true;
      recordRecent(slug);
    }
  }, [fromText, toText, slug]);

  const field = (id: string, label: string, value: string, set: (v: string) => void, testId: string) => (
    <div className="min-w-0 flex-1">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <input id={id} type="text" inputMode="decimal" autoComplete="off" spellCheck={false} className="input mt-1 w-full font-mono text-lg" value={value} onChange={(e) => set(e.target.value.slice(0, 64))} data-testid={testId} />
    </div>
  );

  const direction = !Number.isFinite(change) ? null : change > 0 ? "increase" : change < 0 ? "decrease" : "same";

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row">
          {field(fromId, ui.from, fromText, setFromText, "change-from")}
          {field(toId, ui.to, toText, setToText, "change-to")}
        </div>
        {bad && (
          <p className="text-danger text-sm" role="status">
            {ui.badNumber}
          </p>
        )}
        {!bad && a === 0 && fromText.trim() !== "" && (
          <p className="text-muted text-sm" role="status">
            {ui.fromZero}
          </p>
        )}
      </div>

      <div className="card space-y-1 p-4 sm:p-5" aria-live="polite">
        <p className="text-muted text-sm">{direction ? ui.direction[direction] : ui.change}</p>
        <p className="flex items-center gap-2">
          <output className={`text-3xl font-bold tabular-nums [overflow-wrap:anywhere] ${direction === "increase" ? "text-success" : direction === "decrease" ? "text-danger" : ""}`} data-testid="change-result">
            {Number.isFinite(change) ? (change > 0 ? "+" : "") + fmt(change, "%") : "—"}
          </output>
          <CopyButton text={Number.isFinite(change) ? plainNumber(change) : ""} />
        </p>
      </div>

      <dl className="card divide-border divide-y text-sm">
        {[
          [ui.difference, Number.isFinite(diff) ? (diff > 0 ? "+" : "") + fmt(diff) : "—", "change-diff"],
          [ui.symmetric, fmt(sym, "%"), "change-sym"],
          [ui.ratio, Number.isFinite(b / a) && a !== 0 ? format(ui.times, { n: fmt(b / a) }) : "—", "change-ratio"],
        ].map(([label, value, testId]) => (
          <div key={testId} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3">
            <dt className="text-muted">{label}</dt>
            <dd className="font-mono font-semibold" data-testid={testId}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-muted text-xs">{ui.symmetricNote}</p>
    </div>
  );
}
