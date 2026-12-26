/**
 * Excel date and time format codes applied to serial numbers (unit-tested): years, months and days
 * (numbers or names), weekdays, hours (24-hour or with AM/PM), minutes, seconds with their
 * fractions, and elapsed time ([h]:mm:ss). Names come from the browser's own locale data, in the
 * page's language or the code's [$-41F]-style locale. Serials are Excel's 1900 date system, with its
 * 29 February 1900.
 */

export type DateToken =
  | { t: "lit"; s: string }
  | { t: "y" | "m" | "d" | "h" | "min" | "s"; n: number }
  | { t: "frac"; n: number }
  | { t: "ampm"; am: string; pm: string }
  | { t: "elapsed"; unit: "h" | "m" | "s"; n: number };

export interface DateSection {
  tokens: DateToken[];
  color?: string;
  locale?: string;
  unsupported: boolean;
}

const COLORS: Record<string, string> = {
  black: "000000",
  white: "FFFFFF",
  red: "FF0000",
  green: "00FF00",
  blue: "0000FF",
  yellow: "FFFF00",
  magenta: "FF00FF",
  cyan: "00FFFF",
};

/** Windows locale ids that format codes name ([$-41F]), for the languages most often met. */
const LCIDS: Record<number, string> = {
  0x409: "en-US",
  0x809: "en-GB",
  0x41f: "tr",
  0x419: "ru",
  0x407: "de",
  0x40c: "fr",
  0x410: "it",
  0x40a: "es",
  0xc0a: "es",
  0x416: "pt-BR",
  0x816: "pt",
  0x413: "nl",
  0x415: "pl",
  0x422: "uk",
  0x411: "ja",
  0x412: "ko",
  0x804: "zh-CN",
};

export function parseDateSection(src: string): DateSection {
  const tokens: DateToken[] = [];
  let color: string | undefined;
  let locale: string | undefined;
  let unsupported = false;
  const lit = (s: string) => {
    const last = tokens[tokens.length - 1];
    if (last?.t === "lit") last.s += s;
    else tokens.push({ t: "lit", s });
  };
  const run = (i: number, ch: string) => {
    let j = i;
    while (src[j]?.toLowerCase() === ch) j++;
    return j - i;
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    const low = ch.toLowerCase();
    if (ch === '"') {
      const end = src.indexOf('"', i + 1);
      lit(src.slice(i + 1, end < 0 ? src.length : end));
      i = end < 0 ? src.length : end;
    } else if (ch === "\\") {
      lit(src[i + 1] ?? "");
      i++;
    } else if (ch === "_") {
      lit(" ");
      i++;
    } else if (ch === "*") i++;
    else if (ch === "[") {
      const end = src.indexOf("]", i);
      const inner = src.slice(i + 1, end < 0 ? src.length : end);
      i = end < 0 ? src.length : end;
      const lower = inner.toLowerCase();
      if (COLORS[lower]) color = COLORS[lower];
      else if (/^(h+|m+|s+)$/.test(lower)) tokens.push({ t: "elapsed", unit: lower[0] as "h" | "m" | "s", n: lower.length });
      else if (inner.startsWith("$")) {
        const [sym = "", id = ""] = inner.slice(1).split("-");
        lit(sym);
        const known = LCIDS[parseInt(id, 16) & 0xffff];
        if (known) locale = known;
      } else if (/^[<>=]/.test(inner)) unsupported = true;
    } else if (low === "a" && src.slice(i, i + 5).toUpperCase() === "AM/PM") {
      tokens.push({ t: "ampm", am: src.slice(i, i + 2), pm: src.slice(i + 3, i + 5) });
      i += 4;
    } else if (low === "a" && src.slice(i, i + 3).toUpperCase() === "A/P") {
      tokens.push({ t: "ampm", am: src[i]!, pm: src[i + 2]! });
      i += 2;
    } else if (low === "e" && (src[i + 1] === "+" || src[i + 1] === "-")) {
      // Scientific notation: not a date code.
      lit(src.slice(i, i + 2));
      i++;
    } else if (low === "y" || low === "e") {
      const n = run(i, low);
      tokens.push({ t: "y", n: low === "e" ? 4 : n });
      i += n - 1;
    } else if (low === "m" || low === "d" || low === "h") {
      const n = run(i, low);
      tokens.push({ t: low, n });
      i += n - 1;
    } else if (low === "s") {
      const n = run(i, "s");
      tokens.push({ t: "s", n });
      i += n - 1;
      // Fractions of a second: ss.00
      if (src[i + 1] === "." && src[i + 2] === "0") {
        const f = run(i + 2, "0");
        tokens.push({ t: "frac", n: Math.min(3, f) });
        i += 1 + f;
      }
    } else if (low === "g" || low === "b") unsupported = true;
    else lit(ch);
  }
  // An "m" right after hours or right before seconds is minutes.
  const timeUnit = (tok: DateToken | undefined, unit: "h" | "s") => !!tok && (tok.t === unit || (tok.t === "elapsed" && tok.unit === unit));
  const units = tokens.filter((t) => t.t !== "lit");
  units.forEach((tok, k) => {
    if (tok.t === "m" && tok.n <= 2 && (timeUnit(units[k - 1], "h") || timeUnit(units[k + 1], "s"))) Object.assign(tok, { t: "min" });
  });
  return { tokens, color, locale, unsupported };
}

/** Whether a code's first section shows a date, a time or elapsed time. */
export function isDateSection(src: string): boolean {
  const { tokens } = parseDateSection(src);
  return tokens.some((t) => t.t !== "lit" && t.t !== "frac");
}

const nameCache = new Map<string, { months: string[]; shortMonths: string[]; days: string[]; shortDays: string[] }>();

function names(locale: string) {
  let n = nameCache.get(locale);
  if (!n) {
    const list = (opts: Intl.DateTimeFormatOptions, count: number, at: (i: number) => Date) => {
      let f: Intl.DateTimeFormat;
      try {
        f = new Intl.DateTimeFormat(locale, { ...opts, timeZone: "UTC" });
      } catch {
        f = new Intl.DateTimeFormat("en", { ...opts, timeZone: "UTC" });
      }
      return Array.from({ length: count }, (_, i) => f.format(at(i)));
    };
    // 2023-01-01 was a Sunday.
    n = {
      months: list({ month: "long" }, 12, (i) => new Date(Date.UTC(2023, i, 1))),
      shortMonths: list({ month: "short" }, 12, (i) => new Date(Date.UTC(2023, i, 1))),
      days: list({ weekday: "long" }, 7, (i) => new Date(Date.UTC(2023, 0, 1 + i))),
      shortDays: list({ weekday: "short" }, 7, (i) => new Date(Date.UTC(2023, 0, 1 + i))),
    };
    nameCache.set(locale, n);
  }
  return n;
}

const pad = (v: number, n: number) => String(v).padStart(n, "0");

/** A serial shown in a date or time section; null for values it can't show (negative, past 9999). */
export function formatDateSection(serial: number, src: string, pageLocale = "en"): { text: string; color?: string } | null {
  const s = parseDateSection(src);
  if (s.unsupported || !Number.isFinite(serial) || serial < 0 || serial >= 2958466) return null;
  const locale = s.locale ?? pageLocale;
  // Rounded to the second, or to the fractions shown; units are then cut, not rounded.
  const fracDigits = (s.tokens.find((t) => t.t === "frac") as { n: number } | undefined)?.n ?? 0;
  const unit = 10 ** fracDigits;
  const total = Math.round(serial * 86400 * unit) / unit;
  const days = Math.floor(total / 86400 + 1e-9);
  const secOfDay = Math.max(0, total - days * 86400);
  const wholeSec = Math.floor(secOfDay + 1e-9);
  const hours = Math.floor(wholeSec / 3600);
  const minutes = Math.floor((wholeSec % 3600) / 60);
  const seconds = wholeSec % 60;
  const fraction = Math.round((secOfDay - wholeSec) * unit);
  // Day 0 is 0 January 1900 and day 60 the 29 February 1900 that Excel counts.
  let y = 1900;
  let mo = 1;
  let d = days;
  if (days === 60) [mo, d] = [2, 29];
  else if (days > 0) {
    const date = new Date(Date.UTC(1899, 11, days < 60 ? 31 + days : 30 + days));
    [y, mo, d] = [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()];
  }
  const weekday = (((days - 1) % 7) + 7) % 7;
  const twelve = s.tokens.some((t) => t.t === "ampm");
  const n = names(locale);
  let out = "";
  for (const tok of s.tokens) {
    switch (tok.t) {
      case "lit":
        out += tok.s;
        break;
      case "y":
        out += tok.n <= 2 ? pad(y % 100, 2) : pad(y, 4);
        break;
      case "m":
        out += tok.n === 1 ? mo : tok.n === 2 ? pad(mo, 2) : tok.n === 3 ? n.shortMonths[mo - 1] : tok.n === 4 ? n.months[mo - 1] : n.months[mo - 1]!.charAt(0).toLocaleUpperCase(locale);
        break;
      case "d":
        out += tok.n === 1 ? d : tok.n === 2 ? pad(d, 2) : tok.n === 3 ? n.shortDays[weekday] : n.days[weekday];
        break;
      case "h": {
        const h = twelve ? hours % 12 || 12 : hours;
        out += tok.n >= 2 ? pad(h, 2) : h;
        break;
      }
      case "min":
        out += tok.n >= 2 ? pad(minutes, 2) : minutes;
        break;
      case "s":
        out += tok.n >= 2 ? pad(seconds, 2) : seconds;
        break;
      case "frac":
        out += "." + pad(fraction, tok.n);
        break;
      case "ampm":
        out += hours < 12 ? tok.am : tok.pm;
        break;
      case "elapsed": {
        const whole = Math.floor(total + 1e-9);
        const v = tok.unit === "h" ? Math.floor(whole / 3600) : tok.unit === "m" ? Math.floor(whole / 60) : whole;
        out += pad(v, tok.n);
        break;
      }
    }
  }
  return s.color ? { text: out, color: s.color } : { text: out };
}
