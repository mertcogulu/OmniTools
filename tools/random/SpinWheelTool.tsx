"use client";

/** Spin wheel picker: a fair draw (crypto.getRandomValues) shown as a spinning wheel. */
import { RotateCw } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { MAX_WHEEL_ENTRIES, sliceColor, spin, wheelEntries, wheelLabel, withoutEntry } from "./wheel";

const SPIN_MS = 4200;
const HISTORY = 10;
const C = 160; // centre of the 320 × 320 drawing
const R = 150;

const point = (deg: number, r = R) => {
  const a = (deg * Math.PI) / 180;
  return `${(C + r * Math.sin(a)).toFixed(2)} ${(C - r * Math.cos(a)).toFixed(2)}`;
};

function fontSize(n: number) {
  return n <= 8 ? 15 : n <= 16 ? 12 : n <= 30 ? 10 : 8;
}

function Wheel({ entries, rotation, duration, label }: { entries: string[]; rotation: number; duration: number; label: string }) {
  const n = entries.length;
  const slice = 360 / Math.max(1, n);
  const size = fontSize(n);
  const maxChars = n <= 8 ? 18 : n <= 16 ? 16 : 14;
  return (
    <svg viewBox="0 0 320 340" className="mx-auto block w-full max-w-sm" role="img" aria-label={label} data-testid="wheel">
      <g transform="translate(0 20)">
        <g style={{ transform: `rotate(${rotation}deg)`, transformOrigin: `${C}px ${C}px`, transition: duration ? `transform ${duration}ms cubic-bezier(0.15, 0.6, 0.1, 1)` : "none" }} data-testid="wheel-disc" data-rotation={rotation}>
          {n === 0 && <circle cx={C} cy={C} r={R} fill="var(--color-surface-2)" stroke="var(--color-border)" />}
          {n === 1 && <circle cx={C} cy={C} r={R} fill={sliceColor(0, 1)} stroke="#0f172a" strokeOpacity={0.25} />}
          {n > 1 &&
            entries.map((_, i) => (
              <path key={i} d={`M ${C} ${C} L ${point(i * slice)} A ${R} ${R} 0 ${slice > 180 ? 1 : 0} 1 ${point((i + 1) * slice)} Z`} fill={sliceColor(i, n)} stroke="#0f172a" strokeOpacity={0.25} />
            ))}
          {n <= 60 &&
            entries.map((e, i) => (
              <text key={i} x={C + R - 12} y={C} transform={`rotate(${(i + 0.5) * slice - 90} ${C} ${C})`} textAnchor="end" dominantBaseline="central" fontSize={size} fill="#0f172a" fontWeight={600}>
                {wheelLabel(e, maxChars)}
              </text>
            ))}
        </g>
        <circle cx={C} cy={C} r={14} fill="#0f172a" />
      </g>
      {/* The pointer, at the top. */}
      <path d={`M ${C - 13} 4 L ${C + 13} 4 L ${C} 34 Z`} fill="var(--color-accent)" stroke="#0f172a" strokeWidth={1.5} />
    </svg>
  );
}

export function SpinWheelTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Messages["tools"]["spin-wheel-picker"]).ui;
  const { common } = useI18n();
  const [text, setText] = useState(ui.sample);
  const [removeWinner, setRemoveWinner] = useState(false);
  const [rotation, setRotation] = useState(0);
  const [duration, setDuration] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [winner, setWinner] = useState<string | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listId = useId();

  const all = useMemo(() => text.split(/\r\n|\r|\n/).filter((l) => l.trim()).length, [text]);
  const entries = useMemo(() => wheelEntries(text), [text]);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  function go() {
    if (spinning || entries.length < 2) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const s = spin(rotation, entries.length);
    const ms = reduce ? 0 : SPIN_MS;
    const name = entries[s.winner]!;
    setWinner(null);
    setSpinning(true);
    setDuration(ms);
    setRotation(s.rotation);
    recordRecent(slug);
    timer.current = setTimeout(() => {
      setSpinning(false);
      setWinner(name);
      setHistory((h) => [name, ...h].slice(0, HISTORY));
      // Settle the angle so later spins start from a small number, with no visible jump.
      setDuration(0);
      setRotation(s.rotation % 360);
      if (removeWinner) setText((t) => withoutEntry(t, s.winner));
    }, ms);
  }

  return (
    <div className="space-y-4">
      <div className="card grid gap-5 p-4 sm:grid-cols-2 sm:p-5">
        <div className="space-y-3">
          <Wheel entries={entries} rotation={rotation} duration={duration} label={format(ui.wheelLabel, { count: entries.length })} />
          <button type="button" className="btn btn-primary w-full" onClick={go} disabled={spinning || entries.length < 2} data-testid="wheel-spin">
            <RotateCw className="size-4" aria-hidden="true" />
            {spinning ? ui.spinning : ui.spin}
          </button>
          <p role="status" aria-live="polite" className="min-h-8 text-center text-xl font-bold" data-testid="wheel-winner">
            {winner !== null && format(ui.winner, { name: winner })}
          </p>
        </div>
        <div className="space-y-3">
          <div>
            <label htmlFor={listId} className="text-sm font-semibold">
              {ui.entriesLabel}
            </label>
            <textarea
              id={listId}
              className="input mt-1 min-h-48 w-full resize-y py-3 text-sm"
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, input.maxChars))}
              placeholder={ui.entriesPlaceholder}
              spellCheck={false}
              disabled={spinning}
              data-testid="wheel-entries"
            />
            <p className="text-muted mt-1 text-xs" data-testid="wheel-count">
              {format(ui.entriesCount, { count: entries.length })}
              {all > MAX_WHEEL_ENTRIES && ` · ${format(ui.tooMany, { max: MAX_WHEEL_ENTRIES })}`}
              {entries.length < 2 && ` · ${ui.tooFew}`}
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={removeWinner} onChange={(e) => setRemoveWinner(e.target.checked)} className="accent-[var(--color-accent)] size-4" data-testid="wheel-remove" />
            {ui.removeWinner}
          </label>
          {history.length > 0 && (
            <div>
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">{ui.history}</h2>
                <button type="button" className="text-accent text-sm underline" onClick={() => setHistory([])}>
                  {ui.clearHistory}
                </button>
              </div>
              <ol className="mt-1 list-decimal space-y-0.5 ps-5 text-sm" data-testid="wheel-history">
                {history.map((h, i) => (
                  <li key={i}>{h}</li>
                ))}
              </ol>
            </div>
          )}
          <p className="text-muted text-xs">{common.randomTool.cryptoNote}</p>
        </div>
      </div>
    </div>
  );
}
