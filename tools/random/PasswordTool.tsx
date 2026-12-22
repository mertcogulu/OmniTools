"use client";

/** Password generator: length, character sets, several at once, with an entropy meter. */
import { RefreshCw } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { NoInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { generatePassword, passwordEntropy, strengthOf, type PasswordSet } from "./random";
import { ResultBox } from "./ResultBox";

const MIN_LENGTH = 4;
const MAX_LENGTH = 128;
const SETS: PasswordSet[] = ["lower", "upper", "digits", "symbols"];
const METER = { weak: ["bg-danger", "text-danger", 25], fair: ["bg-warning", "text-warning", 50], strong: ["bg-success", "text-success", 75], veryStrong: ["bg-success", "text-success", 100] } as const;

const clampInt = (text: string, min: number, max: number, fallback: number) => Math.min(max, Math.max(min, Math.floor(Number(text)) || fallback));

export function PasswordTool({ slug, input, messages: toolMessages }: ToolUiProps<NoInputSpec>) {
  const ui = (toolMessages as Messages["tools"]["password-generator"]).ui;
  const { locale, common } = useI18n();
  const [lengthText, setLengthText] = useState("20");
  const [countText, setCountText] = useState("1");
  const [sets, setSets] = useState<PasswordSet[]>(SETS);
  const [excludeAmbiguous, setExcludeAmbiguous] = useState(false);
  const [round, setRound] = useState(0);
  const lengthId = useId();
  const countId = useId();

  const length = clampInt(lengthText, MIN_LENGTH, MAX_LENGTH, 20);
  const count = clampInt(countText, 1, input.maxCount, 1);
  const options = { length, sets, excludeAmbiguous };
  // `round` makes a new batch on request.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const passwords = useMemo(() => Array.from({ length: sets.length ? count : 0 }, () => generatePassword(options)), [length, count, sets, excludeAmbiguous, round]);
  const bits = passwordEntropy(options);
  const strength = strengthOf(bits);
  const [bar, tone, width] = METER[strength];

  function toggle(set: PasswordSet, on: boolean) {
    setSets((s) => (on ? SETS.filter((x) => x === set || s.includes(x)) : s.filter((x) => x !== set)));
  }

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <div>
          <div className="flex items-center justify-between gap-3">
            <label htmlFor={lengthId} className="text-sm font-semibold">
              {ui.length}
            </label>
            <input
              type="number"
              inputMode="numeric"
              min={MIN_LENGTH}
              max={MAX_LENGTH}
              className="input w-24"
              aria-label={ui.length}
              value={lengthText}
              onChange={(e) => setLengthText(e.target.value)}
              onBlur={() => setLengthText(String(length))}
            />
          </div>
          <input id={lengthId} type="range" min={MIN_LENGTH} max={MAX_LENGTH} value={length} onChange={(e) => setLengthText(e.target.value)} className="mt-2 w-full accent-[var(--color-accent)]" />
        </div>
        <fieldset>
          <legend className="mb-1.5 text-sm font-semibold">{ui.include}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {SETS.map((set) => (
              <label key={set} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={sets.includes(set)} onChange={(e) => toggle(set, e.target.checked)} className="accent-[var(--color-accent)] size-4" />
                {ui.sets[set]}
              </label>
            ))}
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" checked={excludeAmbiguous} onChange={(e) => setExcludeAmbiguous(e.target.checked)} className="accent-[var(--color-accent)] size-4" />
              {ui.excludeAmbiguous}
            </label>
          </div>
        </fieldset>
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label htmlFor={countId} className="text-sm font-semibold">
              {ui.count}
            </label>
            <input id={countId} type="number" inputMode="numeric" min={1} max={input.maxCount} className="input mt-1 w-24" value={countText} onChange={(e) => setCountText(e.target.value)} onBlur={() => setCountText(String(count))} />
          </div>
          <button type="button" className="btn btn-primary ml-auto" onClick={() => setRound((r) => r + 1)} disabled={!sets.length}>
            <RefreshCw size={18} aria-hidden="true" /> {ui.action}
          </button>
        </div>
        {!sets.length && (
          <p role="alert" className="text-danger text-sm">
            {ui.noSets}
          </p>
        )}
      </div>

      {sets.length > 0 && (
        <div className="card space-y-2 p-4" data-testid="password-strength">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
            <span className={`font-semibold ${tone}`}>{ui.strength[strength]}</span>
            <span className="text-muted">{format(ui.entropy, { bits: new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(bits) })}</span>
          </div>
          <div className="bg-surface-2 h-2 overflow-hidden rounded-full" aria-hidden="true">
            <div className={`h-full ${bar}`} style={{ width: `${width}%` }} />
          </div>
          <p className="text-muted text-xs">{ui.entropyNote}</p>
        </div>
      )}

      <ResultBox label={count > 1 ? ui.outputMany : ui.outputOne} text={passwords.join("\n")} fileName={ui.fileName} rows={Math.min(12, Math.max(2, count))} onUse={() => recordRecent(slug)} testId="password-output" />
      <p className="text-muted text-xs">{common.randomTool.cryptoNote}</p>
    </div>
  );
}
