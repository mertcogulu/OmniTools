/**
 * Pure pixel operations for the image tools (unit-tested): quarter-turn
 * rotation sizes, the canvas transform for rotating and flipping, and
 * per-pixel colour filters on RGBA data.
 */
import type { Size } from "./geometry";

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
