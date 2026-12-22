/**
 * Unix timestamp ⇄ date conversion with exact arithmetic: values are kept as
 * nanoseconds in a BigInt, so microsecond and nanosecond timestamps don't lose
 * digits.
 */
export type TimeUnit = "s" | "ms" | "us" | "ns";
export type ParseError = "invalid" | "out_of_range";

const NS: Record<TimeUnit, bigint> = { s: BigInt("1000000000"), ms: BigInt("1000000"), us: BigInt("1000"), ns: BigInt("1") };
/** JavaScript dates reach ±100,000,000 days around 1970. */
const MAX_MS = BigInt("8640000000000000");

/** Guess the unit from the number of digits: 10 → seconds, 13 → milliseconds, 16 → µs, 19 → ns. */
export function guessUnit(digits: number): TimeUnit {
  if (digits <= 11) return "s";
  if (digits <= 14) return "ms";
  if (digits <= 17) return "us";
  return "ns";
}

const NUMBER = /^([+-]?)(\d+)(?:\.(\d+))?$/;
// 2024-05-01, 2024-05-01T10:30, 2024-05-01 10:30:15.123456Z, …+03:00
const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;

export type Parsed = { ok: true; ns: bigint; unit: TimeUnit | "date" } | { ok: false; error: ParseError };

const floorDiv = (a: bigint, b: bigint) => (a >= BigInt("0") ? a / b : -((-a + b - BigInt("1")) / b));

function inRange(ns: bigint): boolean {
  const ms = floorDiv(ns, BigInt("1000000"));
  return ms >= -MAX_MS && ms <= MAX_MS;
}

/**
 * Read a Unix timestamp (in `unit`, or guessed when "auto") or an ISO 8601
 * date. A date without a time zone is read as UTC.
 */
export function parseTimeInput(text: string, unit: TimeUnit | "auto"): Parsed {
  const s = text.trim().replace(/[_\s](?=\d)/g, "");
  const n = NUMBER.exec(s);
  if (n) {
    const u = unit === "auto" ? guessUnit(n[2].replace(/^0+/, "").length || 1) : unit;
    const frac = (n[3] ?? "").slice(0, 9).padEnd(9, "0");
    let ns = BigInt(n[2]) * NS[u] + (BigInt(frac) * NS[u]) / BigInt("1000000000");
    if (n[1] === "-") ns = -ns;
    return inRange(ns) ? { ok: true, ns, unit: u } : { ok: false, error: "out_of_range" };
  }
  const d = ISO.exec(text.trim());
  if (!d) return { ok: false, error: "invalid" };
  const [, y, mo, da, h = "0", mi = "0", se = "0", fr = "", zone] = d;
  const ms = Date.UTC(+y, +mo - 1, +da, +h, +mi, +se);
  const check = new Date(ms);
  if (Number.isNaN(ms) || check.getUTCMonth() !== +mo - 1 || check.getUTCDate() !== +da || +h > 23 || +mi > 59 || +se > 59) return { ok: false, error: "invalid" };
  let offsetMin = 0;
  if (zone && zone.toUpperCase() !== "Z") {
    const z = zone.replace(":", "");
    offsetMin = (z[0] === "-" ? -1 : 1) * (+z.slice(1, 3) * 60 + +z.slice(3, 5));
  }
  const ns = (BigInt(ms) - BigInt(offsetMin) * BigInt("60000")) * BigInt("1000000") + BigInt(fr.padEnd(9, "0") || "0");
  return { ok: true, ns, unit: "date" };
}

/** Exact decimal value in a unit, without trailing zeros: 1700000000.5 */
export function inUnit(ns: bigint, unit: TimeUnit): string {
  const neg = ns < BigInt("0");
  const a = neg ? -ns : ns;
  const whole = a / NS[unit];
  const rest = a % NS[unit];
  const digits = NS[unit].toString().length - 1;
  const frac = rest === BigInt("0") ? "" : "." + rest.toString().padStart(digits, "0").replace(/0+$/, "");
  return (neg ? "-" : "") + whole.toString() + frac;
}

/** ISO 8601 in UTC with as many fraction digits as needed: 2023-11-14T22:13:20.000001Z */
export function isoUtc(ns: bigint): string {
  const ms = floorDiv(ns, BigInt("1000000"));
  const base = new Date(Number(ms)).toISOString().slice(0, 19);
  const sub = ns - floorDiv(ns, BigInt("1000000000")) * BigInt("1000000000");
  const frac = sub === BigInt("0") ? "" : "." + sub.toString().padStart(9, "0").replace(/0+$/, "");
  return base + frac + "Z";
}

export function toMs(ns: bigint): number {
  return Number(floorDiv(ns, BigInt("1000000")));
}

/** "in 3 days", "2 hours ago": the largest whole unit. */
export function relative(ms: number, now: number, locale: string): string {
  const diff = (ms - now) / 1000;
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 31_536_000],
    ["month", 2_592_000],
    ["week", 604_800],
    ["day", 86_400],
    ["hour", 3_600],
    ["minute", 60],
    ["second", 1],
  ];
  const fmt = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  for (const [u, sec] of units) if (Math.abs(diff) >= sec || u === "second") return fmt.format(Math.round(diff / sec), u);
  return "";
}
