"use client";

/** Random number generator: integers in a range, optionally unique and sorted. */
import { RefreshCw } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import type { Messages } from "@/lib/i18n/messages";
import type { NoInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { randomIntegers } from "./random";
import { ResultBox } from "./ResultBox";

type Separator = "newline" | "comma" | "space";
const SEPARATORS: Record<Separator, string> = { newline: "\n", comma: ", ", space: " " };

export function RandomNumberTool({ slug, input, messages: toolMessages }: ToolUiProps<NoInputSpec>) {
  const ui = (toolMessages as Messages["tools"]["random-number-generator"]).ui;
  const { locale, common } = useI18n();
  const [minText, setMinText] = useState("1");
  const [maxText, setMaxText] = useState("100");
  const [countText, setCountText] = useState("1");
  const [unique, setUnique] = useState(false);
  const [sort, setSort] = useState(false);
  const [separator, setSeparator] = useState<Separator>("newline");
  const [round, setRound] = useState(0);
  const ids = { min: useId(), max: useId(), count: useId() };

  const count = Math.min(input.maxCount, Math.max(1, Math.floor(Number(countText)) || 1));
  const parse = (t: string) => (t.trim() === "" ? NaN : Number(t));
  const min = parse(minText);
  const max = parse(maxText);
  // `round` makes a new draw on request.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const result = useMemo(() => randomIntegers({ min, max, count, unique, sort }), [min, max, count, unique, sort, round]);
  const numbers = "numbers" in result ? result.numbers : [];
  const text = numbers.join(SEPARATORS[separator]);
  const nf = new Intl.NumberFormat(locale);

  const field = (id: string, label: string, value: string, set: (v: string) => void, extra?: object) => (
    <div>
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <input id={id} type="number" inputMode="numeric" step={1} className="input mt-1 w-36" value={value} onChange={(e) => set(e.target.value)} {...extra} />
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-end gap-4">
          {field(ids.min, ui.min, minText, setMinText)}
          {field(ids.max, ui.max, maxText, setMaxText)}
          {field(ids.count, ui.count, countText, setCountText, { min: 1, max: input.maxCount, onBlur: () => setCountText(String(count)) })}
        </div>
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <div className="flex flex-col gap-2">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={unique} onChange={(e) => setUnique(e.target.checked)} className="accent-[var(--color-accent)] size-4" />
              {ui.unique}
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={sort} onChange={(e) => setSort(e.target.checked)} className="accent-[var(--color-accent)] size-4" />
              {ui.sort}
            </label>
          </div>
          <fieldset>
            <legend className="mb-1.5 text-sm font-semibold">{ui.separator}</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {(Object.keys(SEPARATORS) as Separator[]).map((s) => (
                <label key={s} className="flex items-center gap-2 text-sm">
                  <input type="radio" name="number-separator" checked={separator === s} onChange={() => setSeparator(s)} className="accent-[var(--color-accent)] size-4" />
                  {ui.separators[s]}
                </label>
              ))}
            </div>
          </fieldset>
          <button type="button" className="btn btn-primary ml-auto" onClick={() => setRound((r) => r + 1)}>
            <RefreshCw size={18} aria-hidden="true" /> {ui.action}
          </button>
        </div>
        {"error" in result && (
          <p role="alert" className="text-danger text-sm" data-testid="number-error">
            {ui.errors[result.error]}
          </p>
        )}
      </div>

      {count === 1 && numbers.length === 1 && (
        <p className="card py-6 text-center font-mono text-5xl font-bold break-all" data-testid="number-big" aria-live="polite">
          {nf.format(numbers[0])}
        </p>
      )}
      <ResultBox label={ui.outputLabel} text={text} fileName={ui.fileName} rows={Math.min(10, Math.max(2, separator === "newline" ? count : 3))} onUse={() => recordRecent(slug)} testId="number-output" />
      <p className="text-muted text-xs">{common.randomTool.cryptoNote}</p>
    </div>
  );
}
