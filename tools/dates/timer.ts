/** Duration formatting and lap math for the countdown timer and the stopwatch. */

export interface Parts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  /** Hundredths of a second. */
  centis: number;
}

/** Splits a non-negative duration; negative input counts as zero. */
export function split(ms: number): Parts {
  const t = Math.max(0, Math.floor(ms / 10));
  return {
    days: Math.floor(t / 8_640_000),
    hours: Math.floor(t / 360_000) % 24,
    minutes: Math.floor(t / 6_000) % 60,
    seconds: Math.floor(t / 100) % 60,
    centis: t % 100,
  };
}

const two = (n: number) => String(n).padStart(2, "0");

/**
 * "1:02:03.45" style. Hours appear only when needed (or `hours` is set); days are folded into
 * hours. A countdown rounds up so it shows 0:01 until the last second ends.
 */
export function formatClock(ms: number, { centis = false, hours = false, roundUp = false } = {}): string {
  const value = roundUp && !centis ? Math.ceil(Math.max(0, ms) / 1000) * 1000 : ms;
  const p = split(value);
  const h = p.days * 24 + p.hours;
  const main = h > 0 || hours ? `${h}:${two(p.minutes)}:${two(p.seconds)}` : `${two(p.minutes)}:${two(p.seconds)}`;
  return centis ? `${main}.${two(p.centis)}` : main;
}

export interface Lap {
  n: number;
  /** Time of this lap alone. */
  lap: number;
  /** Total elapsed time when the lap was recorded. */
  total: number;
}

/** Laps from the elapsed totals at which "Lap" was pressed. */
export function laps(totals: number[]): Lap[] {
  return totals.map((total, i) => ({ n: i + 1, lap: total - (i ? totals[i - 1] : 0), total }));
}

/** Indexes of the fastest and slowest laps; only marked when there are at least two laps and they differ. */
export function extremes(list: Lap[]): { best: number; worst: number } | null {
  if (list.length < 2) return null;
  let best = 0;
  let worst = 0;
  list.forEach((l, i) => {
    if (l.lap < list[best].lap) best = i;
    if (l.lap > list[worst].lap) worst = i;
  });
  return list[best].lap === list[worst].lap ? null : { best, worst };
}

/** Laps as CSV text (lap, lap time, total), times as h:mm:ss.cc. */
export function lapsCsv(list: Lap[], header: [string, string, string]): string {
  const rows = list.map((l) => [l.n, formatClock(l.lap, { centis: true, hours: true }), formatClock(l.total, { centis: true, hours: true })].join(","));
  return [header.join(","), ...rows].join("\n") + "\n";
}

/** Parses "h:m:s", "m:s" or plain seconds into milliseconds; null if invalid or zero. */
export function parseDuration(h: string, m: string, s: string): number | null {
  const vals = [h, m, s].map((v) => (v.trim() === "" ? 0 : Number(v)));
  if (vals.some((v) => !Number.isFinite(v) || v < 0 || !Number.isInteger(v))) return null;
  const ms = ((vals[0] * 60 + vals[1]) * 60 + vals[2]) * 1000;
  return ms > 0 && ms <= 100 * 3_600_000 ? ms : null;
}

export type PomodoroPhase = "focus" | "short" | "long";

/**
 * What follows a finished phase. A finished focus session counts towards the cycle; every
 * `longEvery`-th one is followed by a long break, the others by a short break.
 */
export function nextPomodoro(phase: PomodoroPhase, completed: number, longEvery: number): { phase: PomodoroPhase; completed: number } {
  if (phase !== "focus") return { phase: "focus", completed };
  const done = completed + 1;
  return { phase: longEvery > 0 && done % longEvery === 0 ? "long" : "short", completed: done };
}

/** Reads a whole number of minutes between 1 and 180; null if it isn't one. */
export function parseMinutes(s: string): number | null {
  const t = s.trim();
  if (!/^\d{1,3}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= 180 ? n : null;
}
