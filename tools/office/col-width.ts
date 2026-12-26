/**
 * Spreadsheet column widths (unit-tested). They are kept in Excel's own unit, the one in a sheet's
 * <col width="…">: characters of the default font's widest digit, padding included, about seven
 * pixels each. OpenDocument files give lengths instead, converted at 96 pixels to the inch.
 */

export const PX_PER_CHAR = 7;
/** Excel's widest column. */
export const MAX_COL_WIDTH = 255;

/** A width kept in range and rounded as Excel stores it (to 1/256 of a character). */
export const roundWidth = (w: number) => Math.round(Math.min(MAX_COL_WIDTH, Math.max(0, w)) * 256) / 256;

export const widthToPx = (w: number) => Math.round(w * PX_PER_CHAR);
/** Pixels as a width, cut to 1/256 as Excel does (64 pixels: 9.140625). */
export const pxToWidth = (px: number) => Math.floor(Math.min(MAX_COL_WIDTH, Math.max(0, px / PX_PER_CHAR)) * 256) / 256;

const PX_PER_UNIT: Record<string, number> = { in: 96, cm: 96 / 2.54, mm: 96 / 25.4, pt: 96 / 72, pc: 16, px: 1 };

/** An OpenDocument length ("2.258cm", "0.889in", "64pt") as a column width; null when it can't be read. */
export function lengthToWidth(length: string | undefined): number | null {
  const m = /^\s*(\d+(?:\.\d+)?|\.\d+)\s*(in|cm|mm|pt|pc|px)\s*$/i.exec(length ?? "");
  if (!m) return null;
  const px = Number(m[1]) * PX_PER_UNIT[m[2]!.toLowerCase()]!;
  return px > 0 ? pxToWidth(px) : null;
}

/** A column width as an OpenDocument length in inches. */
export const widthToLength = (w: number) => `${((w * PX_PER_CHAR) / 96).toFixed(4)}in`;

/** Widths with no gaps (0 where a column has none) and no default ones at the end; undefined when none is left. */
export function tidyWidths(widths: readonly (number | undefined)[]): number[] | undefined {
  const out = Array.from({ length: widths.length }, (_, i) => widths[i] ?? 0);
  while (out.length && !out[out.length - 1]) out.pop();
  return out.length ? out : undefined;
}
