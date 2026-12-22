/**
 * Time zone conversion on the browser's own IANA time zone data (Intl).
 * A wall-clock time in a zone can be skipped (spring-forward gap) or happen
 * twice (fall-back overlap); both cases are reported, never hidden.
 */

const MIN = 60_000;
const DAY = 86_400_000;

const partsFormatters = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(zone: string): Intl.DateTimeFormat {
  let f = partsFormatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", era: "short" });
    partsFormatters.set(zone, f);
  }
  return f;
}

export function isValidZone(zone: string): boolean {
  try {
    partsFormatter(zone);
    return true;
  } catch {
    return false;
  }
}

/** The zone's UTC offset in minutes at an instant (e.g. +180 for Istanbul). */
export function offsetMinutes(zone: string, utcMs: number): number {
  const p: Record<string, string> = {};
  for (const { type, value } of partsFormatter(zone).formatToParts(new Date(utcMs))) p[type] = value;
  let year = Number(p.year);
  if (p.era === "BC" || p.era === "B") year = 1 - year;
  const local = Date.UTC(year, Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  const truncated = utcMs - (((utcMs % 1000) + 1000) % 1000);
  return Math.round((local - truncated) / MIN);
}

export interface WallTime {
  y: number;
  m: number;
  d: number;
  h: number;
  min: number;
}

export type Resolved =
  | { kind: "exact"; utc: number }
  /** The time happens twice; `utc` is the first (earlier) one, `later` the second. */
  | { kind: "ambiguous"; utc: number; later: number }
  /** The time is skipped by a clock change; `utc` is the moment it would be, moved forward by the gap. */
  | { kind: "skipped"; utc: number; gapMinutes: number };

function wallMs({ y, m, d, h, min }: WallTime): number {
  const t = new Date(Date.UTC(2000, m - 1, d, h, min));
  t.setUTCFullYear(y);
  return t.getTime();
}

/** The instant(s) at which a zone's clocks show a wall-clock time. */
export function wallToUtc(zone: string, wall: WallTime): Resolved {
  const w = wallMs(wall);
  const before = offsetMinutes(zone, w - DAY);
  const after = offsetMinutes(zone, w + DAY);
  const candidates = [...new Set([w - before * MIN, w - after * MIN])].filter((c) => offsetMinutes(zone, c) * MIN === w - c).sort((a, b) => a - b);
  if (candidates.length === 2) return { kind: "ambiguous", utc: candidates[0], later: candidates[1] };
  if (candidates.length === 1) return { kind: "exact", utc: candidates[0] };
  // In a gap: the clocks jump from `before` to `after`; read the time with the old offset.
  return { kind: "skipped", utc: w - before * MIN, gapMinutes: after - before };
}

/** "UTC+03:00", "UTC−05:00", "UTC+05:45". */
export function formatOffset(minutes: number): string {
  const sign = minutes < 0 ? "−" : "+";
  const a = Math.abs(minutes);
  return `UTC${sign}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
}

/** Wall-clock parts of an instant in a zone. */
export function utcToWall(zone: string, utcMs: number): WallTime & { offset: number } {
  const offset = offsetMinutes(zone, utcMs);
  const t = new Date(utcMs + offset * MIN);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), h: t.getUTCHours(), min: t.getUTCMinutes(), offset };
}

/** Calendar-day difference between the wall dates of two zones at the same instant (−1, 0, +1). */
export function dayShift(from: WallTime, to: WallTime): number {
  return Math.round((Date.UTC(to.y, to.m - 1, to.d) - Date.UTC(from.y, from.m - 1, from.d)) / DAY);
}

/** Parses the value of an <input type="datetime-local">: "2026-03-29T02:30". */
export function parseWall(value: string): WallTime | null {
  const m = /^(\d{4,6})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!m) return null;
  const [y, mo, d, h, min] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || min > 59) return null;
  return { y, m: mo, d, h, min };
}

export const wallToInput = ({ y, m, d, h, min }: WallTime) =>
  `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;

/** All IANA zones the browser knows, plus UTC first. */
export function allZones(): string[] {
  const list = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  return ["UTC", ...list.filter((z) => z !== "UTC")];
}

export function localZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/** "Europe/Istanbul" → "Istanbul (Europe)"-style label pieces for display and search. */
export function zoneCity(zone: string): string {
  const parts = zone.split("/");
  return parts[parts.length - 1].replace(/_/g, " ");
}
