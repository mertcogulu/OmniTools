/**
 * Cron expressions (unit-tested): the standard five fields (minute, hour,
 * day of month, month, day of week) with lists, ranges, steps, month and day
 * names and the @daily-style macros, as understood by Vixie cron, cronie,
 * crontab.guru and most schedulers. Next run times are computed day by day,
 * so rare schedules (29 February) are found quickly.
 */

export type FieldKind = "minute" | "hour" | "dom" | "month" | "dow";
export const FIELDS: FieldKind[] = ["minute", "hour", "dom", "month", "dow"];
export const RANGES: Record<FieldKind, [number, number]> = { minute: [0, 59], hour: [0, 23], dom: [1, 31], month: [1, 12], dow: [0, 7] };

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

export const MACROS: Record<string, string> = {
  "@yearly": "0 0 1 1 *",
  "@annually": "0 0 1 1 *",
  "@monthly": "0 0 1 * *",
  "@weekly": "0 0 * * 0",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@hourly": "0 * * * *",
};

/** One comma-separated item: a value, a range, or either with a step. */
export interface CronItem {
  start: number;
  end: number;
  step: number;
  /** Written as "*" (or "*\/n"): the whole range. */
  star: boolean;
  /** Written as "a/n" with no end: from a to the end of the range. */
  open: boolean;
}

export interface CronField {
  kind: FieldKind;
  /** "*" or "?": no restriction. */
  any: boolean;
  items: CronItem[];
  values: number[];
}

export interface Cron {
  fields: Record<FieldKind, CronField>;
  /** The five-field form (macros expanded). */
  normalized: string;
}

export type CronErrorReason = "field_count" | "bad_value" | "out_of_range" | "bad_step" | "bad_range" | "reboot" | "empty";
export interface CronError {
  reason: CronErrorReason;
  field?: FieldKind;
  token?: string;
}

function parseValue(s: string, kind: FieldKind): number | null {
  const up = s.toUpperCase();
  if (kind === "month" && MONTHS.includes(up)) return MONTHS.indexOf(up) + 1;
  if (kind === "dow" && DAYS.includes(up)) return DAYS.indexOf(up);
  return /^\d{1,2}$/.test(s) ? Number(s) : null;
}

function parseField(text: string, kind: FieldKind): CronField | CronError {
  const [lo, hi] = RANGES[kind];
  if (text === "*" || text === "?") {
    if (text === "?" && kind !== "dom" && kind !== "dow") return { reason: "bad_value", field: kind, token: text };
    return { kind, any: true, items: [{ start: lo, end: kind === "dow" ? 6 : hi, step: 1, star: true, open: false }], values: range(lo, kind === "dow" ? 6 : hi, 1) };
  }
  const items: CronItem[] = [];
  const set = new Set<number>();
  for (const part of text.split(",")) {
    const m = /^([^/]+)(?:\/(\d+))?$/.exec(part);
    if (!m) return { reason: part.includes("/") ? "bad_step" : "bad_value", field: kind, token: part };
    const step = m[2] === undefined ? 1 : Number(m[2]);
    if (!(step >= 1) || step > hi) return { reason: "bad_step", field: kind, token: part };
    let start: number;
    let end: number;
    const star = m[1] === "*";
    let open = false;
    if (star) [start, end] = [lo, kind === "dow" ? 6 : hi];
    else if (m[1].includes("-")) {
      const [a, b] = m[1].split("-");
      const va = parseValue(a, kind);
      const vb = parseValue(b ?? "", kind);
      if (va === null || vb === null) return { reason: "bad_value", field: kind, token: part };
      if (va < lo || va > hi || vb < lo || vb > hi) return { reason: "out_of_range", field: kind, token: part };
      if (va > vb) return { reason: "bad_range", field: kind, token: part };
      [start, end] = [va, vb];
    } else {
      const v = parseValue(m[1], kind);
      if (v === null) return { reason: "bad_value", field: kind, token: part };
      if (v < lo || v > hi) return { reason: "out_of_range", field: kind, token: part };
      start = v;
      // "5/15" means every 15 from 5 to the end of the range.
      open = m[2] !== undefined;
      end = open ? (kind === "dow" ? 6 : hi) : v;
    }
    items.push({ start, end, step, star, open });
    for (const v of range(start, end, step)) set.add(kind === "dow" && v === 7 ? 0 : v);
  }
  return { kind, any: false, items, values: [...set].sort((a, b) => a - b) };
}

function range(a: number, b: number, step: number): number[] {
  const out: number[] = [];
  for (let v = a; v <= b; v += step) out.push(v);
  return out;
}

export function parseCron(expr: string): { ok: true; cron: Cron } | { ok: false; error: CronError } {
  let text = expr.trim().replace(/\s+/g, " ");
  if (!text) return { ok: false, error: { reason: "empty" } };
  const lower = text.toLowerCase();
  if (lower === "@reboot") return { ok: false, error: { reason: "reboot" } };
  if (lower.startsWith("@")) {
    if (!MACROS[lower]) return { ok: false, error: { reason: "bad_value", token: text } };
    text = MACROS[lower];
  }
  const parts = text.split(" ");
  if (parts.length !== 5) return { ok: false, error: { reason: "field_count", token: String(parts.length) } };
  const fields = {} as Record<FieldKind, CronField>;
  for (const [i, kind] of FIELDS.entries()) {
    const f = parseField(parts[i], kind);
    if ("reason" in f) return { ok: false, error: f };
    fields[kind] = f;
  }
  return { ok: true, cron: { fields, normalized: parts.join(" ") } };
}

/* ------------------------------- Next runs -------------------------------- */

export type Zone = "local" | "utc";

/** Search at most this many days ahead (eight years covers every leap-day schedule). */
const HORIZON_DAYS = 366 * 8 + 2;

function dayMatches(c: Cron, dom: number, month: number, dow: number): boolean {
  const f = c.fields;
  if (!f.month.values.includes(month)) return false;
  const domOk = f.dom.values.includes(dom);
  const dowOk = f.dow.values.includes(dow);
  // Vixie cron: when both day fields are restricted, a day matching either one runs.
  if (!f.dom.any && !f.dow.any) return domOk || dowOk;
  return domOk && dowOk;
}

/**
 * The next `count` run times strictly after `from`. In local time, a time that
 * doesn't exist (skipped by a daylight-saving change) is skipped, and a
 * repeated hour runs once.
 */
export function nextRuns(c: Cron, from: Date, count: number, zone: Zone = "local"): Date[] {
  const utc = zone === "utc";
  const out: Date[] = [];
  const make = (y: number, mo: number, d: number, h = 0, mi = 0) => (utc ? new Date(Date.UTC(y, mo, d, h, mi)) : new Date(y, mo, d, h, mi));
  const get = (d: Date) => (utc ? { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), dow: d.getUTCDay(), h: d.getUTCHours(), mi: d.getUTCMinutes() } : { y: d.getFullYear(), mo: d.getMonth(), d: d.getDate(), dow: d.getDay(), h: d.getHours(), mi: d.getMinutes() });
  const start = get(from);
  const hours = c.fields.hour.values;
  const minutes = c.fields.minute.values;
  const seen = new Set<number>();
  for (let i = 0; i < HORIZON_DAYS && out.length < count; i++) {
    const day = get(make(start.y, start.mo, start.d + i, 12));
    if (!dayMatches(c, day.d, day.mo + 1, day.dow)) continue;
    for (const h of hours) {
      for (const mi of minutes) {
        const t = make(day.y, day.mo, day.d, h, mi);
        const g = get(t);
        if (g.h !== h || g.mi !== mi || g.d !== day.d) continue;
        if (t.getTime() <= from.getTime() || seen.has(t.getTime())) continue;
        seen.add(t.getTime());
        out.push(t);
        if (out.length >= count) return out;
      }
    }
  }
  return out;
}

/* ------------------------------- Description ------------------------------- */

export type DescPart =
  | { type: "every" }
  | { type: "value"; v: number }
  | { type: "range"; a: number; b: number }
  | { type: "step"; step: number; a: number; b: number; whole: boolean };

/** A field as structured parts; the UI turns them into words in each language. */
export function describeField(f: CronField): DescPart[] {
  if (f.any) return [{ type: "every" }];
  const norm = (v: number) => (f.kind === "dow" && v === 7 ? 0 : v);
  return f.items.map((it): DescPart => {
    if (it.step > 1) return { type: "step", step: it.step, a: norm(it.start), b: norm(it.end), whole: it.star };
    if (it.start === it.end) return { type: "value", v: norm(it.start) };
    return { type: "range", a: norm(it.start), b: norm(it.end) };
  });
}

/** Build a five-field expression from simple choices (used by the builder's presets). */
export function buildExpression(parts: Record<FieldKind, string>): string {
  return FIELDS.map((k) => parts[k].trim() || "*").join(" ");
}
