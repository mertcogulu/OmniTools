/** iCalendar (.ics, RFC 5545) event files: escaping, line folding, all-day and timed events, recurrence and reminders (unit-tested). */

export type Repeat = "none" | "daily" | "weekly" | "monthly" | "yearly";

export interface IcsEvent {
  uid: string;
  title: string;
  description: string;
  location: string;
  url: string;
  allDay: boolean;
  /** Timed events: UTC instants. */
  start: Date;
  end: Date;
  /** All-day events: first and last day, "YYYY-MM-DD" (inclusive). */
  startDate: string;
  endDate: string;
  repeat: Repeat;
  interval: number;
  /** Number of occurrences (0 = no limit), used when until is empty. */
  count: number;
  /** Last day of the repeat, "YYYY-MM-DD" (empty = none). */
  until: string;
  /** Reminder this many minutes before (-1 = none). */
  alarmMinutes: number;
  /** When the file is made. */
  stamp: Date;
}

/** Escapes TEXT values: backslash, semicolon, comma and line breaks. */
export const escapeText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n");

/** Folds a content line at 75 octets without splitting a UTF-8 character. */
export function fold(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let cur = "";
  let size = 0;
  let limit = 75;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > limit) {
      parts.push(cur);
      cur = "";
      size = 0;
      limit = 74; // continuation lines start with a space
    }
    cur += ch;
    size += n;
  }
  parts.push(cur);
  return parts.join("\r\n ");
}

const pad = (n: number) => String(n).padStart(2, "0");
export const utcStamp = (d: Date) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
const dateValue = (iso: string) => iso.replace(/-/g, "");

/** The day after an ISO date (all-day DTEND is exclusive). */
export function nextDay(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + 1));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

export type IcsError = "no_title" | "end_before_start" | "bad_date";

export function validateEvent(e: IcsEvent): IcsError | null {
  if (!e.title.trim()) return "no_title";
  if (e.allDay) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(e.endDate)) return "bad_date";
    if (e.endDate < e.startDate) return "end_before_start";
  } else {
    if (Number.isNaN(e.start.getTime()) || Number.isNaN(e.end.getTime())) return "bad_date";
    if (e.end.getTime() < e.start.getTime()) return "end_before_start";
  }
  if (e.until && !/^\d{4}-\d{2}-\d{2}$/.test(e.until)) return "bad_date";
  return null;
}

export function buildIcs(e: IcsEvent): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Tulyra//Calendar event generator//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "BEGIN:VEVENT", `UID:${e.uid}`, `DTSTAMP:${utcStamp(e.stamp)}`];
  if (e.allDay) {
    lines.push(`DTSTART;VALUE=DATE:${dateValue(e.startDate)}`, `DTEND;VALUE=DATE:${dateValue(nextDay(e.endDate))}`);
  } else {
    lines.push(`DTSTART:${utcStamp(e.start)}`, `DTEND:${utcStamp(e.end)}`);
  }
  lines.push(`SUMMARY:${escapeText(e.title.trim())}`);
  if (e.description.trim()) lines.push(`DESCRIPTION:${escapeText(e.description.trim())}`);
  if (e.location.trim()) lines.push(`LOCATION:${escapeText(e.location.trim())}`);
  if (/^https?:\/\/\S+$/i.test(e.url.trim())) lines.push(`URL:${e.url.trim()}`);
  if (e.repeat !== "none") {
    const parts = [`FREQ=${e.repeat.toUpperCase()}`];
    if (e.interval > 1) parts.push(`INTERVAL=${Math.floor(e.interval)}`);
    // UNTIL must have the same value type as DTSTART: a date for all-day events, else end of that day in UTC.
    if (e.until) parts.push(`UNTIL=${e.allDay ? dateValue(e.until) : `${dateValue(e.until)}T235959Z`}`);
    else if (e.count > 0) parts.push(`COUNT=${Math.floor(e.count)}`);
    lines.push(`RRULE:${parts.join(";")}`);
  }
  if (e.alarmMinutes >= 0) lines.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${escapeText(e.title.trim())}`, `TRIGGER:-PT${Math.floor(e.alarmMinutes)}M`, "END:VALARM");
  lines.push("END:VEVENT", "END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
