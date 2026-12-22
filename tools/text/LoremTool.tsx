"use client";

/** Lorem ipsum generator. */
import { RefreshCw } from "lucide-react";
import { useId, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { NoInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { Output } from "@/tools/web/SeoTools";
import { lorem, LOREM_MAX, type LoremOptions, type LoremUnit } from "./lorem";
import { cryptoRandom } from "./transform";

const INITIAL: LoremOptions = { unit: "paragraphs", count: 3, startWithLorem: true, html: false };

export function LoremIpsumTool({ slug, messages }: ToolUiProps<NoInputSpec>) {
  const ui = (messages as Messages["tools"]["lorem-ipsum-generator"]).ui;
  const { locale } = useI18n();
  const [o, setO] = useState<LoremOptions>(INITIAL);
  const [text, setText] = useState(() => lorem(INITIAL, cryptoRandom));
  const ids = { unit: useId(), count: useId() };

  function update(next: Partial<LoremOptions>) {
    const merged = { ...o, ...next };
    setO(merged);
    setText(lorem(merged, cryptoRandom));
    recordRecent(slug);
  }
  const words = text.replace(/<\/?p>/g, " ").trim().split(/\s+/).length;

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-end gap-x-5 gap-y-3 p-4 sm:p-5">
        <div>
          <label htmlFor={ids.count} className="block text-sm font-semibold">
            {ui.count}
          </label>
          <input
            id={ids.count}
            type="number"
            inputMode="numeric"
            min={1}
            max={LOREM_MAX[o.unit]}
            className="input mt-1 w-28"
            value={o.count}
            onChange={(e) => update({ count: Math.min(LOREM_MAX[o.unit], Math.max(1, Math.round(Number(e.target.value) || 1))) })}
            data-testid="lorem-count"
          />
        </div>
        <div>
          <label htmlFor={ids.unit} className="block text-sm font-semibold">
            {ui.unit}
          </label>
          <select id={ids.unit} className="input mt-1" value={o.unit} onChange={(e) => update({ unit: e.target.value as LoremUnit, count: Math.min(o.count, LOREM_MAX[e.target.value as LoremUnit]) })} data-testid="lorem-unit">
            {(["paragraphs", "sentences", "words"] as const).map((u) => (
              <option key={u} value={u}>
                {ui.units[u]}
              </option>
            ))}
          </select>
        </div>
        <label className="flex min-h-10 items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={o.startWithLorem} onChange={(e) => update({ startWithLorem: e.target.checked })} data-testid="lorem-start" />
          {ui.startWithLorem}
        </label>
        <label className="flex min-h-10 items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={o.html} onChange={(e) => update({ html: e.target.checked })} data-testid="lorem-html" />
          {ui.html}
        </label>
        <button type="button" className="btn btn-secondary min-h-10 px-3 text-sm" onClick={() => update({})} data-testid="lorem-again">
          <RefreshCw size={16} aria-hidden="true" /> {ui.again}
        </button>
      </div>
      <div className="card space-y-2 p-4 sm:p-5" aria-live="polite">
        <p className="text-muted text-sm" data-testid="lorem-words">
          {plural(locale, words, ui.words)}
        </p>
        <Output label={ui.output} text={text} testId="lorem-output" download={{ name: o.html ? "lorem-ipsum.html" : "lorem-ipsum.txt", label: ui.download, type: o.html ? "text/html;charset=utf-8" : undefined }} />
        <p className="text-muted text-xs">{ui.note}</p>
      </div>
    </div>
  );
}
