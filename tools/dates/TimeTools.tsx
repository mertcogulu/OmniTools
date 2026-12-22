"use client";

/** Time zone converter, countdown timer and stopwatch. */
import { Pause, Play, Plus, RotateCcw, Timer, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { ValuesInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { extremes, formatClock, laps, lapsCsv, parseDuration, split } from "./timer";
import { allZones, dayShift, formatOffset, isValidZone, localZone, offsetMinutes, parseWall, utcToWall, wallToInput, wallToUtc, zoneCity } from "./timezone";

type Tools = Messages["tools"];

function useRecentOnce(slug: string, used: boolean) {
  useEffect(() => {
    if (used) recordRecent(slug);
  }, [used, slug]);
}

/** The value of `read()`, refreshed every `ms` while `active`. */
function useClock(active: boolean, ms: number, read: () => number): number {
  const [value, setValue] = useState(read);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setValue(read()), ms);
    return () => clearInterval(t);
    // `read` is a stable module-level function.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, ms]);
  return value;
}
const wallNow = () => Date.now();
const perfNow = () => performance.now();

// ------------------------------------------------------------- time zones

const DEFAULT_TARGETS = ["UTC", "America/New_York", "Europe/London", "Asia/Tokyo"];

function ZoneSelect({ id, value, onChange, zones, at, testId, placeholder }: { id: string; value: string; onChange: (z: string) => void; zones: string[]; at: number; testId: string; placeholder?: string }) {
  const options = useMemo(() => zones.map((z) => ({ z, label: `${z.replace(/_/g, " ")} (${formatOffset(offsetMinutes(z, at))})` })), [zones, at]);
  return (
    <select id={id} className="input mt-1 w-full" value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((o) => (
        <option key={o.z} value={o.z}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function TimeZoneConverterTool({ slug, messages }: ToolUiProps<ValuesInputSpec>) {
  const ui = (messages as Tools["time-zone-converter"]).ui;
  const { locale } = useI18n();
  const zones = useMemo(() => allZones(), []);
  const [from, setFrom] = useState(() => {
    const z = localZone();
    return isValidZone(z) ? z : "UTC";
  });
  const [value, setValue] = useState(() => wallToInput(utcToWall(from, Date.now())));
  const [targets, setTargets] = useState(() => DEFAULT_TARGETS.filter((z) => z !== from));
  const [used, setUsed] = useState(false);
  const [openedAt] = useState(wallNow);
  const ids = { when: useId(), from: useId(), add: useId() };
  useRecentOnce(slug, used);

  const wall = parseWall(value);
  const resolved = wall ? wallToUtc(from, wall) : null;
  const at = resolved?.utc ?? openedAt;
  const fmt = (zone: string) =>
    new Intl.DateTimeFormat(locale, { timeZone: zone, weekday: "short", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const touch = () => setUsed(true);

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor={ids.when} className="block text-sm font-semibold">
              {ui.dateTime}
            </label>
            <div className="mt-1 flex gap-2">
              <input
                id={ids.when}
                type="datetime-local"
                className="input min-w-0 flex-1"
                value={value}
                onChange={(e) => {
                  setValue(e.target.value);
                  touch();
                }}
                data-testid="tz-input"
              />
              <button type="button" className="btn btn-secondary" onClick={() => setValue(wallToInput(utcToWall(from, Date.now())))} data-testid="tz-now">
                {ui.now}
              </button>
            </div>
          </div>
          <div>
            <label htmlFor={ids.from} className="block text-sm font-semibold">
              {ui.from}
            </label>
            <ZoneSelect
              id={ids.from}
              value={from}
              zones={zones}
              at={at}
              testId="tz-from"
              onChange={(z) => {
                setFrom(z);
                setTargets((t) => t.filter((x) => x !== z));
                touch();
              }}
            />
          </div>
        </div>
        {resolved?.kind === "ambiguous" && (
          <p className="text-warning text-sm" data-testid="tz-notice" role="status">
            {format(ui.ambiguous, { first: formatOffset(offsetMinutes(from, resolved.utc)), second: formatOffset(offsetMinutes(from, resolved.later)) })}
          </p>
        )}
        {resolved?.kind === "skipped" && (
          <p className="text-warning text-sm" data-testid="tz-notice" role="status">
            {format(ui.skipped, { minutes: resolved.gapMinutes, time: fmt(from).format(resolved.utc) })}
          </p>
        )}
        {!wall && <p className="text-danger text-sm">{ui.invalid}</p>}
      </div>

      {resolved && wall && (
        <section className="card space-y-3 p-4 sm:p-5" aria-live="polite" aria-labelledby={`${ids.add}-h`}>
          <h2 id={`${ids.add}-h`} className="font-semibold">
            {ui.results}
          </h2>
          <ul className="divide-border divide-y">
            {targets.map((z) => {
              const w = utcToWall(z, resolved.utc);
              const shift = dayShift(wall, w);
              const text = fmt(z).format(resolved.utc);
              return (
                <li key={z} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2" data-testid={`tz-row-${z}`}>
                  <div className="min-w-0 flex-1 basis-48">
                    <p className="font-semibold">{zoneCity(z)}</p>
                    <p className="text-muted text-xs">
                      {z} · {formatOffset(w.offset)}
                    </p>
                  </div>
                  <p className="font-mono font-semibold" data-testid="tz-time">
                    {text}
                    {shift !== 0 && (
                      <span className="text-muted block text-right text-xs font-normal" data-testid="tz-shift">
                        {shift > 0 ? ui.nextDay : ui.previousDay}
                      </span>
                    )}
                  </p>
                  <span className="flex shrink-0 items-center">
                  <CopyButton text={text} />
                  <button
                    type="button"
                    className="btn btn-ghost min-h-9 px-2"
                    onClick={() => {
                      setTargets((t) => t.filter((x) => x !== z));
                      touch();
                    }}
                    aria-label={format(ui.remove, { zone: z })}
                    title={format(ui.remove, { zone: z })}
                  >
                    <X size={16} aria-hidden="true" />
                  </button>
                  </span>
                </li>
              );
            })}
          </ul>
          <div>
            <label htmlFor={ids.add} className="block text-sm font-semibold">
              {ui.add}
            </label>
            <ZoneSelect
              id={ids.add}
              value=""
              zones={zones.filter((z) => z !== from && !targets.includes(z))}
              at={resolved.utc}
              testId="tz-add"
              placeholder={ui.addPlaceholder}
              onChange={(z) => {
                if (z) setTargets((t) => [...t, z]);
                touch();
              }}
            />
          </div>
          <p className="text-muted text-xs">{ui.note}</p>
        </section>
      )}
    </div>
  );
}

// -------------------------------------------------------------- countdown

/** A short beep with Web Audio; silent if audio is unavailable. */
function beep() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [0, 0.35, 0.7].forEach((start) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.2, ctx.currentTime + start);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + 0.25);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + start);
      osc.stop(ctx.currentTime + start + 0.3);
    });
    setTimeout(() => void ctx.close(), 1500);
  } catch {
    // No audio: the on-screen message is enough.
  }
}

type CountdownState = { phase: "idle" } | { phase: "running"; end: number; total: number } | { phase: "paused"; left: number; total: number } | { phase: "done"; total: number };

function NumberField({ label, value, onChange, testId, max }: { label: string; value: string; onChange: (v: string) => void; testId: string; max: number }) {
  const id = useId();
  return (
    <div className="w-24">
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <input id={id} type="number" inputMode="numeric" min={0} max={max} step={1} className="input mt-1 w-full" value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId} />
    </div>
  );
}

export function CountdownTool({ slug, messages }: ToolUiProps<ValuesInputSpec>) {
  const ui = (messages as Tools["countdown-timer"]).ui;
  const { locale, common } = useI18n();
  const [mode, setMode] = useState<"duration" | "date">("duration");
  const [h, setH] = useState("");
  const [m, setM] = useState("5");
  const [s, setS] = useState("");
  const [target, setTarget] = useState(() => wallToInput(utcToWall(localZone(), Date.now() + 86_400_000)));
  const [sound, setSound] = useState(true);
  const [state, setState] = useState<CountdownState>({ phase: "idle" });
  const ids = { mode: useId(), date: useId() };
  const now = useClock(state.phase === "running" || (state.phase === "idle" && mode === "date"), 100, wallNow);
  useRecentOnce(slug, state.phase !== "idle");

  const left = state.phase === "running" ? state.end - now : state.phase === "paused" ? state.left : state.phase === "done" ? 0 : null;

  // Finish once the end is reached (checked on every tick).
  useEffect(() => {
    if (state.phase !== "running") return;
    const wait = Math.max(0, state.end - Date.now());
    const t = setTimeout(() => {
      setState({ phase: "done", total: state.total });
      if (sound) beep();
    }, wait);
    return () => clearTimeout(t);
  }, [state, sound]);

  useEffect(() => {
    if (state.phase === "idle") return;
    const original = document.title;
    const label = state.phase === "done" ? ui.done : formatClock(left ?? 0, { roundUp: true });
    document.title = `${label} · ${original}`;
    return () => {
      document.title = original;
    };
  }, [state.phase, left, ui.done]);

  const duration = parseDuration(h, m, s);
  const targetWall = parseWall(target);
  const targetMs = targetWall ? (wallToUtc(localZone(), targetWall).utc) : null;
  const startError = mode === "duration" ? (duration ? "" : ui.invalidDuration) : targetMs === null ? ui.invalidDate : targetMs <= now ? ui.pastDate : "";

  function start() {
    if (state.phase === "paused") {
      setState({ phase: "running", end: Date.now() + state.left, total: state.total });
      return;
    }
    if (startError) return;
    const end = mode === "duration" ? Date.now() + duration! : targetMs!;
    setState({ phase: "running", end, total: end - Date.now() });
  }

  const p = split(left === null ? (mode === "duration" ? (duration ?? 0) : Math.max(0, (targetMs ?? now) - now)) : left);
  const clock = formatClock((p.hours * 3600 + p.minutes * 60 + p.seconds) * 1000 + p.centis * 10, { roundUp: true, hours: p.days > 0 || p.hours > 0 });
  const progress = state.phase === "idle" || left === null ? 0 : Math.max(0, 1 - left / state.total);
  const editing = state.phase === "idle";

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <fieldset disabled={!editing} className="space-y-3">
          <legend className="sr-only">{ui.mode}</legend>
          <div className="flex flex-wrap gap-4 text-sm" role="radiogroup" aria-label={ui.mode}>
            {(["duration", "date"] as const).map((v) => (
              <label key={v} className="flex min-h-10 items-center gap-2">
                <input type="radio" name={ids.mode} className="size-4 accent-[var(--color-accent)]" checked={mode === v} onChange={() => setMode(v)} data-testid={`cd-mode-${v}`} />
                {ui.modes[v]}
              </label>
            ))}
          </div>
          {mode === "duration" ? (
            <div className="flex flex-wrap gap-3">
              <NumberField label={ui.hours} value={h} onChange={setH} testId="cd-h" max={100} />
              <NumberField label={ui.minutes} value={m} onChange={setM} testId="cd-m" max={59} />
              <NumberField label={ui.seconds} value={s} onChange={setS} testId="cd-s" max={59} />
            </div>
          ) : (
            <div>
              <label htmlFor={ids.date} className="block text-sm font-semibold">
                {ui.until}
              </label>
              <input id={ids.date} type="datetime-local" className="input mt-1" value={target} onChange={(e) => setTarget(e.target.value)} data-testid="cd-date" />
              <p className="text-muted mt-1 text-xs">{format(ui.zoneNote, { zone: localZone() })}</p>
            </div>
          )}
        </fieldset>
        <label className="flex min-h-10 items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={sound} onChange={(e) => setSound(e.target.checked)} data-testid="cd-sound" />
          {ui.sound}
        </label>
      </div>

      <div className="card space-y-4 p-4 text-center sm:p-6">
        <p className="font-mono text-5xl font-bold tabular-nums sm:text-7xl" role="timer" aria-live="off" data-testid="cd-display">
          {clock}
        </p>
        {p.days > 0 && (
          <p className="text-muted text-sm" data-testid="cd-days">
            + {plural(locale, p.days, common.dates.units.days)}
          </p>
        )}
        <div className="bg-surface-2 h-2 overflow-hidden rounded-full" aria-hidden="true">
          <div className="h-full bg-[var(--color-accent)] transition-[width]" style={{ width: `${Math.min(100, progress * 100)}%` }} />
        </div>
        {state.phase === "done" && (
          <p className="text-success text-lg font-semibold" role="alert" data-testid="cd-done">
            {ui.done}
          </p>
        )}
        {editing && startError && <p className="text-danger text-sm">{startError}</p>}
        <div className="flex flex-wrap justify-center gap-2">
          {state.phase === "running" ? (
            <button type="button" className="btn btn-secondary" onClick={() => setState({ phase: "paused", left: Math.max(0, state.end - Date.now()), total: state.total })} data-testid="cd-pause">
              <Pause size={16} aria-hidden="true" /> {ui.pause}
            </button>
          ) : (
            state.phase !== "done" && (
              <button type="button" className="btn btn-primary" onClick={start} disabled={editing && Boolean(startError)} data-testid="cd-start">
                <Play size={16} aria-hidden="true" /> {state.phase === "paused" ? ui.resume : ui.start}
              </button>
            )
          )}
          {!editing && (
            <button type="button" className="btn btn-ghost" onClick={() => setState({ phase: "idle" })} data-testid="cd-reset">
              <RotateCcw size={16} aria-hidden="true" /> {ui.reset}
            </button>
          )}
        </div>
        <p className="text-muted text-xs">{ui.note}</p>
      </div>
    </div>
  );
}

// -------------------------------------------------------------- stopwatch

type Watch = { running: boolean; /** elapsed before the current run */ base: number; /** performance.now() when the current run started */ since: number; totals: number[] };

export function StopwatchTool({ slug, messages }: ToolUiProps<ValuesInputSpec>) {
  const ui = (messages as Tools["stopwatch"]).ui;
  const [w, setW] = useState<Watch>({ running: false, base: 0, since: 0, totals: [] });
  const urlRef = useRef<string | null>(null);
  const nowPerf = useClock(w.running, 37, perfNow);
  useRecentOnce(slug, w.running || w.base > 0);
  useEffect(() => () => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
  }, []);

  const elapsed = w.base + (w.running ? Math.max(0, nowPerf - w.since) : 0);
  const list = laps(w.totals);
  const ex = extremes(list);
  const csv = lapsCsv(list, [ui.columns.lap, ui.columns.lapTime, ui.columns.total]);

  function toggle() {
    setW((s) => (s.running ? { ...s, running: false, base: s.base + performance.now() - s.since } : { ...s, running: true, since: performance.now() }));
  }
  function lap() {
    setW((s) => ({ ...s, totals: [...s.totals, s.base + performance.now() - s.since] }));
  }
  function download() {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = urlRef.current;
    a.download = "laps.csv";
    a.click();
  }

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 text-center sm:p-6">
        <p className="font-mono text-5xl font-bold tabular-nums sm:text-7xl" role="timer" aria-live="off" data-testid="sw-display">
          {formatClock(elapsed, { centis: true })}
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <button type="button" className={`btn ${w.running ? "btn-secondary" : "btn-primary"}`} onClick={toggle} data-testid="sw-toggle">
            {w.running ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />} {w.running ? ui.stop : w.base > 0 ? ui.resume : ui.start}
          </button>
          <button type="button" className="btn btn-secondary" onClick={lap} disabled={!w.running} data-testid="sw-lap">
            <Plus size={16} aria-hidden="true" /> {ui.lap}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => setW({ running: false, base: 0, since: 0, totals: [] })} disabled={w.running || (w.base === 0 && !w.totals.length)} data-testid="sw-reset">
            <RotateCcw size={16} aria-hidden="true" /> {ui.reset}
          </button>
        </div>
        <p className="text-muted text-xs">{ui.note}</p>
      </div>
      {list.length > 0 && (
        <section className="card space-y-3 p-4 sm:p-5" aria-labelledby="sw-laps-h">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="sw-laps-h" className="flex items-center gap-2 font-semibold">
              <Timer size={18} aria-hidden="true" /> {ui.laps}
            </h2>
            <div className="flex gap-1">
              <CopyButton text={csv} label={ui.copyCsv} />
              <button type="button" className="btn btn-ghost min-h-9 px-2 text-sm" onClick={download} data-testid="sw-download">
                {ui.downloadCsv}
              </button>
            </div>
          </div>
          <div className="max-h-96 overflow-auto" tabIndex={0} role="region" aria-labelledby="sw-laps-h">
            <table className="w-full text-sm" data-testid="sw-laps">
              <thead className="bg-surface-2 sticky top-0">
                <tr>
                  <th scope="col" className="px-3 py-2 text-left font-semibold">
                    {ui.columns.lap}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold">
                    {ui.columns.lapTime}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold">
                    {ui.columns.total}
                  </th>
                </tr>
              </thead>
              <tbody className="font-mono tabular-nums">
                {[...list].reverse().map((l) => {
                  const i = l.n - 1;
                  const mark = ex?.best === i ? ui.best : ex?.worst === i ? ui.worst : "";
                  return (
                    <tr key={l.n} className="border-border border-t" data-testid="sw-lap-row">
                      <td className="px-3 py-1.5">
                        {l.n}
                        {mark && <span className={`ms-2 font-sans text-xs font-semibold ${ex?.best === i ? "text-success" : "text-danger"}`}>{mark}</span>}
                      </td>
                      <td className="px-3 py-1.5 text-right">{formatClock(l.lap, { centis: true })}</td>
                      <td className="px-3 py-1.5 text-right">{formatClock(l.total, { centis: true })}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
