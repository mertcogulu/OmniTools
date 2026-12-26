/**
 * Text and highlight colours of document runs (unit-tested), kept as six uppercase hex digits
 * ("C00000"), as DOCX stores them.
 */

/** CSS colour names a pasted page or an older editor may use. */
const NAMED: Record<string, string> = {
  black: "000000",
  white: "FFFFFF",
  red: "FF0000",
  green: "008000",
  blue: "0000FF",
  yellow: "FFFF00",
  cyan: "00FFFF",
  aqua: "00FFFF",
  magenta: "FF00FF",
  fuchsia: "FF00FF",
  gray: "808080",
  grey: "808080",
  silver: "C0C0C0",
  maroon: "800000",
  olive: "808000",
  lime: "00FF00",
  navy: "000080",
  purple: "800080",
  teal: "008080",
  orange: "FFA500",
};

/** Word's highlight colours, by name. */
export const WORD_HIGHLIGHT: Record<string, string> = {
  yellow: "FFFF00",
  green: "00FF00",
  cyan: "00FFFF",
  magenta: "FF00FF",
  blue: "0000FF",
  red: "FF0000",
  darkBlue: "000080",
  darkCyan: "008080",
  darkGreen: "008000",
  darkMagenta: "800080",
  darkRed: "800000",
  darkYellow: "808000",
  darkGray: "808080",
  lightGray: "C0C0C0",
  black: "000000",
  white: "FFFFFF",
};

const hex2 = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0");

/** Six hex digits ("c00000", "#C00000") in upper case; null for anything else, "auto" included. */
export function hexColor(value: string | undefined): string | null {
  const m = /^#?([0-9a-f]{6})$/i.exec((value ?? "").trim());
  return m ? m[1]!.toUpperCase() : null;
}

/** A CSS colour ("#c00", "#c00000", "rgb(192, 0, 0)", "red") as hex; null for others and for transparent ones. */
export function cssColor(value: string | undefined): string | null {
  const v = (value ?? "").trim().toLowerCase().replace(/\s*!important$/, "");
  if (!v) return null;
  if (NAMED[v]) return NAMED[v]!;
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(v);
  if (short) return (short[1]! + short[1]! + short[2]! + short[2]! + short[3]! + short[3]!).toUpperCase();
  const full = hexColor(v.startsWith("#") ? v : "");
  if (full) return full;
  const rgb = /^rgba?\(\s*(\d+(?:\.\d+)?)(%?)[\s,]+(\d+(?:\.\d+)?)(%?)[\s,]+(\d+(?:\.\d+)?)(%?)(?:\s*[,/]\s*(\d*\.?\d+)(%?))?\s*\)$/.exec(v);
  if (!rgb) return null;
  const alpha = rgb[7] === undefined ? 1 : Number(rgb[7]) / (rgb[8] ? 100 : 1);
  if (alpha === 0) return null;
  const channel = (n: string, pct: string) => (pct ? (Number(n) * 255) / 100 : Number(n));
  return (hex2(channel(rgb[1]!, rgb[2]!)) + hex2(channel(rgb[3]!, rgb[4]!)) + hex2(channel(rgb[5]!, rgb[6]!))).toUpperCase();
}

/** The colour and highlight a run's CSS style gives ("color: …; background-color: …"). */
export function styleColors(style: string): { color?: string; highlight?: string } {
  const out: { color?: string; highlight?: string } = {};
  for (const part of style.split(";")) {
    const i = part.indexOf(":");
    if (i < 0) continue;
    const key = part.slice(0, i).trim().toLowerCase();
    const value = part.slice(i + 1);
    if (key === "color") {
      const c = cssColor(value);
      if (c) out.color = c;
    } else if (key === "background-color" || key === "background" || key === "mso-highlight") {
      // "background" may carry more than a colour; only a plain colour counts.
      const c = cssColor(value) ?? (key === "mso-highlight" ? WORD_HIGHLIGHT[value.trim()] ?? null : null);
      if (c) out.highlight = c;
    }
  }
  return out;
}
