/**
 * Study schedule and reading plan (unit-tested). Dates are calendar days (Ymd); times are minutes
 * after midnight, local, written to iCalendar as floating times so they stay at that hour anywhere.
 */
import { escapeText, fold } from "@/tools/dates/ics";
import { addDays, toIso, weekday, type Ymd } from "./planner";

const dayNumber = (v: Ymd) => Date.UTC(v.y, v.m - 1, v.d) / 86_400_000;
export const daysBetween = (a: Ymd, b: Ymd) => dayNumber(b) - dayNumber(a);

/* ---------- study schedule ---------- */

export interface Subject {
  name: string;
  /** Study hours this subject needs. */
  hours: number;
  /** Exam or deadline; study for it ends the day before. Null: by the end of the plan. */
  due: Ymd | null;
}

export interface StudyOptions {
  start: Ymd;
  /** Last day of the plan when no subject has a date (inclusive). */
  end: Ymd;
  /** Study minutes available on each weekday, Sunday first. */
  minutesByWeekday: number[];
  /** Session length in minutes. */
  session: number;
  /** Break after each session, minutes (used for clock times). */
  breakMinutes: number;
  /** First session starts at this time, minutes after midnight. */
  startTime: number;
  /** One extra review session on the day before each exam. */
  review: boolean;
}

export interface Session {
  subject: number;
  minutes: number;
  /** Minutes after midnight. */
  start: number;
  review: boolean;
}

export interface StudyDay {
  date: Ymd;
  sessions: Session[];
}

export interface StudyPlan {
  days: StudyDay[];
  /** Minutes planned per subject (reviews not counted). */
  planned: number[];
  /** Minutes that didn't fit before the subject's date. */
  missing: number[];
}

/** At most this many days are planned. */
export const MAX_PLAN_DAYS = 366;
/** A session shorter than this isn't worth starting. */
const MIN_SESSION = 15;

/** Sessions that fit in a day's minutes: whole sessions, then a shorter one if at least 15 minutes. */
function slotsFor(minutes: number, session: number): number[] {
  const out: number[] = [];
  let left = minutes;
  while (left >= session) {
    out.push(session);
    left -= session;
  }
  if (left >= MIN_SESSION) out.push(left);
  return out;
}

/**
 * Spreads each subject's hours over the days before its date. Each session goes to the subject
 * with the least time to spare (remaining work over study time left before its date), with a nudge
 * away from repeating the previous subject on the same day.
 */
export function planStudy(subjects: Subject[], o: StudyOptions): StudyPlan {
  const lastDay = (s: Subject) => (s.due ? addDays(s.due, -1) : o.end);
  const end = subjects.reduce((e, s) => (daysBetween(e, lastDay(s)) > 0 ? lastDay(s) : e), o.end);
  const count = Math.max(0, Math.min(MAX_PLAN_DAYS, daysBetween(o.start, end) + 1));
  const dates = Array.from({ length: count }, (_, i) => addDays(o.start, i));
  const slots = dates.map((d) => slotsFor(Math.max(0, o.minutesByWeekday[weekday(d)] ?? 0), o.session));
  // Study minutes from day i to the end, to measure each subject's time left.
  const after = new Array<number>(count + 1).fill(0);
  for (let i = count - 1; i >= 0; i--) after[i] = after[i + 1]! + slots[i]!.reduce((a, b) => a + b, 0);
  const lastIndex = subjects.map((s) => Math.min(count - 1, daysBetween(o.start, lastDay(s))));
  const remaining = subjects.map((s) => Math.round(Math.max(0, s.hours) * 60));
  const planned = subjects.map(() => 0);
  const days: StudyDay[] = [];

  for (let i = 0; i < count; i++) {
    const date = dates[i]!;
    const daySlots = [...slots[i]!];
    const sessions: Session[] = [];
    let clock = o.startTime;
    const place = (subject: number, minutes: number, review: boolean) => {
      sessions.push({ subject, minutes, start: clock, review });
      clock += minutes + o.breakMinutes;
    };
    // Review first, on the day before an exam.
    if (o.review) {
      subjects.forEach((s, k) => {
        if (s.due && lastIndex[k] === i && daySlots.length) place(k, daySlots.shift()!, true);
      });
    }
    let todayLeft = daySlots.reduce((a, b) => a + b, 0);
    for (const minutes of daySlots) {
      let best = -1;
      let bestScore = 0;
      for (let k = 0; k < subjects.length; k++) {
        if (remaining[k]! <= 0 || lastIndex[k]! < i) continue;
        // Study time from this session to the subject's last day.
        const left = todayLeft + after[i + 1]! - after[lastIndex[k]! + 1]!;
        let score = remaining[k]! / Math.max(1, left);
        const prev = sessions[sessions.length - 1];
        if (prev && prev.subject === k && !prev.review) score *= 0.7;
        if (score > bestScore) {
          bestScore = score;
          best = k;
        }
      }
      todayLeft -= minutes;
      if (best < 0) break;
      const used = Math.min(minutes, remaining[best]!);
      remaining[best] = Math.max(0, remaining[best]! - used);
      planned[best]! += used;
      place(best, used, false);
    }
    days.push({ date, sessions });
  }
  return { days, planned, missing: remaining };
}

const two = (n: number) => String(n).padStart(2, "0");
export const clockText = (minutes: number) => `${two(Math.floor(minutes / 60) % 24)}:${two(minutes % 60)}`;

/** The plan as an iCalendar file: one event per session, at local (floating) times. */
export function studyIcs(plan: StudyPlan, subjects: Subject[], o: { reviewLabel: string; stamp: Date; uid: string }): string {
  const stamp = o.stamp.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Tulyra//Study schedule maker//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  let n = 0;
  for (const day of plan.days) {
    for (const s of day.sessions) {
      const at = (minutes: number) => {
        const d = addDays(day.date, Math.floor(minutes / 1440));
        const m = minutes % 1440;
        return `${toIso(d).replace(/-/g, "")}T${two(Math.floor(m / 60))}${two(m % 60)}00`;
      };
      const name = subjects[s.subject]!.name;
      lines.push("BEGIN:VEVENT", `UID:${o.uid}-${++n}@tulyra`, `DTSTAMP:${stamp}`, `DTSTART:${at(s.start)}`, `DTEND:${at(s.start + s.minutes)}`, `SUMMARY:${escapeText(s.review ? `${name} (${o.reviewLabel})` : name)}`, "END:VEVENT");
    }
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

/* ---------- reading plan ---------- */

export interface ReadingOptions {
  total: number;
  /** Pages already read. */
  done: number;
  start: Ymd;
  /** Reading days, Sunday first. */
  days: boolean[];
  /** Finish by this day, or read this many pages a day. */
  target: { by: Ymd } | { pace: number };
}

export interface ReadingRow {
  date: Ymd;
  /** First and last page of the day. */
  from: number;
  to: number;
}

export type ReadingPlan = { ok: true; rows: ReadingRow[]; pace: number; finish: Ymd } | { ok: false; error: "no_pages" | "no_days" | "date_before_start" | "too_long" };

/** At most this many reading days. */
export const MAX_READING_DAYS = 1000;

export function planReading(o: ReadingOptions): ReadingPlan {
  const total = Math.floor(o.total);
  const done = Math.min(total, Math.max(0, Math.floor(o.done)));
  const left = total - done;
  if (!(total > 0) || left <= 0) return { ok: false, error: "no_pages" };
  if (!o.days.some(Boolean)) return { ok: false, error: "no_days" };
  const rows: ReadingRow[] = [];
  if ("by" in o.target) {
    const span = daysBetween(o.start, o.target.by);
    if (span < 0) return { ok: false, error: "date_before_start" };
    if (span >= MAX_READING_DAYS * 2) return { ok: false, error: "too_long" };
    const dates: Ymd[] = [];
    for (let i = 0; i <= span; i++) {
      const d = addDays(o.start, i);
      if (o.days[weekday(d)]) dates.push(d);
    }
    if (!dates.length) return { ok: false, error: "no_days" };
    // Even shares, rounded so the last day ends on the last page; days without a page are dropped.
    let prev = done;
    dates.forEach((date, k) => {
      const to = done + Math.round((left * (k + 1)) / dates.length);
      if (to > prev) rows.push({ date, from: prev + 1, to });
      prev = to;
    });
    return { ok: true, rows, pace: Math.ceil(left / dates.length), finish: rows[rows.length - 1]!.date };
  }
  const pace = Math.max(1, Math.floor(o.target.pace));
  if (Math.ceil(left / pace) > MAX_READING_DAYS) return { ok: false, error: "too_long" };
  let page = done;
  for (let i = 0; page < total; i++) {
    const date = addDays(o.start, i);
    if (!o.days[weekday(date)]) continue;
    const to = Math.min(total, page + pace);
    rows.push({ date, from: page + 1, to });
    page = to;
  }
  return { ok: true, rows, pace, finish: rows[rows.length - 1]!.date };
}
