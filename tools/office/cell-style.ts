/**
 * Cell formatting kept by the spreadsheet readers, writers and editor (unit-tested): bold, italic,
 * underline, strikethrough, text colour, fill, horizontal alignment, number format and borders.
 * Colours are six uppercase hex digits ("C00000"); a missing key means the default (automatic
 * colour, no fill, alignment by the value's type, no border).
 */
import { EDGES, tidyBorder } from "./cell-border";

export interface CellStyle {
  bold?: true;
  italic?: true;
  underline?: true;
  strike?: true;
  color?: string;
  fill?: string;
  align?: "left" | "center" | "right";
  /** An Excel number format code ("#,##0.00", "0%"); none for General. See num-format.ts. */
  numFmt?: string;
  /** Each edge's line: an Excel line style with an optional colour ("thin", "medium 1F4E79"). See cell-border.ts. */
  borderTop?: string;
  borderBottom?: string;
  borderLeft?: string;
  borderRight?: string;
}
/** Styles of a sheet's cells by row and column; rows may be shorter (or missing) where cells have none. */
export type StyleGrid = (CellStyle | undefined)[][];

const KEYS = ["bold", "italic", "underline", "strike", "color", "fill", "align", "numFmt", ...EDGES] as const;

/** The style without unset keys, or undefined when nothing is set. */
export function tidyStyle(s: CellStyle | undefined): CellStyle | undefined {
  if (!s) return undefined;
  const out: CellStyle = {};
  if (s.bold) out.bold = true;
  if (s.italic) out.italic = true;
  if (s.underline) out.underline = true;
  if (s.strike) out.strike = true;
  if (s.color) out.color = s.color;
  if (s.fill) out.fill = s.fill;
  if (s.align) out.align = s.align;
  if (s.numFmt && !/^general$/i.test(s.numFmt)) out.numFmt = s.numFmt;
  for (const e of EDGES) {
    const line = tidyBorder(s[e]);
    if (line) out[e] = line;
  }
  return Object.keys(out).length ? out : undefined;
}

/** A string that is the same for equal styles ("" for none). */
export function styleKey(s: CellStyle | undefined): string {
  return s ? KEYS.map((k) => s[k] ?? "").join("|").replace(/^\|+$/, "") : "";
}

/** The grid with empty cells at the ends of rows and empty rows at the end removed; undefined if no cell has a style. */
export function tidyStyles(grid: StyleGrid | undefined): StyleGrid | undefined {
  if (!grid) return undefined;
  const out = grid.map((row) => {
    let end = row.length;
    while (end > 0 && !row[end - 1]) end--;
    return end === row.length ? row : row.slice(0, end);
  });
  while (out.length && !out[out.length - 1]!.length) out.pop();
  return out.length ? out : undefined;
}

/* ---------- colours in OOXML files ---------- */

/** The legacy palette that `indexed` colours refer to (64 and 65 are the automatic colours). */
export const INDEXED_COLORS = [
  "000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF",
  "000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF",
  "800000", "008000", "000080", "808000", "800080", "008080", "C0C0C0", "808080",
  "9999FF", "993366", "FFFFCC", "CCFFFF", "660066", "FF8080", "0066CC", "CCCCFF",
  "000080", "FF00FF", "FFFF00", "00FFFF", "800080", "800000", "008080", "0000FF",
  "00CCFF", "CCFFFF", "CCFFCC", "FFFF99", "99CCFF", "FF99CC", "CC99FF", "FFCC99",
  "3366FF", "33CCCC", "99CC00", "FFCC00", "FF9900", "FF6600", "666699", "969696",
  "003366", "339966", "003300", "333300", "993300", "993366", "333399", "333333",
];

/** A colour made lighter (tint > 0) or darker (tint < 0) in HSL lightness, as OOXML's tint attribute does. */
export function applyTint(hex: string, tint: number): string {
  if (!tint) return hex;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d) h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const m = l - c / 2;
  const [r1, g1, b1] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
  return [r1, g1, b1].map((v) => Math.round(Math.min(1, Math.max(0, v + m)) * 255).toString(16).padStart(2, "0")).join("").toUpperCase();
}

/**
 * The colour an OOXML colour element gives: rgb (ARGB), theme (with the workbook's theme colours,
 * in the order dk1 lt1 dk2 lt2 accent1–6 hlink folHlink) or indexed, then its tint; null for the
 * automatic colour and for colours that can't be told.
 */
export function ooxmlColor(attrs: Record<string, string> | undefined, theme: string[]): string | null {
  if (!attrs || attrs.auto === "1" || attrs.auto === "true") return null;
  let hex: string | null = null;
  const rgb = /^(?:[0-9a-f]{2})?([0-9a-f]{6})$/i.exec(attrs.rgb ?? "");
  if (rgb) hex = rgb[1]!.toUpperCase();
  else if (attrs.theme !== undefined) {
    // Spreadsheets number the first four the other way round: 0 is lt1 (the background), 1 is dk1 (the text).
    const i = Number(attrs.theme);
    hex = theme[i < 4 ? [1, 0, 3, 2][i]! : i] ?? null;
  } else if (attrs.indexed !== undefined) hex = INDEXED_COLORS[Number(attrs.indexed)] ?? null;
  if (!hex) return null;
  const tint = Number(attrs.tint ?? 0);
  return Number.isFinite(tint) && tint ? applyTint(hex, Math.max(-1, Math.min(1, tint))) : hex;
}
