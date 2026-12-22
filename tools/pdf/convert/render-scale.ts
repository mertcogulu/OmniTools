/**
 * Resolution planning for PDF → image export. Pure (unit-tested).
 *
 * PDF page sizes are in points (1/72 inch), so a page rendered at `dpi` is
 * `points × dpi / 72` pixels wide. Browsers cap canvas size (iOS Safari allows
 * about 16.7 million pixels in total, Chrome 32 767 px per side), so very large
 * pages are scaled down to fit and the result says so.
 */
export const EXPORT_DPI = [72, 150, 300] as const;
export type ExportDpi = (typeof EXPORT_DPI)[number];

/** Largest canvas area that every supported browser can allocate. */
export const MAX_CANVAS_PIXELS = 16_777_216;
/** Largest canvas side that every supported browser can allocate. */
export const MAX_CANVAS_SIDE = 16_384;

export interface RenderPlan {
  /** PDF.js viewport scale (1 = 72 DPI). */
  scale: number;
  width: number;
  height: number;
  /** True when the page was rendered below the requested resolution. */
  downscaled: boolean;
}

/** Plan the canvas for a page of `widthPt × heightPt` points at `dpi`. */
export function planRender(
  widthPt: number,
  heightPt: number,
  dpi: number,
  limits: { maxPixels?: number; maxSide?: number } = {},
): RenderPlan {
  const maxPixels = limits.maxPixels ?? MAX_CANVAS_PIXELS;
  const maxSide = limits.maxSide ?? MAX_CANVAS_SIDE;
  const w = Math.max(1, Math.abs(widthPt));
  const h = Math.max(1, Math.abs(heightPt));
  let scale = dpi / 72;
  const areaScale = Math.sqrt(maxPixels / (w * h));
  const sideScale = maxSide / Math.max(w, h);
  const limit = Math.min(areaScale, sideScale);
  const downscaled = scale > limit;
  if (downscaled) scale = limit;
  // Round to the nearest pixel, but floor when at a limit so it can't be exceeded.
  const toPx = downscaled ? Math.floor : Math.round;
  const width = Math.max(1, toPx(w * scale));
  const height = Math.max(1, toPx(h * scale));
  return { scale, width, height, downscaled };
}

/** "report-07.png": zero-padded so files sort in page order. */
export function pageFileName(base: string, page: number, pageCount: number, extension: string): string {
  const digits = String(pageCount).length;
  return `${base}-${String(page).padStart(digits, "0")}${extension}`;
}
