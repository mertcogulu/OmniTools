/**
 * Calendar-date maths. Dates are plain days ("2026-12-22"), counted as days
 * since 1970-01-01 in UTC, so time zones and daylight saving can never shift
 * a result by a day. Gregorian calendar throughout (proleptic before 1582).
 */
export interface YMD {
  y: number;
  m: number; // 1–12
  d: number;
}

const DAY = 86_400_000;

export function parseISODate(s: string): YMD | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const date = { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
  return date.m >= 1 && date.m <= 12 && date.d >= 1 && date.d <= daysInMonth(date.y, date.m) ? date : null;
}

export const toISO = ({ y, m, d }: YMD) => `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** Day number: days since 1970-01-01. */
export function dayNumber({ y, m, d }: YMD): number {
  const t = new Date(0);
  t.setUTCFullYear(y, m - 1, d);
  return Math.round(t.getTime() / DAY);
}

export function fromDayNumber(n: number): YMD {
  const t = new Date(n * DAY);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

export const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
export const daysInMonth = (y: number, m: number) => [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];

/** 0 = Sunday … 6 = Saturday. */
export const weekday = (date: YMD) => (((dayNumber(date) + 4) % 7) + 7) % 7;

/** Add years and months, keeping the day but clamping to the month's end (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(date: YMD, months: number): YMD {
  const total = date.y * 12 + (date.m - 1) + months;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1 + (total % 12 < 0 ? 12 : 0);
  return { y, m, d: Math.min(date.d, daysInMonth(y, m)) };
}

export const addDays = (date: YMD, days: number) => fromDayNumber(dayNumber(date) + days);

export function addPeriod(date: YMD, amount: number, unit: "days" | "weeks" | "months" | "years"): YMD {
  if (unit === "days") return addDays(date, amount);
  if (unit === "weeks") return addDays(date, amount * 7);
  return addMonths(date, unit === "years" ? amount * 12 : amount);
}

/**
 * Whole years, months and days from `from` to `to` (to >= from), counted the
 * way people count ages: add whole months while they fit, then the days.
 * A birthday on 29 February is reached on 28 February in common years.
 */
export function diffYMD(from: YMD, to: YMD): { years: number; months: number; days: number } {
  let months = (to.y - from.y) * 12 + (to.m - from.m);
  if (dayNumber(addMonths(from, months)) > dayNumber(to)) months--;
  const days = dayNumber(to) - dayNumber(addMonths(from, months));
  return { years: Math.floor(months / 12), months: months % 12, days };
}

export function age(birth: YMD, on: YMD) {
  const exact = diffYMD(birth, on);
  const totalDays = dayNumber(on) - dayNumber(birth);
  let next = addMonths(birth, (exact.years + 1) * 12);
  if (exact.months === 0 && exact.days === 0) next = on;
  return { ...exact, totalDays, totalWeeks: Math.floor(totalDays / 7), totalMonths: exact.years * 12 + exact.months, daysToBirthday: dayNumber(next) - dayNumber(on), bornOn: weekday(birth) };
}

export type Weekend = "sat-sun" | "fri-sat" | "sun";
const WEEKEND: Record<Weekend, number[]> = { "sat-sun": [6, 0], "fri-sat": [5, 6], sun: [0] };
export const isWorkday = (date: YMD, weekend: Weekend, holidays: Set<number>) => !WEEKEND[weekend].includes(weekday(date)) && !holidays.has(dayNumber(date));

/** Workdays from `from` to `to`, both included, in either order (negative when to < from). */
export function countWorkdays(from: YMD, to: YMD, weekend: Weekend, holidays: Set<number>): number {
  const a = dayNumber(from);
  const b = dayNumber(to);
  const [lo, hi] = a <= b ? [a, b] : [b, a];
  const offDays = WEEKEND[weekend];
  const weeks = Math.floor((hi - lo + 1) / 7);
  let count = weeks * (7 - offDays.length);
  for (let n = lo + weeks * 7; n <= hi; n++) if (!offDays.includes((((n + 4) % 7) + 7) % 7)) count++;
  for (const h of holidays) if (h >= lo && h <= hi && !offDays.includes((((h + 4) % 7) + 7) % 7)) count--;
  return a <= b ? count : -count;
}

/** The date `n` workdays after (or before, if negative) `from`; `from` itself is not counted. */
export function addWorkdays(from: YMD, n: number, weekend: Weekend, holidays: Set<number>): YMD {
  let day = dayNumber(from);
  const step = n < 0 ? -1 : 1;
  for (let left = Math.abs(n); left > 0; ) {
    day += step;
    if (isWorkday(fromDayNumber(day), weekend, holidays)) left--;
  }
  return fromDayNumber(day);
}

/** Holiday dates typed one per line (or separated by commas) as YYYY-MM-DD. */
export function parseHolidays(text: string): { days: Set<number>; bad: string[] } {
  const days = new Set<number>();
  const bad: string[] = [];
  for (const part of text.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean)) {
    const d = parseISODate(part);
    if (d) days.add(dayNumber(d));
    else bad.push(part);
  }
  return { days, bad };
}

/** A long, localized date, e.g. "Tuesday, 22 December 2026". */
export const formatDate = (date: YMD, locale: string) =>
  new Intl.DateTimeFormat(locale, { dateStyle: "full", timeZone: "UTC" }).format(new Date(dayNumber(date) * DAY));

export const weekdayName = (day: number, locale: string) => new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(new Date((day + 3) * DAY));

/** Today in the user's own time zone. */
export function today(): YMD {
  const now = new Date();
  return { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() };
}
