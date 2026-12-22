"use client";

/** Percentage calculator: the three everyday questions, each answered live. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import type { Messages } from "@/lib/i18n/messages";
import type { ValuesInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { formatNumber, parseNumber, plainNumber } from "@/tools/units/units";
import { CopyButton, NumberField } from "./fields";
import { applyPercent, percentOf, whatPercent } from "./percent";

/** Put inputs into a sentence: "{a}" and "{b}" in the template become the given nodes. */
function sentence(template: string, parts: Record<string, ReactNode>) {
  return template.split(/(\{[a-z]\})/).map((piece, i) => {
    const key = piece.match(/^\{([a-z])\}$/)?.[1];
    return key ? <span key={i}>{parts[key]}</span> : <span key={i}>{piece}</span>;
  });
}

export function PercentageTool({ slug, messages: toolMessages }: ToolUiProps<ValuesInputSpec>) {
  const ui = (toolMessages as Messages["tools"]["percentage-calculator"]).ui;
  const { locale } = useI18n();
  const [v, setV] = useState({ p1: "15", y1: "200", x2: "30", y2: "200", y3: "200", p3: "15" });
  const set = (k: keyof typeof v) => (value: string) => setV((s) => ({ ...s, [k]: value }));
  const n = (k: keyof typeof v) => parseNumber(v[k], locale);
  const touched = useRef(false);
  useEffect(() => {
    if (!touched.current && Object.values(v).join() !== "15,200,30,200,200,15") {
      touched.current = true;
      recordRecent(slug);
    }
  }, [v, slug]);

  const rows: { id: string; question: ReactNode; result: number; suffix?: string; second?: { label: string; value: number } }[] = [
    { id: "of", question: sentence(ui.whatIs, { a: <NumberField label={ui.percentLabel} value={v.p1} onChange={set("p1")} className="w-24" testId="pct-p1" />, b: <NumberField label={ui.valueLabel} value={v.y1} onChange={set("y1")} testId="pct-y1" /> }), result: percentOf(n("p1"), n("y1")) },
    { id: "what", question: sentence(ui.isWhatPercent, { a: <NumberField label={ui.partLabel} value={v.x2} onChange={set("x2")} testId="pct-x2" />, b: <NumberField label={ui.wholeLabel} value={v.y2} onChange={set("y2")} testId="pct-y2" /> }), result: whatPercent(n("x2"), n("y2")), suffix: "%" },
    {
      id: "apply",
      question: sentence(ui.plusMinus, { a: <NumberField label={ui.valueLabel} value={v.y3} onChange={set("y3")} testId="pct-y3" />, b: <NumberField label={ui.percentLabel} value={v.p3} onChange={set("p3")} className="w-24" testId="pct-p3" /> }),
      result: applyPercent(n("y3"), n("p3")),
      second: { label: ui.minus, value: applyPercent(n("y3"), -n("p3")) },
    },
  ];

  return (
    <div className="space-y-3">
      {rows.map((row) => (
        <section key={row.id} className="card space-y-3 p-4 sm:p-5" aria-label={ui.questions[row.id as "of" | "what" | "apply"]}>
          <div className="flex flex-wrap items-center gap-2 text-base">{row.question}</div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2" aria-live="polite">
            <p className="flex items-center gap-1">
              {row.second && <span className="text-muted text-sm">{ui.plus}</span>}
              <output className="text-2xl font-bold tabular-nums [overflow-wrap:anywhere]" data-testid={`pct-${row.id}`}>
                {Number.isFinite(row.result) ? formatNumber(row.result, locale) + (row.suffix ?? "") : "—"}
              </output>
              <CopyButton text={Number.isFinite(row.result) ? plainNumber(row.result) : ""} />
            </p>
            {row.second && (
              <p className="flex items-center gap-1">
                <span className="text-muted text-sm">{row.second.label}</span>
                <output className="text-2xl font-bold tabular-nums [overflow-wrap:anywhere]" data-testid={`pct-${row.id}-minus`}>
                  {Number.isFinite(row.second.value) ? formatNumber(row.second.value, locale) : "—"}
                </output>
                <CopyButton text={Number.isFinite(row.second.value) ? plainNumber(row.second.value) : ""} />
              </p>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
