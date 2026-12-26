/**
 * Pure pixel operations for the image tools (unit-tested): quarter-turn
 * rotation sizes, the canvas transform for rotating and flipping, and
 * per-pixel colour filters on RGBA data.
 */
import type { Rect, Size } from "./geometry";

export type Rotation = 0 | 90 | 180 | 270;
export type PixelFilter = "grayscale" | "invert";

/** Size after turning clockwise by `rotate` degrees. */
export function rotatedSize(size: Size, rotate: Rotation): Size {
  return rotate === 90 || rotate === 270 ? { width: size.height, height: size.width } : size;
}

/**
 * The 2D transform (a, b, c, d, e, f as for setTransform) that maps an image of
 * `size`, drawn at the origin, to its rotated and flipped place on a canvas of
 * `rotatedSize(size, rotate)`. Flips apply to the image before it turns.
 */
export function orientMatrix(size: Size, rotate: Rotation, flipX: boolean, flipY: boolean): [number, number, number, number, number, number] {
  const sx = flipX ? -1 : 1;
  const sy = flipY ? -1 : 1;
  const out = rotatedSize(size, rotate);
  // Rotation about the origin, then translate the image back into view.
  const [cos, sin] = rotate === 90 ? [0, 1] : rotate === 180 ? [-1, 0] : rotate === 270 ? [0, -1] : [1, 0];
  const a = cos * sx;
  const b = sin * sx;
  const c = -sin * sy;
  const d = cos * sy;
  // Centre of the image maps to the centre of the output.
  const cx = size.width / 2;
  const cy = size.height / 2;
  const e = out.width / 2 - (a * cx + c * cy);
  const f = out.height / 2 - (b * cx + d * cy);
  return [a, b, c, d, e, f];
}

/** Apply a colour filter in place. Alpha is kept. */
export function applyFilter(data: Uint8ClampedArray, filter: PixelFilter): void {
  if (filter === "invert") {
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 255 - data[i]!;
      data[i + 1] = 255 - data[i + 1]!;
      data[i + 2] = 255 - data[i + 2]!;
    }
    return;
  }
  // Rec. 709 luma weights, as most editors use for "grayscale".
  for (let i = 0; i < data.length; i += 4) {
    const y = Math.round(0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!);
    data[i] = data[i + 1] = data[i + 2] = y;
  }
}

/** Slider-driven edits. Percentages run from -100 to 100; sizes are in output pixels. */
export type Adjustment =
  | { kind: "brightness"; amount: number }
  | { kind: "contrast"; amount: number }
  | { kind: "saturation"; amount: number }
  | { kind: "blur"; radius: number }
  | { kind: "pixelate"; size: number };

export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * Apply an adjustment in place. Brightness, contrast and saturation follow the
 * CSS filter functions (factor 1 + amount / 100). Blur is three box-blur passes
 * (close to a Gaussian); blur and pixelate weight colours by alpha so
 * transparent pixels don't darken edges.
 *
 * With `areas`, blur and pixelate change only the pixels inside those
 * rectangles (in image pixels): a blurred area takes in the pixels around it,
 * as a blur of the whole image would, and pixelate blocks start at each area's
 * top-left corner.
 */
export function applyAdjustment(img: Pixels, adj: Adjustment, areas?: readonly Rect[]): void {
  const d = img.data;
  if (areas && (adj.kind === "blur" || adj.kind === "pixelate")) {
    // Each pass of the box blur reaches `box` pixels further, so three passes need that margin.
    const margin = adj.kind === "blur" ? 3 * Math.max(1, Math.round(Math.max(0, Math.round(adj.radius)) / Math.sqrt(3))) : 0;
    for (const area of areas) {
      const x0 = Math.max(0, Math.round(area.x));
      const y0 = Math.max(0, Math.round(area.y));
      const x1 = Math.min(img.width, Math.round(area.x + area.width));
      const y1 = Math.min(img.height, Math.round(area.y + area.height));
      if (x1 <= x0 || y1 <= y0) continue;
      const px = Math.max(0, x0 - margin);
      const py = Math.max(0, y0 - margin);
      const part = crop(img, px, py, Math.min(img.width, x1 + margin) - px, Math.min(img.height, y1 + margin) - py);
      applyAdjustment(part, adj);
      for (let y = y0; y < y1; y++) {
        const from = ((y - py) * part.width + (x0 - px)) * 4;
        d.set(part.data.subarray(from, from + (x1 - x0) * 4), (y * img.width + x0) * 4);
      }
    }
    return;
  }
  if (adj.kind === "blur" || adj.kind === "pixelate") {
    premultiply(d);
    if (adj.kind === "blur") {
      const r = Math.max(0, Math.round(adj.radius));
      // Three passes of a box of radius r/√3 approximate a Gaussian with sigma ≈ r/2.
      const box = Math.max(1, Math.round(r / Math.sqrt(3)));
      if (r > 0) for (let pass = 0; pass < 3; pass++) boxBlur(img, box);
    } else pixelate(img, Math.max(1, Math.round(adj.size)));
    unpremultiply(d);
    return;
  }
  const f = 1 + Math.max(-100, Math.min(100, adj.amount)) / 100;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i]!;
    const g = d[i + 1]!;
    const b = d[i + 2]!;
    if (adj.kind === "brightness") {
      d[i] = r * f;
      d[i + 1] = g * f;
      d[i + 2] = b * f;
    } else if (adj.kind === "contrast") {
      d[i] = (r - 128) * f + 128;
      d[i + 1] = (g - 128) * f + 128;
      d[i + 2] = (b - 128) * f + 128;
    } else {
      const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      d[i] = y + (r - y) * f;
      d[i + 1] = y + (g - y) * f;
      d[i + 2] = y + (b - y) * f;
    }
  }
}

/** A copy of the `width`×`height` block at (x, y). */
function crop(img: Pixels, x: number, y: number, width: number, height: number): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row++) {
    const from = ((y + row) * img.width + x) * 4;
    data.set(img.data.subarray(from, from + width * 4), row * width * 4);
  }
  return { data, width, height };
}

// Premultiplied in place: a float copy would cost 4× the memory; 8-bit
// premultiplication loses a little precision only in nearly transparent pixels.
function premultiply(d: Uint8ClampedArray): void {
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3]! / 255;
    if (a === 1) continue;
    d[i] = d[i]! * a;
    d[i + 1] = d[i + 1]! * a;
    d[i + 2] = d[i + 2]! * a;
  }
}

function unpremultiply(d: Uint8ClampedArray): void {
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3]!;
    if (a === 255 || a === 0) continue;
    const k = 255 / a;
    d[i] = d[i]! * k;
    d[i + 1] = d[i + 1]! * k;
    d[i + 2] = d[i + 2]! * k;
  }
}

/** One horizontal and one vertical box-blur pass of radius `r`, edges clamped. */
function boxBlur({ data, width, height }: Pixels, r: number): void {
  const line = new Float64Array(Math.max(width, height) * 4);
  const pass = (count: number, length: number, index: (line: number, pos: number) => number) => {
    const n = 2 * r + 1;
    for (let l = 0; l < count; l++) {
      for (let p = 0; p < length; p++) {
        const s = index(l, p);
        line[p * 4] = data[s]!;
        line[p * 4 + 1] = data[s + 1]!;
        line[p * 4 + 2] = data[s + 2]!;
        line[p * 4 + 3] = data[s + 3]!;
      }
      const sum = [0, 0, 0, 0];
      const at = (p: number) => Math.min(length - 1, Math.max(0, p)) * 4;
      for (let p = -r; p <= r; p++) for (let c = 0; c < 4; c++) sum[c]! += line[at(p) + c]!;
      for (let p = 0; p < length; p++) {
        const t = index(l, p);
        for (let c = 0; c < 4; c++) data[t + c] = sum[c]! / n;
        const add = at(p + r + 1);
        const sub = at(p - r);
        for (let c = 0; c < 4; c++) sum[c]! += line[add + c]! - line[sub + c]!;
      }
    }
  };
  pass(height, width, (y, x) => (y * width + x) * 4);
  pass(width, height, (x, y) => (y * width + x) * 4);
}

/** Replace each `size`×`size` block by its average colour. */
function pixelate({ data, width, height }: Pixels, size: number): void {
  for (let by = 0; by < height; by += size) {
    for (let bx = 0; bx < width; bx += size) {
      const ey = Math.min(height, by + size);
      const ex = Math.min(width, bx + size);
      const sum = [0, 0, 0, 0];
      for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) for (let c = 0; c < 4; c++) sum[c]! += data[(y * width + x) * 4 + c]!;
      const n = (ey - by) * (ex - bx);
      for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) for (let c = 0; c < 4; c++) data[(y * width + x) * 4 + c] = sum[c]! / n;
    }
  }
}

/** Corner radius in pixels for `percent` of the shorter side; 50% makes a circle or stadium. */
export function cornerRadius(size: Size, percent: number): number {
  const short = Math.min(size.width, size.height);
  return Math.min(short / 2, Math.max(0, Math.round((short * percent) / 100)));
}

/** Size of an image with a frame `border` pixels wide on every side. */
export function framedSize(size: Size, border: number): Size {
  const b = Math.max(0, Math.round(border));
  return { width: size.width + 2 * b, height: size.height + 2 * b };
}

/** The four rectangles of a frame around a `size` image: top, bottom, left, right. */
export function frameRects(size: Size, border: number): [number, number, number, number][] {
  const b = Math.max(0, Math.round(border));
  const { width, height } = framedSize(size, b);
  return [
    [0, 0, width, b],
    [0, height - b, width, b],
    [0, b, b, height - 2 * b],
    [width - b, b, b, height - 2 * b],
  ];
}
