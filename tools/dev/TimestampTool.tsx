"use client";

/** Unix timestamp converter: timestamps ⇄ dates, exact to the nanosecond. */
import { Check, Clock, Copy } from "lucide-react";
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { inUnit, isoUtc, parseTimeInput, relative, toMs, type TimeUnit } from "./timestamp";

const UNITS: (TimeUnit | "auto")[] = ["auto", "s", "ms", "us", "ns"];

function zones(): string[] {
  try {
    return Intl.supportedValuesOf("timeZone");
  } catch {
    return ["UTC"];
  }
}

export function TimestampTool({ slug, input, messages: toolMessages }: ToolUiProps<TextInputSpec>) {
  const ui = (toolMessages as Messages["tools"]["unix-timestamp-converter"]).ui;
  const { locale } = useI18n();
  const [text, setText] = useState("");
  const [unit, setUnit] = useState<TimeUnit | "auto">("auto");
  const [zone, setZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const [copied, setCopied] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const deferred = useDeferredValue(text);
  const recorded = useRef(false);
  const inputId = useId();
  const unitId = useId();
  const zoneId = useId();
  const allZones = useMemo(() => {
    const z = zones();
    return z.includes(zone) ? z : [zone, ...z];
  }, [zone]);

  // Keep "3 minutes ago" current.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const parsed = deferred.trim() ? parseTimeInput(deferred, unit) : null;
  const rows = useMemo((): [string, string, string][] => {
    if (!parsed?.ok) return [];
    const ms = toMs(parsed.ns);
    const zoned = new Intl.DateTimeFormat(locale, { dateStyle: "full", timeStyle: "long", timeZone: zone }).format(ms);
    return [
      ["seconds", ui.rows.seconds, inUnit(parsed.ns, "s")],
      ["milliseconds", ui.rows.milliseconds, inUnit(parsed.ns, "ms")],
      ["iso", ui.rows.iso, isoUtc(parsed.ns)],
      ["zoned", ui.rows.zoned, zoned],
      ["relative", ui.rows.relative, relative(ms, now, locale)],
    ];
  }, [parsed?.ok, parsed && parsed.ok && parsed.ns, locale, zone, now, ui]); // eslint-disable-line react-hooks/exhaustive-deps

  function change(value: string) {
    setText(value.slice(0, input.maxChars));
    if (!recorded.current && value.trim()) {
      recorded.current = true;
      recordRecent(slug);
    }
  }

  async function copy(key: string, value: string) {
    await navigator.clipboard.writeText(value);
    setCopied(key);
  }

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <div>
          <label htmlFor={inputId} className="text-sm font-semibold">
            {ui.inputLabel}
          </label>
          <div className="mt-1 flex flex-wrap gap-2">
            <input
              id={inputId}
              className="input min-w-0 flex-1 font-mono"
              value={text}
              onChange={(e) => change(e.target.value)}
              placeholder="1700000000 · 2024-05-01T10:30:00Z"
              spellCheck={false}
              autoComplete="off"
              aria-describedby={`${inputId}-hint`}
              data-testid="time-input"
            />
            <button type="button" className="btn btn-secondary" onClick={() => change(String(Math.floor(Date.now() / 1000)))}>
              <Clock size={18} aria-hidden="true" /> {ui.now}
            </button>
          </div>
          <p id={`${inputId}-hint`} className="text-muted mt-1.5 text-xs">
            {ui.hint}
          </p>
        </div>
        <div className="flex flex-wrap gap-4">
          <div>
            <label htmlFor={unitId} className="text-sm font-medium">
              {ui.unit}
            </label>
            <select id={unitId} className="input mt-1" value={unit} onChange={(e) => setUnit(e.target.value as TimeUnit | "auto")}>
              {UNITS.map((u) => (
                <option key={u} value={u}>
                  {ui.units[u]}
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-0">
            <label htmlFor={zoneId} className="text-sm font-medium">
              {ui.timeZone}
            </label>
            <select id={zoneId} className="input mt-1 max-w-full" value={zone} onChange={(e) => setZone(e.target.value)}>
              {allZones.map((z) => (
                <option key={z} value={z}>
                  {z.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {parsed && !parsed.ok && (
        <p role="alert" className="bg-danger-soft text-danger rounded-xl px-4 py-3 text-sm" data-testid="time-error">
          {ui.errors[parsed.error]}
        </p>
      )}

      {parsed?.ok && (
        <section className="card p-3 sm:p-4" aria-label={ui.resultsLabel}>
          {parsed.unit !== "date" && (
            <p className="text-muted mb-2 text-sm" data-testid="time-unit">
              {ui.readAs} {ui.units[parsed.unit]}
            </p>
          )}
          <dl className="divide-border divide-y">
            {rows.map(([key, label, value]) => (
              <div key={key} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
                <dt className="text-muted w-44 shrink-0 text-sm">{label}</dt>
                <dd className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="min-w-0 flex-1 font-mono text-sm break-all" data-testid={`time-${key}`}>
                    {value}
                  </span>
                  <button type="button" className="btn btn-ghost min-h-9 shrink-0 px-2" onClick={() => copy(key, value)} aria-label={`${ui.copy}: ${label}`}>
                    {copied === key ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
                  </button>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </div>
  );
}
