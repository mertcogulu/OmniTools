/**
 * SVG → raster sizing. The browser draws the SVG (as an image, so scripts
 * don't run and nothing external loads); this module only works out the size
 * and the attributes that make it draw sharply at that size.
 */
import { MAX_OUTPUT_PIXELS, MAX_OUTPUT_SIDE, type Size } from "./shared/geometry";

/** CSS pixels per unit (CSS: 1in = 96px). Relative units can't be resolved here. */
const UNITS: Record<string, number> = { "": 1, px: 1, pt: 96 / 72, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6 };

/** An absolute length in CSS pixels, or null for %, em, auto, missing or invalid. */
export function parseLength(value: string | null | undefined): number | null {
  const m = /^\s*([+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*([a-z]*)\s*$/i.exec(value ?? "");
  if (!m) return null;
  const unit = UNITS[m[2]!.toLowerCase()];
  const n = Number(m[1]) * (unit ?? NaN);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export interface ViewBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function parseViewBox(value: string | null | undefined): ViewBox | null {
  const parts = (value ?? "").trim().split(/[\s,]+/).map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const [x, y, width, height] = parts as [number, number, number, number];
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

export interface SvgAttrs {
  width: string | null;
  height: string | null;
  viewBox: string | null;
}

export interface SvgSize extends Size {
  /** No usable width, height or viewBox: the browser default of 300 × 150 is used. */
  guessed: boolean;
}

/** The size the SVG asks to be drawn at, in CSS pixels (like a browser shows it). */
export function intrinsicSize(attrs: SvgAttrs): SvgSize {
  const w = parseLength(attrs.width);
  const h = parseLength(attrs.height);
  const box = parseViewBox(attrs.viewBox);
  const ratio = box ? box.width / box.height : null;
  if (w && h) return { width: w, height: h, guessed: false };
  if (w && ratio) return { width: w, height: w / ratio, guessed: false };
  if (h && ratio) return { width: h * ratio, height: h, guessed: false };
  if (box) return { width: box.width, height: box.height, guessed: false };
  return { width: w ?? 300, height: h ?? 150, guessed: !w && !h };
}

/** Whole-pixel output size for a scale factor or a target width, keeping the aspect ratio. */
export function outputSize(size: Size, target: { scale: number } | { width: number }): Size {
  const k = "scale" in target ? target.scale : target.width / size.width;
  return { width: Math.max(1, Math.round(size.width * k)), height: Math.max(1, Math.round(size.height * k)) };
}

export function fitsOutput(size: Size): boolean {
  return size.width <= MAX_OUTPUT_SIDE && size.height <= MAX_OUTPUT_SIDE && size.width * size.height <= MAX_OUTPUT_PIXELS;
}

/**
 * Attributes to set on the root <svg> so it fills exactly `out` pixels.
 * Without a viewBox, the drawing would only get a bigger canvas instead of
 * being scaled, so one is added from the original size.
 */
export function renderAttrs(attrs: SvgAttrs, out: Size): { width: string; height: string; viewBox: string; preserveAspectRatio?: string } {
  const box = parseViewBox(attrs.viewBox);
  if (box) return { width: `${out.width}`, height: `${out.height}`, viewBox: attrs.viewBox!.trim() };
  const size = intrinsicSize(attrs);
  // The original had no viewBox, so its user units were CSS pixels at its own size; scale them uniformly.
  return { width: `${out.width}`, height: `${out.height}`, viewBox: `0 0 ${size.width} ${size.height}`, preserveAspectRatio: "none" };
}
