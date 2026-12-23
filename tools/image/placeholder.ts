/**
 * Placeholder images (unit-tested): a solid colour with centred text, the
 * size by default, drawn as SVG or onto a canvas with the same layout.
 */

export const PLACEHOLDER_MAX = 8000;

export interface PlaceholderOptions {
  width: number;
  height: number;
  background: string;
  foreground: string;
  /** Empty means "W × H". */
  text: string;
}

export const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

export function clampSize(n: number): number {
  return Math.min(PLACEHOLDER_MAX, Math.max(1, Math.round(Number.isFinite(n) ? n : 1)));
}

export function placeholderLabel(o: PlaceholderOptions): string[] {
  const text = o.text.trim() || `${o.width} × ${o.height}`;
  return text.split(/\r?\n/).slice(0, 10);
}

/**
 * Font size that fits the text inside the image with a margin: at most half
 * of the height for the text block and, by an average glyph width of 0.6 em, 90 % of the width.
 */
export function fontSize(o: PlaceholderOptions, lines = placeholderLabel(o)): number {
  const longest = Math.max(...lines.map((l) => Array.from(l).length), 1);
  const byWidth = (o.width * 0.9) / (longest * 0.6);
  const byHeight = (o.height * 0.5) / (lines.length * 1.2);
  return Math.max(1, Math.floor(Math.min(byWidth, byHeight, 400)));
}

const xmlEscape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Baselines of each line, centred vertically as a block. */
function baselines(o: PlaceholderOptions, n: number, size: number): number[] {
  const lineHeight = size * 1.2;
  const first = o.height / 2 - (lineHeight * (n - 1)) / 2;
  return Array.from({ length: n }, (_, i) => first + i * lineHeight);
}

export function placeholderSvg(o: PlaceholderOptions): string {
  const lines = placeholderLabel(o);
  const size = fontSize(o, lines);
  const ys = baselines(o, lines.length, size);
  const texts = lines.map((l, i) => `<text x="${o.width / 2}" y="${round(ys[i]!)}" dominant-baseline="central">${xmlEscape(l)}</text>`).join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${o.width}" height="${o.height}" viewBox="0 0 ${o.width} ${o.height}">` +
    `<rect width="100%" height="100%" fill="${o.background}"/>` +
    `<g fill="${o.foreground}" font-family="${FONT.replace(/'/g, "&apos;")}" font-size="${size}" font-weight="600" text-anchor="middle">${texts}</g>` +
    `</svg>`
  );
}

const round = (n: number) => Math.round(n * 100) / 100;

export function drawPlaceholder(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, o: PlaceholderOptions): void {
  const lines = placeholderLabel(o);
  const size = fontSize(o, lines);
  ctx.fillStyle = o.background;
  ctx.fillRect(0, 0, o.width, o.height);
  ctx.fillStyle = o.foreground;
  ctx.font = `600 ${size}px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  baselines(o, lines.length, size).forEach((y, i) => ctx.fillText(lines[i]!, o.width / 2, y));
}
