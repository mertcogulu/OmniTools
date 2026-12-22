"use client";

/** HTTP status code reference: search by number or words, filter by class. */
import { Search } from "lucide-react";
import { useDeferredValue, useEffect, useId, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { classOf, filterStatuses, HTTP_STATUSES, type StatusClass } from "./http-status";

const CLASS_TONE: Record<StatusClass, string> = { 1: "text-muted", 2: "text-success", 3: "text-accent", 4: "text-warning", 5: "text-danger" };

export function HttpStatusTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Messages["tools"]["http-status-code-reference"]).ui;
  const { locale } = useI18n();
  const [query, setQuery] = useState("");
  const [cls, setCls] = useState<StatusClass | null>(null);
  const q = useDeferredValue(query);
  const id = useId();
  const codes = ui.codes as Record<string, string>;
  const list = filterStatuses(HTTP_STATUSES, q, cls, (c) => codes[c] ?? "");
  useEffect(() => {
    if (q.trim()) recordRecent(slug);
  }, [q, slug]);

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <label htmlFor={id} className="block text-sm font-semibold">
          {ui.search}
        </label>
        <div className="relative">
          <Search size={18} className="text-muted pointer-events-none absolute top-1/2 left-3 -translate-y-1/2" aria-hidden="true" />
          <input id={id} type="search" className="input w-full pl-10" value={query} onChange={(e) => setQuery(e.target.value.slice(0, input.maxChars))} placeholder={ui.placeholder} autoComplete="off" data-testid="hs-search" />
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label={ui.classLabel}>
          <button type="button" className={`btn min-h-9 px-3 text-sm ${cls === null ? "btn-primary" : "btn-secondary"}`} aria-pressed={cls === null} onClick={() => setCls(null)}>
            {ui.all}
          </button>
          {([1, 2, 3, 4, 5] as const).map((c) => (
            <button key={c} type="button" className={`btn min-h-9 px-3 text-sm ${cls === c ? "btn-primary" : "btn-secondary"}`} aria-pressed={cls === c} onClick={() => setCls(c)} data-testid={`hs-class-${c}`}>
              {c}xx · {ui.classes[c]}
            </button>
          ))}
        </div>
      </div>
      <p className="text-muted text-sm" aria-live="polite" data-testid="hs-count">
        {plural(locale, list.length, ui.count)}
      </p>
      <ul className="space-y-2" data-testid="hs-list">
        {list.map((s) => (
          <li key={s.code} className="card flex items-start gap-3 p-3 sm:p-4" data-code={s.code}>
            <span className={`w-12 shrink-0 font-mono text-xl font-bold tabular-nums ${CLASS_TONE[classOf(s.code)]}`}>{s.code}</span>
            <div className="min-w-0 flex-1">
              <p className="font-semibold">
                {s.phrase}
                {s.retired && <span className="bg-surface-2 text-muted ml-2 inline-block rounded px-1.5 py-0.5 text-xs font-normal">{ui.retired}</span>}
                {s.cacheable && <span className="bg-surface-2 text-muted ml-2 inline-block rounded px-1.5 py-0.5 text-xs font-normal">{ui.cacheable}</span>}
              </p>
              <p className="mt-0.5 text-sm">{codes[s.code]}</p>
              <p className="text-muted mt-1 text-xs">{s.spec}</p>
            </div>
            <CopyButton text={`${s.code} ${s.phrase}`} />
          </li>
        ))}
      </ul>
      {list.length === 0 && (
        <p className="text-muted text-sm" data-testid="hs-none">
          {ui.none}
        </p>
      )}
      <p className="text-muted text-xs">{ui.note}</p>
    </div>
  );
}
