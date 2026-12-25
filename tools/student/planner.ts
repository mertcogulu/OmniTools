/**
 * Date helpers for printable planners and calendars (own code, unit-tested).
 * Dates are plain {y, m, d} values (m is 1–12) handled in UTC, so time zones and
 * daylight-saving changes never shift a day.
 */

export interface Ymd {
  y: number;
  m: number;
  d: number;
}

/** 0 = Sunday … 6 = Saturday, as in Date.getUTCDay(). */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

const utc = (v: Ymd) => new Date(Date.UTC(v.y, v.m - 1, v.d));
const fromDate = (t: Date): Ymd => ({ y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() });

export const toIso = (v: Ymd) => `${String(v.y).padStart(4, "0")}-${String(v.m).padStart(2, "0")}-${String(v.d).padStart(2, "0")}`;

export function parseIso(s: string): Ymd | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const v = { y: +m[1]!, m: +m[2]!, d: +m[3]! };
  return v.m >= 1 && v.m <= 12 && v.d >= 1 && v.d <= daysInMonth(v.y, v.m) ? v : null;
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function addDays(v: Ymd, n: number): Ymd {
  const t = utc(v);
  t.setUTCDate(t.getUTCDate() + n);
  return fromDate(t);
}

export const weekday = (v: Ymd) => utc(v).getUTCDay() as Weekday;

/** The first day of the week containing v. */
export function startOfWeek(v: Ymd, first: Weekday): Ymd {
  return addDays(v, -((weekday(v) - first + 7) % 7));
}

/** ISO 8601 week number (weeks start on Monday; week 1 holds the year's first Thursday). */
export function isoWeek(v: Ymd): number {
  const thursday = addDays(v, 3 - ((weekday(v) + 6) % 7));
  const jan1 = utc({ y: thursday.y, m: 1, d: 1 });
  return 1 + Math.floor((utc(thursday).getTime() - jan1.getTime()) / 86_400_000 / 7);
}

/** Weeks of a month as rows of 7 cells; days outside the month are null. */
export function monthGrid(y: number, m: number, first: Weekday): (Ymd | null)[][] {
  const start = startOfWeek({ y, m, d: 1 }, first);
  const rows: (Ymd | null)[][] = [];
  let day = start;
  do {
    const row: (Ymd | null)[] = [];
    for (let i = 0; i < 7; i++) {
      row.push(day.m === m ? day : null);
      day = addDays(day, 1);
    }
    rows.push(row);
  } while (day.m === m);
  return rows;
}

/** The locale's usual first day of the week: Sunday for en-US-style locales, Monday otherwise. */
export function firstDayFor(locale: string): Weekday {
  try {
    const info = (new Intl.Locale(locale) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } });
    const first = info.getWeekInfo?.().firstDay ?? info.weekInfo?.firstDay;
    if (first) return (first % 7) as Weekday;
  } catch {
    // Fall through to the table below.
  }
  return /^en(-US)?$/i.test(locale) ? 0 : 1;
}

/** Weekday names starting at `first`, in the given width. */
export function weekdayNames(locale: string, first: Weekday, width: "long" | "short" | "narrow"): string[] {
  const f = new Intl.DateTimeFormat(locale, { weekday: width, timeZone: "UTC" });
  // 2023-01-01 was a Sunday.
  return Array.from({ length: 7 }, (_, i) => f.format(utc({ y: 2023, m: 1, d: 1 + ((first + i) % 7) })));
}

export function monthName(locale: string, m: number, width: "long" | "short" = "long"): string {
  return new Intl.DateTimeFormat(locale, { month: width, timeZone: "UTC" }).format(utc({ y: 2023, m, d: 1 }));
}

/** "Month Year" in the locale's own order and grammatical case. */
export function monthTitle(locale: string, y: number, m: number): string {
  return new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(utc({ y, m, d: 1 }));
}

export function formatDay(locale: string, v: Ymd, opts: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(locale, { ...opts, timeZone: "UTC" }).format(utc(v));
}

export function today(now = new Date()): Ymd {
  return { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() };
}

/**
 * Events, one per line: "2026-12-31 New Year's Eve" or "12-31 Birthday" (every year).
 * Returns them keyed by ISO date for the given year, and the lines that couldn't be read.
 */
export function parseEvents(text: string, year: number): { byDate: Map<string, string[]>; bad: number } {
  const byDate = new Map<string, string[]>();
  let bad = 0;
  for (const raw of text.split(/\r?\n/).slice(0, 1000)) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^(?:(\d{4})-)?(\d{1,2})-(\d{1,2})\s+(.+)$/.exec(line);
    const y = m?.[1] ? +m[1] : year;
    const date = m ? parseIso(`${y}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}`) : null;
    if (!m || !date) {
      bad++;
      continue;
    }
    if (date.y !== year) continue;
    const key = toIso(date);
    byDate.set(key, [...(byDate.get(key) ?? []), m[4]!.slice(0, 80)]);
  }
  return { byDate, bad };
}

/** Non-empty trimmed lines, capped in count and length. */
export function lines(text: string, max: number, maxLen = 120): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim().slice(0, maxLen))
    .filter(Boolean)
    .slice(0, max);
}

/** Hour labels from start to end inclusive, in the locale's 12- or 24-hour style. */
export function hourLabels(locale: string, start: number, end: number): string[] {
  const f = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
  const out: string[] = [];
  for (let h = Math.max(0, start); h <= Math.min(23, end); h++) out.push(f.format(new Date(Date.UTC(2023, 0, 1, h))));
  return out;
}

export type Paper = "a4" | "letter";
/** Paper size in millimetres, portrait. */
export const PAPER: Record<Paper, { w: number; h: number }> = { a4: { w: 210, h: 297 }, letter: { w: 215.9, h: 279.4 } };

/** Letter for US/Canada-style English, A4 elsewhere. */
export const defaultPaper = (locale: string): Paper => (/^en(-US|-CA)?$/i.test(locale) ? "letter" : "a4");
