"use client";

/** Dice roller and coin flip: fair results from crypto.getRandomValues, with a short in-page history. */
import { Coins, Dices } from "lucide-react";
import { useId, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { NoInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { DICE_SIDES, diceRange, flipCoins, MAX_DICE, MAX_FLIPS, rollDice, type FlipStats } from "./random";

const HISTORY = 10;

function clampInt(text: string, min: number, max: number, fallback: number) {
  const n = Math.floor(Number(text));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

interface Roll {
  count: number;
  sides: number;
  modifier: number;
  values: number[];
  total: number;
}

const notation = (r: Pick<Roll, "count" | "sides" | "modifier">) => `${r.count}d${r.sides}${r.modifier > 0 ? `+${r.modifier}` : r.modifier < 0 ? `−${-r.modifier}` : ""}`;

export function DiceRollerTool({ slug, messages: toolMessages }: ToolUiProps<NoInputSpec>) {
  const ui = (toolMessages as Messages["tools"]["dice-roller"]).ui;
  const { locale, common } = useI18n();
  const [countText, setCountText] = useState("2");
  const [sides, setSides] = useState<number>(6);
  const [customText, setCustomText] = useState("30");
  const [custom, setCustom] = useState(false);
  const [modText, setModText] = useState("0");
  const [history, setHistory] = useState<Roll[]>([]);
  const ids = { count: useId(), sides: useId(), custom: useId(), mod: useId() };
  const count = clampInt(countText, 1, MAX_DICE, 1);
  const faces = custom ? clampInt(customText, 2, 1000, 6) : sides;
  const modifier = clampInt(modText, -1000, 1000, 0);
  const range = diceRange(count, faces, modifier);
  const nf = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const last = history[0];

  function roll() {
    setCountText(String(count));
    setModText(String(modifier));
    if (custom) setCustomText(String(faces));
    const values = rollDice(count, faces);
    setHistory((h) => [{ count, sides: faces, modifier, values, total: values.reduce((s, v) => s + v, 0) + modifier }, ...h].slice(0, HISTORY));
    recordRecent(slug);
  }

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label htmlFor={ids.count} className="block text-sm font-semibold">
              {ui.count}
            </label>
            <input id={ids.count} type="number" inputMode="numeric" min={1} max={MAX_DICE} className="input mt-1 w-24" value={countText} onChange={(e) => setCountText(e.target.value)} onBlur={() => setCountText(String(count))} data-testid="dice-count" />
          </div>
          <div>
            <label htmlFor={ids.sides} className="block text-sm font-semibold">
              {ui.sides}
            </label>
            <select
              id={ids.sides}
              className="input mt-1"
              value={custom ? "custom" : String(sides)}
              onChange={(e) => {
                if (e.target.value === "custom") setCustom(true);
                else {
                  setCustom(false);
                  setSides(Number(e.target.value));
                }
              }}
              data-testid="dice-sides"
            >
              {DICE_SIDES.map((s) => (
                <option key={s} value={s}>
                  d{s}
                </option>
              ))}
              <option value="custom">{ui.custom}</option>
            </select>
          </div>
          {custom && (
            <div>
              <label htmlFor={ids.custom} className="block text-sm font-semibold">
                {ui.customSides}
              </label>
              <input id={ids.custom} type="number" inputMode="numeric" min={2} max={1000} className="input mt-1 w-24" value={customText} onChange={(e) => setCustomText(e.target.value)} onBlur={() => setCustomText(String(faces))} data-testid="dice-custom" />
            </div>
          )}
          <div>
            <label htmlFor={ids.mod} className="block text-sm font-semibold">
              {ui.modifier}
            </label>
            <input id={ids.mod} type="number" inputMode="numeric" min={-1000} max={1000} className="input mt-1 w-24" value={modText} onChange={(e) => setModText(e.target.value)} onBlur={() => setModText(String(modifier))} data-testid="dice-mod" />
          </div>
          <button type="button" className="btn btn-primary ml-auto" onClick={roll} data-testid="dice-roll">
            <Dices size={18} aria-hidden="true" /> {format(ui.roll, { dice: notation({ count, sides: faces, modifier }) })}
          </button>
        </div>
        <p className="text-muted text-xs">{format(ui.range, { min: nf.format(range.min), max: nf.format(range.max), mean: nf.format(range.mean) })}</p>
      </div>

      {last && (
        <div className="card space-y-4 p-4 text-center sm:p-5" aria-live="polite">
          <p className="text-muted text-sm">{notation(last)}</p>
          <p className="text-5xl font-bold" data-testid="dice-total">
            {last.total.toLocaleString(locale)}
          </p>
          {(last.count > 1 || last.modifier !== 0) && (
            <ul className="flex flex-wrap justify-center gap-2" aria-label={ui.dice} data-testid="dice-values">
              {last.values.map((v, i) => (
                <li key={i} className="border-border-strong bg-surface-2 flex size-11 items-center justify-center rounded-lg border font-mono font-semibold">
                  {v}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {history.length > 1 && (
        <div className="card p-4 sm:p-5">
          <h2 className="mb-2 text-sm font-semibold">{ui.history}</h2>
          <ol className="divide-border divide-y text-sm" data-testid="dice-history">
            {history.slice(1).map((r, i) => (
              <li key={i} className="flex justify-between gap-3 py-1.5">
                <span className="text-muted">{notation(r)}</span>
                <span className="font-mono">
                  {r.values.length > 1 && <span className="text-muted me-2">[{r.values.join(", ")}]</span>}
                  <strong>{r.total}</strong>
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
      <p className="text-muted text-xs">{common.randomTool.cryptoNote}</p>
    </div>
  );
}

export function CoinFlipTool({ slug, messages: toolMessages }: ToolUiProps<NoInputSpec>) {
  const ui = (toolMessages as Messages["tools"]["coin-flip-simulator"]).ui;
  const { locale, common } = useI18n();
  const [nText, setNText] = useState("1");
  const [result, setResult] = useState<FlipStats | null>(null);
  const [flipId, setFlipId] = useState(0);
  const nId = useId();
  const n = clampInt(nText, 1, MAX_FLIPS, 1);
  const pct = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
  const nf = new Intl.NumberFormat(locale);

  function flip() {
    setNText(String(n));
    setResult(flipCoins(n));
    setFlipId((x) => x + 1);
    recordRecent(slug);
  }

  const single = result && result.flips.length === 1;

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-end gap-4 p-4 sm:p-5">
        <div>
          <label htmlFor={nId} className="block text-sm font-semibold">
            {ui.count}
          </label>
          <input id={nId} type="number" inputMode="numeric" min={1} max={MAX_FLIPS} className="input mt-1 w-28" value={nText} onChange={(e) => setNText(e.target.value)} onBlur={() => setNText(String(n))} data-testid="coin-count" />
        </div>
        <button type="button" className="btn btn-primary ml-auto" onClick={flip} data-testid="coin-flip">
          <Coins size={18} aria-hidden="true" /> {n === 1 ? ui.flipOne : format(ui.flipMany, { n: nf.format(n) })}
        </button>
      </div>

      {result && (
        <div className="card space-y-4 p-4 text-center sm:p-5" aria-live="polite">
          {single ? (
            <div key={flipId} className="mx-auto flex size-36 items-center justify-center rounded-full border-4 border-[var(--color-warning)] bg-[var(--color-warning-soft)] motion-safe:animate-[spin_0.5s_ease-out_1]" data-testid="coin-result">
              <span className="text-2xl font-bold">{result.flips[0] ? ui.heads : ui.tails}</span>
            </div>
          ) : (
            <>
              <dl className="grid grid-cols-2 gap-3" data-testid="coin-stats">
                {(
                  [
                    [ui.heads, result.heads, result.longestHeads],
                    [ui.tails, result.tails, result.longestTails],
                  ] as const
                ).map(([label, count, streak]) => (
                  <div key={label} className="bg-surface-2 rounded-lg p-3">
                    <dt className="text-muted text-sm">{label}</dt>
                    <dd className="text-3xl font-bold">{nf.format(count)}</dd>
                    <dd className="text-sm">{pct.format(count / result.flips.length)}</dd>
                    <dd className="text-muted mt-1 text-xs">{plural(locale, streak, ui.longestRun)}</dd>
                  </div>
                ))}
              </dl>
              {result.flips.length <= 200 && (
                <p className="font-mono text-sm tracking-wider break-all" aria-label={ui.sequence} data-testid="coin-sequence">
                  {result.flips.map((f) => (f ? ui.headsShort : ui.tailsShort)).join("")}
                </p>
              )}
              <p className="text-muted text-xs">{ui.expectation}</p>
            </>
          )}
        </div>
      )}
      <p className="text-muted text-xs">{common.randomTool.cryptoNote}</p>
    </div>
  );
}
