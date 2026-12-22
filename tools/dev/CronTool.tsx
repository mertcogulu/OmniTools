"use client";

/** Cron expression builder: edit fields or pick a preset, read it in words, see the next runs. */
import { CircleAlert, Info } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { describeField, FIELDS, nextRuns, parseCron, type DescPart, type FieldKind, type Zone } from "./cron";

type Ui = Messages["tools"]["cron-expression-builder"]["ui"];

const DEFAULT = "*/15 9-17 * * MON-FRI";
const PRESETS: [keyof Ui["presets"], string][] = [
  ["everyMinute", "* * * * *"],
  ["every5", "*/5 * * * *"],
  ["hourly", "0 * * * *"],
  ["daily", "0 0 * * *"],
  ["weekdays9", "0 9 * * 1-5"],
  ["weekly", "0 9 * * 1"],
  ["monthly", "0 0 1 * *"],
  ["yearly", "0 0 1 1 *"],
];
const RUNS = 10;

export function CronBuilderTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Messages["tools"]["cron-expression-builder"]).ui;
  const { locale } = useI18n();
  const [expr, setExpr] = useState(DEFAULT);
  const [zone, setZone] = useState<Zone>("local");
  const [now, setNow] = useState(() => Date.now());
  const ids = { expr: useId(), zone: useId() };
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (expr !== DEFAULT) recordRecent(slug);
  }, [expr, slug]);

  const parsed = useMemo(() => parseCron(expr), [expr]);
  const runs = useMemo(() => (parsed.ok ? nextRuns(parsed.cron, new Date(now), RUNS, zone) : []), [parsed, now, zone]);
  const fieldsText = parsed.ok ? parsed.cron.normalized.split(" ") : expr.trim().split(/\s+/);

  const monthName = (m: number) => new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, m - 1, 1)));
  const dayName = (d: number) => new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 0, 4 + (d % 7))));
  const value = (kind: FieldKind, v: number) => (kind === "month" ? monthName(v) : kind === "dow" ? dayName(v) : kind === "minute" ? String(v).padStart(2, "0") : String(v));
  const words = (kind: FieldKind, parts: DescPart[]) =>
    parts
      .map((p) => {
        switch (p.type) {
          case "every":
            return ui.every[kind];
          case "value":
            return value(kind, p.v);
          case "range":
            return format(ui.range, { a: value(kind, p.a), b: value(kind, p.b) });
          case "step":
            return p.whole ? format(ui.stepWhole, { n: p.step }) : format(ui.stepRange, { n: p.step, a: value(kind, p.a), b: value(kind, p.b) });
        }
      })
      .join(", ");

  const setField = (i: number, v: string) => {
    const parts = [...fieldsText];
    while (parts.length < 5) parts.push("*");
    parts[i] = v.replace(/\s+/g, "") || "*";
    setExpr(parts.slice(0, 5).join(" "));
  };

  const summary = (() => {
    if (!parsed.ok) return "";
    const f = parsed.cron.fields;
    const single = (k: FieldKind) => !f[k].any && f[k].values.length === 1;
    if (single("minute") && single("hour")) {
      const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 0, 1, f.hour.values[0], f.minute.values[0])));
      return format(ui.atTime, { time });
    }
    return "";
  })();

  const fmt = new Intl.DateTimeFormat(locale, { weekday: "short", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: zone === "utc" ? "UTC" : undefined });
  const bothDays = parsed.ok && !parsed.cron.fields.dom.any && !parsed.cron.fields.dow.any;
  const tzName = zone === "utc" ? "UTC" : Intl.DateTimeFormat().resolvedOptions().timeZone;

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <label htmlFor={ids.expr} className="block text-sm font-semibold">
          {ui.expression}
        </label>
        <div className="flex items-center gap-2">
          <input
            id={ids.expr}
            className="input min-h-12 flex-1 font-mono text-lg"
            value={expr}
            onChange={(e) => setExpr(e.target.value.slice(0, input.maxChars))}
            spellCheck={false}
            autoComplete="off"
            data-testid="cron-input"
          />
          <CopyButton text={parsed.ok ? parsed.cron.normalized : expr} />
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label={ui.presetsLabel}>
          {PRESETS.map(([k, v]) => (
            <button key={k} type="button" className={`btn min-h-9 px-3 text-sm ${expr === v ? "btn-primary" : "btn-secondary"}`} onClick={() => setExpr(v)} aria-pressed={expr === v}>
              {ui.presets[k]}
            </button>
          ))}
        </div>
      </div>

      <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
        {!parsed.ok ? (
          <p role="alert" className="text-danger flex items-start gap-2 font-semibold" data-testid="cron-error">
            <CircleAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
            {format(ui.errors[parsed.error.reason], { field: parsed.error.field ? ui.fields[parsed.error.field] : "", token: parsed.error.token ?? "" })}
          </p>
        ) : (
          summary && (
            <p className="text-lg font-semibold" data-testid="cron-summary">
              {summary}
            </p>
          )
        )}
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={ui.fieldsLabel}>
          <table className="w-full min-w-[30rem] text-sm" data-testid="cron-fields">
            <thead>
              <tr className="text-muted text-left text-xs">
                <th scope="col" className="py-1 pr-3 font-semibold">
                  {ui.field}
                </th>
                <th scope="col" className="py-1 pr-3 font-semibold">
                  {ui.value}
                </th>
                <th scope="col" className="py-1 font-semibold">
                  {ui.meaning}
                </th>
              </tr>
            </thead>
            <tbody>
              {FIELDS.map((k, i) => (
                <tr key={k} className="border-border border-t" data-testid={`cron-row-${k}`}>
                  <th scope="row" className="py-1.5 pr-3 text-left font-semibold whitespace-nowrap">
                    {ui.fields[k]}
                  </th>
                  <td className="py-1.5 pr-3">
                    <input className="input min-h-9 w-32 py-1 font-mono text-sm" value={fieldsText[i] ?? ""} onChange={(e) => setField(i, e.target.value)} aria-label={ui.fields[k]} spellCheck={false} data-testid={`cron-field-${k}`} />
                  </td>
                  <td className="py-1.5" data-testid={`cron-meaning-${k}`}>
                    {parsed.ok ? words(k, describeField(parsed.cron.fields[k])) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {bothDays && (
          <p className="text-warning flex items-start gap-2 text-sm" data-testid="cron-or">
            <Info size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> {ui.orNote}
          </p>
        )}
        <p className="text-muted text-xs">{ui.syntax}</p>
      </div>

      {parsed.ok && (
        <div className="card space-y-3 p-4 sm:p-5">
          <div className="flex flex-wrap items-end gap-3">
            <h2 className="font-semibold">{ui.nextRuns}</h2>
            <div className="ml-auto">
              <label htmlFor={ids.zone} className="sr-only">
                {ui.zone}
              </label>
              <select id={ids.zone} className="input" value={zone} onChange={(e) => setZone(e.target.value as Zone)} data-testid="cron-zone">
                <option value="local">{format(ui.local, { tz: Intl.DateTimeFormat().resolvedOptions().timeZone })}</option>
                <option value="utc">UTC</option>
              </select>
            </div>
          </div>
          {runs.length === 0 ? (
            <p className="text-warning text-sm" data-testid="cron-never">
              {ui.never}
            </p>
          ) : (
            <ol className="space-y-1 text-sm tabular-nums" data-testid="cron-runs">
              {runs.map((d) => (
                <li key={d.getTime()} className="border-border border-b pb-1 last:border-0">
                  {fmt.format(d)}
                </li>
              ))}
            </ol>
          )}
          <p className="text-muted text-xs">{format(ui.runsNote, { tz: tzName })}</p>
        </div>
      )}
    </div>
  );
}
