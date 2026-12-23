/**
 * Pure layout for text and logo overlays (unit-tested): where a box goes on
 * the image, how big it is and where the copies go when it repeats. Every
 * setting is relative to the image, so a preview drawn smaller looks the same
 * as the full-size result.
 */
import type { OutputFormat, Size } from "./shared/geometry";

export type Anchor = "top-left" | "top" | "top-right" | "left" | "center" | "right" | "bottom-left" | "bottom" | "bottom-right";
export const ANCHORS: readonly Anchor[] = ["top-left", "top", "top-right", "left", "center", "right", "bottom-left", "bottom", "bottom-right"];

export interface Point {
  x: number;
  y: number;
}

/** Most copies drawn when the overlay repeats; keeps a tiny overlay on a huge image fast. */
export const MAX_TILES = 2000;

/** The shorter side, which sizes text and margins so portrait and landscape look alike. */
export const shortSide = (s: Size) => Math.min(s.width, s.height);

/** Font size in pixels for a size given in percent of the image's shorter side; at least 1. */
export function fontPx(image: Size, percent: number): number {
  return Math.max(1, Math.round((shortSide(image) * percent) / 100));
}

/** Margin in pixels for a percent of the shorter side. */
export function marginPx(image: Size, percent: number): number {
  return Math.max(0, Math.round((shortSide(image) * percent) / 100));
}

/** Logo size for a width given in percent of the image width, keeping the logo's ratio. */
export function logoSize(image: Size, logo: Size, percent: number): Size {
  const width = Math.max(1, (image.width * percent) / 100);
  return { width, height: Math.max(1, (width * logo.height) / logo.width) };
}

/** Bounding box of a width × height box turned by `degrees`. */
export function rotatedBounds(box: Size, degrees: number): Size {
  const a = (degrees * Math.PI) / 180;
  const c = Math.abs(Math.cos(a));
  const s = Math.abs(Math.sin(a));
  return { width: box.width * c + box.height * s, height: box.width * s + box.height * c };
}

/**
 * Centre of the overlay placed at `anchor`, `margin` pixels from the edges.
 * `box` is the overlay's rotated bounds, so a turned overlay stays inside the margin.
 * An overlay larger than the image is centred on that axis.
 */
export function anchoredCentre(image: Size, box: Size, anchor: Anchor, margin: number): Point {
  const along = (side: number, size: number, where: "start" | "middle" | "end") => {
    if (size + 2 * margin >= side || where === "middle") return side / 2;
    return where === "start" ? margin + size / 2 : side - margin - size / 2;
  };
  const h = anchor.endsWith("left") ? "start" : anchor.endsWith("right") ? "end" : "middle";
  const v = anchor.startsWith("top") ? "start" : anchor.startsWith("bottom") ? "end" : "middle";
  return { x: along(image.width, box.width, h), y: along(image.height, box.height, v) };
}

/**
 * Centres of the copies that cover the image when the overlay repeats: a grid
 * centred on the image, every other row shifted by half a step, `gap` pixels
 * between the rotated boxes. Only copies that touch the image are returned.
 */
export function tileCentres(image: Size, box: Size, gap: number): Point[] {
  const stepX = Math.max(1, box.width + gap);
  const stepY = Math.max(1, box.height + gap);
  const cols = Math.ceil((image.width / 2 + box.width) / stepX) + 1;
  const rows = Math.ceil((image.height / 2 + box.height) / stepY);
  const cx = image.width / 2;
  const cy = image.height / 2;
  const out: Point[] = [];
  for (let r = -rows; r <= rows; r++) {
    const shift = Math.abs(r) % 2 ? stepX / 2 : 0;
    for (let c = -cols; c <= cols; c++) {
      const x = cx + c * stepX + shift;
      const y = cy + r * stepY;
      if (x + box.width / 2 <= 0 || x - box.width / 2 >= image.width) continue;
      if (y + box.height / 2 <= 0 || y - box.height / 2 >= image.height) continue;
      out.push({ x, y });
      if (out.length >= MAX_TILES) return out;
    }
  }
  return out;
}

/** Lines of the overlay text: split on line breaks, trailing spaces dropped, empty lines at the ends removed. */
export function textLines(text: string): string[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/\s+$/, ""));
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines;
}

/** Line height used to stack text lines. */
export const LINE_HEIGHT = 1.2;

/** Outline width for a font size: thick enough to read on any background, thin enough to keep letters open. */
export const outlinePx = (font: number) => Math.max(1, Math.round(font / 12));

/** Black or white, whichever contrasts more with `hex` (#rrggbb). */
export function contrastColor(hex: string): "#000000" | "#ffffff" {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return "#000000";
  const lin = (v: string) => {
    const c = parseInt(v, 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const l = 0.2126 * lin(m[1]!) + 0.7152 * lin(m[2]!) + 0.0722 * lin(m[3]!);
  return l > 0.179 ? "#000000" : "#ffffff";
}

/** Output format for an input kind: JPG and WebP stay as they are; everything else becomes PNG. */
export function overlayFormat(kind: string): OutputFormat {
  return kind === "jpeg" ? "jpeg" : kind === "webp" ? "webp" : "png";
}
