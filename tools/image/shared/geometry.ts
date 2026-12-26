/**
 * Pure geometry for the image tools (unit-tested): resize targets, crop
 * rectangles and output names. All sizes are in pixels of the upright image
 * (EXIF orientation already applied).
 */

/** Largest output canvas every supported browser can allocate (iOS Safari: 16.7 MP). */
export const MAX_OUTPUT_PIXELS = 16_777_216;
export const MAX_OUTPUT_SIDE = 16_384;
/** Largest input the tools decode (100 MP ≈ 400 MB of pixels). */
export const MAX_INPUT_PIXELS = 100_000_000;

export interface Size {
  width: number;
  height: number;
}

export type ResizeSpec =
  | { mode: "percent"; percent: number }
  | { mode: "width"; width: number }
  | { mode: "height"; height: number }
  /** Fit inside a box, keeping the aspect ratio. */
  | { mode: "fit"; width: number; height: number }
  /** Exact size; the image is stretched if the ratio differs. */
  | { mode: "exact"; width: number; height: number };

const clampPx = (n: number) => Math.max(1, Math.round(n));

/** Target size for `spec`; never zero. Upscaling is allowed (the user asked for it). */
export function resizeTarget(source: Size, spec: ResizeSpec): Size {
  const { width: w, height: h } = source;
  switch (spec.mode) {
    case "percent":
      return { width: clampPx((w * spec.percent) / 100), height: clampPx((h * spec.percent) / 100) };
    case "width":
      return { width: clampPx(spec.width), height: clampPx((h * spec.width) / w) };
    case "height":
      return { width: clampPx((w * spec.height) / h), height: clampPx(spec.height) };
    case "fit": {
      const scale = Math.min(spec.width / w, spec.height / h);
      return { width: clampPx(w * scale), height: clampPx(h * scale) };
    }
    case "exact":
      return { width: clampPx(spec.width), height: clampPx(spec.height) };
  }
}

/** Largest size not exceeding `max` (keeps the ratio). Used to cap a longest side. */
export function capLongestSide(size: Size, max: number): Size {
  const longest = Math.max(size.width, size.height);
  if (longest <= max) return size;
  const scale = max / longest;
  return { width: clampPx(size.width * scale), height: clampPx(size.height * scale) };
}

/** True when browsers can allocate a canvas of this size. */
export function fitsCanvas(size: Size): boolean {
  return size.width <= MAX_OUTPUT_SIDE && size.height <= MAX_OUTPUT_SIDE && size.width * size.height <= MAX_OUTPUT_PIXELS;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Keep a crop rectangle inside the image, whole pixels, at least 1×1. */
export function clampRect(rect: Rect, bounds: Size): Rect {
  const width = Math.min(bounds.width, Math.max(1, Math.round(rect.width)));
  const height = Math.min(bounds.height, Math.max(1, Math.round(rect.height)));
  const x = Math.min(bounds.width - width, Math.max(0, Math.round(rect.x)));
  const y = Math.min(bounds.height - height, Math.max(0, Math.round(rect.y)));
  return { x, y, width, height };
}

/** What a drag acts on: the whole rectangle, or one of its corners. */
export type RectHandle = "move" | "nw" | "ne" | "sw" | "se";

/**
 * `start` moved by (dx, dy) image pixels, or resized from a corner with the
 * opposite corner kept in place, inside `bounds`.
 */
export function dragRect(start: Rect, handle: RectHandle, dx: number, dy: number, bounds: Size): Rect {
  if (handle === "move") return clampRect({ ...start, x: start.x + dx, y: start.y + dy }, bounds);
  const west = handle.includes("w");
  const north = handle.includes("n");
  const right = start.x + start.width;
  const bottom = start.y + start.height;
  const x1 = west ? Math.max(0, Math.min(start.x + dx, right - 1)) : start.x;
  const y1 = north ? Math.max(0, Math.min(start.y + dy, bottom - 1)) : start.y;
  const x2 = west ? right : Math.min(bounds.width, Math.max(right + dx, x1 + 1));
  const y2 = north ? bottom : Math.min(bounds.height, Math.max(bottom + dy, y1 + 1));
  return clampRect({ x: x1, y: y1, width: x2 - x1, height: y2 - y1 }, bounds);
}

/** The rectangle with corners at (ax, ay) and (bx, by), inside `bounds`. */
export function rectBetween(ax: number, ay: number, bx: number, by: number, bounds: Size): Rect {
  const cx = (v: number) => Math.max(0, Math.min(bounds.width, Math.round(v)));
  const cy = (v: number) => Math.max(0, Math.min(bounds.height, Math.round(v)));
  const x1 = Math.min(cx(ax), cx(bx));
  const y1 = Math.min(cy(ay), cy(by));
  return clampRect({ x: x1, y: y1, width: Math.max(cx(ax), cx(bx)) - x1, height: Math.max(cy(ay), cy(by)) - y1 }, bounds);
}

/**
 * The largest rectangle with aspect `ratio` (width / height) centred in
 * `bounds`, or the whole image when `ratio` is null (free cropping).
 */
export function centredRect(bounds: Size, ratio: number | null): Rect {
  if (!ratio) return { x: 0, y: 0, width: bounds.width, height: bounds.height };
  let width = bounds.width;
  let height = width / ratio;
  if (height > bounds.height) {
    height = bounds.height;
    width = height * ratio;
  }
  return clampRect({ x: (bounds.width - width) / 2, y: (bounds.height - height) / 2, width, height }, bounds);
}

/**
 * Change a crop rectangle's size keeping its centre and, when given, the
 * aspect ratio (driven by the new width), then clamp it to the image.
 */
export function withAspect(rect: Rect, ratio: number | null, bounds: Size): Rect {
  if (!ratio) return clampRect(rect, bounds);
  let width = rect.width;
  let height = width / ratio;
  if (height > bounds.height) {
    height = bounds.height;
    width = height * ratio;
  }
  if (width > bounds.width) {
    width = bounds.width;
    height = width / ratio;
  }
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  return clampRect({ x: cx - width / 2, y: cy - height / 2, width, height }, bounds);
}

export type OutputFormat = "jpeg" | "png" | "webp" | "avif";

export const MIME: Record<OutputFormat, string> = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp", avif: "image/avif" };
export const EXTENSION: Record<OutputFormat, string> = { jpeg: ".jpg", png: ".png", webp: ".webp", avif: ".avif" };

/** "holiday.jpeg" + png → "holiday.png"; adds a suffix such as "-resized" when given. */
export function outputFileName(inputName: string, format: OutputFormat, suffix = ""): string {
  const stem = inputName.replace(/\.[^.]+$/, "").trim() || "image";
  return `${stem}${suffix}${EXTENSION[format]}`;
}
