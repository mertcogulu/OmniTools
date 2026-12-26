/**
 * Excel number format codes applied to numbers (unit-tested): sections for positive, negative and
 * zero, 0 # ? digits, decimals, thousands separators and scaling commas, percent, scientific
 * notation, quoted and escaped text, currency symbols ([$€-407]), spacing (_x), fills (*x, shown
 * as nothing) and colours ([Red]). Date and time codes go to date-format.ts. Fractions and conditions
 * are not handled: for those, and for "General" and "@", the value is shown as usual.
 */
import { formatDateSection, isDateSection } from "./date-format";

/** Excel's built-in formats that aren't dates, by id (ECMA-376 §18.8.30, with the en-US currency ones). */
export const BUILTIN_FORMATS: Record<number, string> = {
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  5: '"$"#,##0_);\\("$"#,##0\\)',
  6: '"$"#,##0_);[Red]\\("$"#,##0\\)',
  7: '"$"#,##0.00_);\\("$"#,##0.00\\)',
  8: '"$"#,##0.00_);[Red]\\("$"#,##0.00\\)',
  9: "0%",
  10: "0.00%",
  11: "0.00E+00",
  12: "# ?/?",
  13: "# ??/??",
  37: "#,##0 ;(#,##0)",
  38: "#,##0 ;[Red](#,##0)",
  39: "#,##0.00;(#,##0.00)",
  40: "#,##0.00;[Red](#,##0.00)",
  41: '_(* #,##0_);_(* \\(#,##0\\);_(* "-"_);_(@_)',
  42: '_("$"* #,##0_);_("$"* \\(#,##0\\);_("$"* "-"_);_(@_)',
  43: '_(* #,##0.00_);_(* \\(#,##0.00\\);_(* "-"??_);_(@_)',
  44: '_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)',
  48: "##0.0E+0",
  49: "@",
};

/**
 * Excel's built-in date and time formats, by id. The locale's own short date (14) and date with time
 * (22) are left out: those cells show year-month-day, as dates without a format do.
 */
export const BUILTIN_DATE_FORMATS: Record<number, string> = {
  15: "d-mmm-yy",
  16: "d-mmm",
  17: "mmm-yy",
  18: "h:mm AM/PM",
  19: "h:mm:ss AM/PM",
  20: "h:mm",
  21: "h:mm:ss",
  45: "mm:ss",
  46: "[h]:mm:ss",
  47: "mm:ss.0",
};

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

type Token = { t: "lit"; s: string } | { t: "digit"; c: "0" | "#" | "?" } | { t: "point" } | { t: "comma" } | { t: "percent" } | { t: "exp"; sign: "+" | "-" };

interface Section {
  tokens: Token[];
  color?: string;
  /** A condition ([>100]) or a fraction: shown as usual. */
  unsupported: boolean;
}

/** Splits a code into its sections at semicolons outside quotes, brackets and escapes. */
export function splitSections(code: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < code.length; i++) {
    const ch = code[i]!;
    if (ch === '"') {
      const end = code.indexOf('"', i + 1);
      const stop = end < 0 ? code.length : end + 1;
      cur += code.slice(i, stop);
      i = stop - 1;
    } else if (ch === "\\" || ch === "_" || ch === "*") {
      cur += code.slice(i, i + 2);
      i++;
    } else if (ch === "[") {
      const end = code.indexOf("]", i);
      const stop = end < 0 ? code.length : end + 1;
      cur += code.slice(i, stop);
      i = stop - 1;
    } else if (ch === ";") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

function parseSection(src: string): Section {
  const tokens: Token[] = [];
  let color: string | undefined;
  let unsupported = false;
  const lit = (s: string) => {
    const last = tokens[tokens.length - 1];
    if (last?.t === "lit") last.s += s;
    else tokens.push({ t: "lit", s });
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (ch === '"') {
      const end = src.indexOf('"', i + 1);
      lit(src.slice(i + 1, end < 0 ? src.length : end));
      i = end < 0 ? src.length : end;
    } else if (ch === "\\") {
      lit(src[i + 1] ?? "");
      i++;
    } else if (ch === "_") {
      // Space as wide as the next character.
      lit(" ");
      i++;
    } else if (ch === "*") {
      // Repeats the next character to fill the cell: shown as nothing.
      i++;
    } else if (ch === "[") {
      const end = src.indexOf("]", i);
      const inner = src.slice(i + 1, end < 0 ? src.length : end);
      i = end < 0 ? src.length : end;
      const low = inner.toLowerCase();
      if (COLORS[low]) color = COLORS[low];
      else if (inner.startsWith("$")) {
        // [$€-407]: the currency symbol, then a locale.
        const sym = inner.slice(1).split("-")[0]!;
        lit(sym);
      } else if (/^[<>=]/.test(inner)) unsupported = true;
      // Other brackets (colour numbers, [DBNum], elapsed time) are left out.
    } else if (ch === "0" || ch === "#" || ch === "?") tokens.push({ t: "digit", c: ch });
    else if (ch === ".") tokens.push({ t: "point" });
    else if (ch === ",") tokens.push({ t: "comma" });
    else if (ch === "%") {
      tokens.push({ t: "percent" });
    } else if ((ch === "E" || ch === "e") && (src[i + 1] === "+" || src[i + 1] === "-")) {
      tokens.push({ t: "exp", sign: src[i + 1] as "+" | "-" });
      i++;
    } else if (ch === "/") unsupported = true;
    else if (ch === "@") lit("");
    else lit(ch);
  }
  return { tokens, color, unsupported };
}

/** Rounds half away from zero at `d` decimals, at Excel's 15 significant digits. */
function round(n: number, d: number): number {
  const v = Number(Math.abs(n).toPrecision(15));
  return Math.round(Number(`${v}e${d}`)) / 10 ** d;
}

function formatSection(value: number, s: Section): string | null {
  const { tokens } = s;
  if (s.unsupported) return null;
  const digitAt = tokens.findIndex((t) => t.t === "digit");
  if (digitAt < 0) return tokens.map((t) => (t.t === "lit" ? t.s : t.t === "percent" ? "%" : "")).join("");
  const expAt = tokens.findIndex((t) => t.t === "exp");
  const mantissaEnd = expAt < 0 ? tokens.length : expAt;
  const pointAt = tokens.findIndex((t, i) => t.t === "point" && i < mantissaEnd);
  const intEnd = pointAt < 0 ? mantissaEnd : pointAt;
  // Integer placeholders, with literals between them; a comma between two of them groups thousands,
  // commas after the last one divide by a thousand each.
  let lastIntDigit = -1;
  for (let i = 0; i < intEnd; i++) if (tokens[i]!.t === "digit") lastIntDigit = i;
  let grouping = false;
  let scale = 0;
  for (let i = 0; i < mantissaEnd; i++) {
    if (tokens[i]!.t !== "comma") continue;
    const before = tokens.slice(0, i).some((t) => t.t === "digit");
    if (before && i < lastIntDigit) grouping = true;
    else if (before && !tokens.slice(i + 1, mantissaEnd).some((t) => t.t === "digit")) scale++;
  }
  const decimals = pointAt < 0 ? [] : (tokens.slice(pointAt + 1, mantissaEnd).filter((t) => t.t === "digit") as { c: string }[]).map((t) => t.c);
  const percents = tokens.filter((t) => t.t === "percent").length;

  let v = Math.abs(value) * 100 ** percents / 1000 ** scale;
  let exponent = 0;
  if (expAt >= 0) {
    const intDigits = tokens.slice(0, intEnd).filter((t) => t.t === "digit").length || 1;
    if (v !== 0) {
      exponent = Math.floor(Math.log10(v));
      // Engineering-style codes (##0.0E+0) keep the exponent a multiple of the integer digits.
      if (intDigits > 1 && tokens.slice(0, intEnd).some((t) => t.t === "digit" && t.c === "#")) exponent = Math.floor(exponent / intDigits) * intDigits;
      else exponent -= Math.max(0, tokens.slice(0, intEnd).filter((t) => t.t === "digit" && t.c === "0").length - 1);
      v /= 10 ** exponent;
      if (round(v, decimals.length) >= 10 ** Math.max(1, intDigits)) {
        v /= 10;
        exponent++;
      }
    }
  }
  if (v >= 1e21) return null;
  const rounded = round(v, decimals.length);
  const [intText, fracText = ""] = rounded.toFixed(decimals.length).split(".");
  // Decimal places: 0 always shows, # drops trailing zeros, ? turns them into spaces.
  let frac = "";
  let keep = decimals.length;
  while (keep > 0 && decimals[keep - 1] !== "0" && fracText[keep - 1] === "0") keep--;
  for (let i = 0; i < decimals.length; i++) frac += i < keep ? fracText[i] : decimals[i] === "?" ? " " : "";

  // Integer digits: at least as many as the placeholders from the first 0 on; ? shows a space for a
  // missing digit; extra digits go to the first placeholder.
  const intTokens = tokens.slice(0, intEnd).filter((t) => t.t !== "comma");
  const placeAt = intTokens.flatMap((t, i) => (t.t === "digit" ? [i] : []));
  const places = placeAt.map((i) => (intTokens[i] as { c: string }).c);
  let digits = intText === "0" ? "" : intText!;
  const firstZero = places.indexOf("0");
  if (firstZero >= 0) digits = digits.padStart(places.length - firstZero, "0");
  const piece = (t: Token) => (t.t === "lit" ? t.s : t.t === "percent" ? "%" : "");
  const first = placeAt[0] ?? 0;
  const last = placeAt[placeAt.length - 1] ?? -1;
  let out = intTokens.slice(0, first).map(piece).join("");
  if (intTokens.slice(first, last + 1).every((t) => t.t === "digit")) {
    const missing = places.slice(0, Math.max(0, places.length - digits.length)).filter((c) => c === "?").length;
    out += " ".repeat(missing) + (grouping ? digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",") : digits);
  } else {
    // Text between the placeholders (000-0000): digits filled in from the right.
    let mid = "";
    let di = digits.length;
    for (let i = last; i >= first; i--) {
      const t = intTokens[i]!;
      if (t.t !== "digit") mid = piece(t) + mid;
      else if (i === first) mid = digits.slice(0, Math.max(0, di)) + mid;
      else mid = (di > 0 ? digits[--di] : t.c === "?" ? " " : t.c === "0" ? "0" : "") + mid;
    }
    out += mid;
  }
  out += intTokens.slice(last + 1).map(piece).join("");
  if (pointAt >= 0) out += "." + frac;
  for (let i = pointAt < 0 ? intEnd : pointAt + 1; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.t === "lit") out += t.s;
    else if (t.t === "percent") out += "%";
    else if (t.t === "exp") {
      const expDigits = tokens.slice(i + 1).filter((x) => x.t === "digit").length;
      out += "E" + (exponent < 0 ? "-" : t.sign === "+" ? "+" : "") + String(Math.abs(exponent)).padStart(expDigits, "0");
    }
  }
  return out;
}

/** Whether a code shows dates or times. */
export function isDateCode(code: string): boolean {
  return !!code && !/^general$/i.test(code.trim()) && isDateSection(splitSections(code)[0]!);
}

/** Whether a date code shows what a date cell without a format shows anyway (year-month-day, hours:minutes:seconds). */
export function isPlainDateCode(code: string): boolean {
  const plain = code
    .replace(/"([^"]*)"/g, "$1")
    .replace(/\\(.)/g, "$1")
    .toLowerCase();
  return ["yyyy-mm-dd", "yyyy-mm-dd hh:mm:ss", "[hh]:mm:ss", "[h]:mm:ss", "hh:mm:ss"].includes(plain);
}

/**
 * A number shown in a format code, with the section's colour; null when the code is General, text
 * (@) or something this doesn't show (fractions, conditions, very large numbers, negative dates).
 * Month and weekday names are in `locale` unless the code names its own.
 */
export function formatNumber(value: number, code: string, locale = "en"): { text: string; color?: string } | null {
  if (!Number.isFinite(value) || !code || /^general$/i.test(code.trim()) || code.trim() === "@") return null;
  const sections = splitSections(code);
  if (isDateSection(sections[0]!)) return formatDateSection(value, sections[0]!, locale);
  // Up to three sections for numbers (an empty one shows nothing); a fourth is for text.
  const numeric = sections.slice(0, 3).map(parseSection);
  let section = numeric[0]!;
  let sign = value < 0 ? "-" : "";
  if (value < 0 && numeric.length >= 2) {
    section = numeric[1]!;
    sign = "";
  } else if (value === 0 && numeric.length >= 3) section = numeric[2]!;
  const text = formatSection(value, section);
  if (text === null) return null;
  // A negative number that rounds to zero shows no minus sign.
  const shown = sign && /[1-9]/.test(text) ? sign + text : text;
  return section.color ? { text: shown, color: section.color } : { text: shown };
}

/** The code with one more (1) or one fewer (-1) decimal place in each section that shows digits. */
export function changeDecimals(code: string, step: 1 | -1): string {
  const base = !code || /^general$/i.test(code.trim()) ? "0" : code;
  return splitSections(base)
    .map((sec) => {
      // Positions of the code's own characters (not inside quotes, brackets or escapes).
      let point = -1;
      let exp = sec.length;
      const digitsAt: number[] = [];
      for (let i = 0; i < sec.length; i++) {
        const ch = sec[i]!;
        if (ch === '"') {
          const end = sec.indexOf('"', i + 1);
          i = end < 0 ? sec.length : end;
        } else if (ch === "[") {
          const end = sec.indexOf("]", i);
          i = end < 0 ? sec.length : end;
        } else if (ch === "\\" || ch === "_" || ch === "*") i++;
        else if ((ch === "E" || ch === "e") && (sec[i + 1] === "+" || sec[i + 1] === "-") && exp === sec.length) exp = i;
        else if (i < exp && ch === "." && point < 0) point = i;
        else if (i < exp && (ch === "0" || ch === "#" || ch === "?")) digitsAt.push(i);
      }
      if (!digitsAt.length) return sec;
      if (point < 0) {
        const last = digitsAt[digitsAt.length - 1]!;
        return step > 0 ? sec.slice(0, last + 1) + ".0" + sec.slice(last + 1) : sec;
      }
      const decimals = digitsAt.filter((i) => i > point);
      if (step > 0) {
        const at = (decimals[decimals.length - 1] ?? point) + 1;
        return sec.slice(0, at) + "0" + sec.slice(at);
      }
      if (decimals.length > 1) {
        const at = decimals[decimals.length - 1]!;
        return sec.slice(0, at) + sec.slice(at + 1);
      }
      // The last decimal place goes, and the point with it.
      const at = decimals[0];
      return at === undefined ? sec.slice(0, point) + sec.slice(point + 1) : sec.slice(0, point) + sec.slice(at + 1);
    })
    .join(";");
}

/** What a format section shows, for formats stored as parts (OpenDocument); null for what can't be told apart that way. */
export interface SectionParts {
  prefix: string;
  suffix: string;
  /** Whether there are digits at all (a section of text only has none). */
  digits: boolean;
  minInt: number;
  decimals: number;
  minDecimals: number;
  grouping: boolean;
  /** Thousands the number is divided by (each scaling comma). */
  scale: number;
  percent: boolean;
  /** Exponent digits in scientific notation; 0 without it. */
  expDigits: number;
  color?: string;
}

export function sectionParts(section: string): SectionParts | null {
  const s = parseSection(section);
  if (s.unsupported) return null;
  const { tokens } = s;
  const piece = (t: Token) => (t.t === "lit" ? t.s : t.t === "percent" ? "%" : "");
  const firstDigit = tokens.findIndex((t) => t.t === "digit");
  const percent = tokens.some((t) => t.t === "percent");
  if (firstDigit < 0) return { prefix: tokens.map(piece).join(""), suffix: "", digits: false, minInt: 0, decimals: 0, minDecimals: 0, grouping: false, scale: 0, percent, expDigits: 0, color: s.color };
  const expAt = tokens.findIndex((t) => t.t === "exp");
  const mantissaEnd = expAt < 0 ? tokens.length : expAt;
  const pointAt = tokens.findIndex((t, i) => t.t === "point" && i < mantissaEnd);
  const intEnd = pointAt < 0 ? mantissaEnd : pointAt;
  let lastDigit = -1;
  tokens.forEach((t, i) => {
    if (t.t === "digit") lastDigit = i;
  });
  // Text between the digits (000-0000) has no place in parts.
  for (let i = firstDigit; i < lastDigit; i++) if (tokens[i]!.t === "lit" && !(expAt >= 0 && i > expAt)) return null;
  const ints = tokens.slice(0, intEnd).filter((t) => t.t === "digit") as { c: string }[];
  const decs = pointAt < 0 ? [] : (tokens.slice(pointAt + 1, mantissaEnd).filter((t) => t.t === "digit") as { c: string }[]);
  let lastIntDigit = -1;
  for (let i = 0; i < intEnd; i++) if (tokens[i]!.t === "digit") lastIntDigit = i;
  let grouping = false;
  let scale = 0;
  for (let i = 0; i < mantissaEnd; i++) {
    if (tokens[i]!.t !== "comma") continue;
    if (i > firstDigit && i < lastIntDigit) grouping = true;
    else if (i > firstDigit && !tokens.slice(i + 1, mantissaEnd).some((t) => t.t === "digit")) scale++;
  }
  const firstZero = ints.findIndex((d) => d.c === "0");
  return {
    prefix: tokens.slice(0, firstDigit).map(piece).join(""),
    suffix: tokens.slice(lastDigit + 1).map(piece).join(""),
    digits: true,
    minInt: firstZero < 0 ? 0 : ints.length - firstZero,
    decimals: decs.length,
    minDecimals: decs.filter((d) => d.c === "0").length,
    grouping,
    scale,
    percent,
    expDigits: expAt < 0 ? 0 : tokens.slice(expAt + 1).filter((t) => t.t === "digit").length,
    color: s.color,
  };
}

/** The colour names of format codes, by hex. */
export const CODE_COLORS: Record<string, string> = Object.fromEntries(Object.entries(COLORS).map(([name, hex]) => [hex, name[0]!.toUpperCase() + name.slice(1)]));
