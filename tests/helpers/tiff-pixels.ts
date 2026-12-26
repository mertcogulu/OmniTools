/**
 * The pictures inside tests/fixtures/tiff/, as formulas (the same ones
 * scripts/generate-tiff-fixtures.mjs writes), so decoded pixels can be checked exactly.
 */

export type Pixel = [number, number, number, number];

export const RGB = { width: 64, height: 48, at: (x: number, y: number): Pixel => [x * 4, y * 5, ((x + y) * 2) & 255, 255] };
export const RGBA = { width: 40, height: 30, at: (x: number, y: number): Pixel => [x * 6, y * 8, 200, 255 - x * 6] };
/** 16-bit grey, read as 8-bit: round(v / 65535 · 255). */
export const GRAY16 = {
  width: 50,
  height: 20,
  at: (x: number, y: number): Pixel => {
    const v = Math.round(((x * 1300 + y * 7) / 65535) * 255);
    return [v, v, v, 255];
  },
};
/** Palette entries are 16-bit; 17k·257 / 65535 · 255 = 17k exactly. */
export const PALETTE = {
  width: 32,
  height: 16,
  at: (x: number): Pixel => {
    const k = x % 16;
    return [17 * k, 255 - 17 * k, 128, 255];
  },
};
export const BILEVEL = {
  width: 200,
  height: 80,
  black: (x: number, y: number): boolean =>
    x < 2 || y < 2 || x >= 198 || y >= 78 || (y >= 10 && y < 30 && x >= 10 && (x - 10) % (2 + ((x - 10) >> 4)) === 0 && x < 150) || (y >= 40 && y < 70 && x >= 20 && x < 100 && ((x >> 2) + (y >> 2)) % 2 === 0) || (y >= 45 && y < 50 && x >= 120 && x < 190),
};
/** CMYK: r = (1 − c)(1 − k) and so on, in 0–1, then to 8-bit. */
export const CMYK = {
  width: 20,
  height: 10,
  at: (x: number, y: number): Pixel => {
    const k = 40 / 255;
    const to8 = (v: number) => Math.round(v * 255);
    return [to8((1 - (x * 12) / 255) * (1 - k)), to8((1 - (y * 25) / 255) * (1 - k)), to8(1 - k), 255];
  },
};
export const FLOAT = {
  width: 16,
  height: 8,
  at: (x: number): Pixel => {
    const v = Math.round((x / 15) * 255);
    return [v, v, v, 255];
  },
};
