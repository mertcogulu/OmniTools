/**
 * Pure layout for the collage maker (unit-tested): where each image goes on
 * the output and which part of it is shown. Sizes are output pixels.
 */
import type { Rect, Size } from "./shared/geometry";

export type CollageLayout = "grid" | "row" | "column";
export type CellShape = "square" | "4:3" | "3:4" | "16:9";
export type CellFit = "cover" | "contain";

export const CELL_RATIO: Record<CellShape, number> = { square: 1, "4:3": 4 / 3, "3:4": 3 / 4, "16:9": 16 / 9 };

export interface CollageSpec {
  layout: CollageLayout;
  /** Output width in pixels. */
  width: number;
  /** Space between images and around the edge, in pixels. */
  gap: number;
  /** Grid only: columns, or 0 for automatic. */
  columns: number;
  /** Grid only. */
  shape: CellShape;
  /** Grid only: crop to fill each cell, or fit inside it. */
  fit: CellFit;
}

export interface Placement {
  /** Index into the input list. */
  index: number;
  /** Part of the source image to draw. */
  source: Rect;
  /** Where it goes on the output. */
  dest: Rect;
}

export interface CollagePlan {
  width: number;
  height: number;
  placements: Placement[];
}

/** Columns used for `count` images: the setting, or the smallest square-ish grid. */
export function gridColumns(count: number, columns: number): number {
  if (count <= 0) return 1;
  if (columns > 0) return Math.min(columns, count);
  return Math.ceil(Math.sqrt(count));
}

/** Centred crop of `size` with the given ratio (width / height). */
export function coverCrop(size: Size, ratio: number): Rect {
  if (size.width / size.height > ratio) {
    const width = size.height * ratio;
    return { x: (size.width - width) / 2, y: 0, width, height: size.height };
  }
  const height = size.width / ratio;
  return { x: 0, y: (size.height - height) / 2, width: size.width, height };
}

/** `size` scaled to fit inside `box`, centred in it. */
export function containRect(size: Size, box: Rect): Rect {
  const k = Math.min(box.width / size.width, box.height / size.height);
  const width = size.width * k;
  const height = size.height * k;
  return { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height };
}

const full = (s: Size): Rect => ({ x: 0, y: 0, width: s.width, height: s.height });

/**
 * Plan a collage of `sizes` (upright image sizes, in order). Returns null when
 * there are no images or the gaps leave no room for them.
 */
export function planCollage(sizes: Size[], spec: CollageSpec): CollagePlan | null {
  const n = sizes.length;
  const W = Math.round(spec.width);
  const g = Math.max(0, Math.round(spec.gap));
  if (!n || W < 1) return null;

  if (spec.layout === "row") {
    // Same height for all, widths follow each image's ratio, filling the output width.
    const ratios = sizes.map((s) => s.width / s.height);
    const h = (W - g * (n + 1)) / ratios.reduce((a, b) => a + b, 0);
    if (!(h >= 1)) return null;
    let x = g;
    const placements = sizes.map((s, index) => {
      const dest = { x, y: g, width: h * ratios[index]!, height: h };
      x += dest.width + g;
      return { index, source: full(s), dest };
    });
    return { width: W, height: Math.round(h + 2 * g), placements };
  }

  if (spec.layout === "column") {
    // Same width for all, stacked.
    const w = W - 2 * g;
    if (w < 1) return null;
    let y = g;
    const placements = sizes.map((s, index) => {
      const dest = { x: g, y, width: w, height: (w * s.height) / s.width };
      y += dest.height + g;
      return { index, source: full(s), dest };
    });
    return { width: W, height: Math.round(y), placements };
  }

  const cols = gridColumns(n, spec.columns);
  const rows = Math.ceil(n / cols);
  const cw = (W - g * (cols + 1)) / cols;
  if (!(cw >= 1)) return null;
  const ratio = CELL_RATIO[spec.shape];
  const ch = cw / ratio;
  const placements: Placement[] = [];
  for (let index = 0; index < n; index++) {
    const r = Math.floor(index / cols);
    const c = index % cols;
    // An unfinished last row is centred.
    const inRow = r === rows - 1 ? n - r * cols : cols;
    const offset = ((cols - inRow) * (cw + g)) / 2;
    const cell = { x: offset + g + c * (cw + g), y: g + r * (ch + g), width: cw, height: ch };
    const s = sizes[index]!;
    placements.push(spec.fit === "cover" ? { index, source: coverCrop(s, ratio), dest: cell } : { index, source: full(s), dest: containRect(s, cell) });
  }
  return { width: W, height: Math.round(g + rows * (ch + g)), placements };
}

/** Move the item at `from` one step up (-1) or down (+1); returns a new array. */
export function moveItem<T>(list: readonly T[], from: number, step: -1 | 1): T[] {
  const to = from + step;
  if (from < 0 || from >= list.length || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}
