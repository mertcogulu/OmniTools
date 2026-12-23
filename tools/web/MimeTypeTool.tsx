"use client";

/** MIME type reference: look up a type by extension, file name, type or words. */
import { Search } from "lucide-react";
import { useDeferredValue, useEffect, useId, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { filterMimeTypes, isUnregistered, MIME_GROUPS, MIME_TYPES, type MimeGroup } from "./mime-types";

export function MimeTypeTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Messages["tools"]["mime-type-reference"]).ui;
  const { locale } = useI18n();
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<MimeGroup | null>(null);
  const q = useDeferredValue(query);
  const id = useId();
  const names = ui.names as Record<string, string>;
  const list = filterMimeTypes(MIME_TYPES, q, group, (t) => names[t] ?? "");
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
          <input id={id} type="search" className="input w-full pl-10" value={query} onChange={(e) => setQuery(e.target.value.slice(0, input.maxChars))} placeholder={ui.placeholder} autoComplete="off" spellCheck={false} data-testid="mt-search" />
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label={ui.groupLabel}>
          <button type="button" className={`btn min-h-9 px-3 text-sm ${group === null ? "btn-primary" : "btn-secondary"}`} aria-pressed={group === null} onClick={() => setGroup(null)}>
            {ui.all}
          </button>
          {MIME_GROUPS.map((g) => (
            <button key={g} type="button" className={`btn min-h-9 px-3 text-sm ${group === g ? "btn-primary" : "btn-secondary"}`} aria-pressed={group === g} onClick={() => setGroup(g)} data-testid={`mt-group-${g}`}>
              {ui.groups[g]}
            </button>
          ))}
        </div>
      </div>
      <p className="text-muted text-sm" aria-live="polite" data-testid="mt-count">
        {plural(locale, list.length, ui.count)}
      </p>
      <ul className="space-y-2" data-testid="mt-list">
        {list.map((m) => (
          <li key={m.type} className="card flex items-start gap-3 p-3 sm:p-4" data-type={m.type}>
            <div className="min-w-0 flex-1">
              <p className="font-mono text-sm font-semibold break-all">
                {m.type}
                {isUnregistered(m.type) && <span className="bg-surface-2 text-muted ml-2 inline-block rounded px-1.5 py-0.5 font-sans text-xs font-normal">{ui.unregistered}</span>}
              </p>
              <p className="mt-0.5 text-sm">{names[m.type]}</p>
              <p className="text-muted mt-1 font-mono text-xs">{m.extensions.length ? m.extensions.map((e) => `.${e}`).join("  ") : <span className="font-sans">{ui.noExtension}</span>}</p>
            </div>
            <CopyButton text={m.type} />
          </li>
        ))}
      </ul>
      {list.length === 0 && (
        <p className="text-muted text-sm" data-testid="mt-none">
          {ui.none}
        </p>
      )}
      <p className="text-muted text-xs">{ui.note}</p>
    </div>
  );
}
