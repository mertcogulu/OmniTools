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
