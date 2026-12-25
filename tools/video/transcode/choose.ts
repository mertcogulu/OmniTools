/**
 * Encoder choices for re-encoding: codec strings with the right level for the picture, the first
 * one this browser can encode, bitrates for each quality, and the output picture geometry.
 */

export type Family = "avc" | "vp9" | "vp8";
export type Quality = "small" | "balanced" | "high" | "keep";

// H.264 levels (ITU-T H.264 table A-1): macroblocks per frame and per second.
const AVC_LEVELS: [number, number, number][] = [
  [30, 1620, 40500],
  [31, 3600, 108000],
  [32, 5120, 216000],
  [40, 8192, 245760],
  [42, 8704, 522240],
  [50, 22080, 589824],
  [51, 36864, 983040],
  [52, 36864, 2073600],
  [60, 139264, 4177920],
  [62, 139264, 16711680],
];
// VP9 levels (VP9 bitstream annex A): luma samples per picture.
const VP9_LEVELS: [number, number][] = [
  [10, 36864],
  [11, 73728],
  [20, 122880],
  [21, 245760],
  [30, 552960],
  [31, 983040],
  [40, 2228224],
  [50, 8912896],
  [60, 35651584],
];

const hex = (n: number) => n.toString(16).padStart(2, "0");

export function avcLevel(width: number, height: number, fps: number): number {
  const mbs = Math.ceil(width / 16) * Math.ceil(height / 16);
  return (AVC_LEVELS.find(([, fs, rate]) => mbs <= fs && mbs * fps <= rate) ?? AVC_LEVELS[AVC_LEVELS.length - 1])[0];
}
export function vp9Level(width: number, height: number): number {
  return (VP9_LEVELS.find(([, size]) => width * height <= size) ?? VP9_LEVELS[VP9_LEVELS.length - 1])[0];
}

/** Codec strings to try for a family, best first. */
export function candidates(family: Family, width: number, height: number, fps: number): string[] {
  if (family === "avc") {
    const level = hex(avcLevel(width, height, fps));
    // High, Main, Constrained Baseline: hardware encoders support different ones.
    return [`avc1.6400${level}`, `avc1.4d00${level}`, `avc1.42e0${level}`];
  }
  if (family === "vp9") return [`vp09.00.${String(vp9Level(width, height)).padStart(2, "0")}.08`];
  return ["vp8"];
}

/** Bits per pixel per frame for each quality, for H.264; VP9 needs less, VP8 more. */
const BPP: Record<Exclude<Quality, "keep">, number> = { small: 0.05, balanced: 0.08, high: 0.12 };
const FAMILY_FACTOR: Record<Family, number> = { avc: 1, vp9: 0.75, vp8: 1.25 };

/**
 * Video bitrate. `source` is the source video's bitrate scaled to the output picture size: a
 * quality preset never asks for more than that (re-encoding cannot add detail), and "keep" stays
 * close to it within sensible bounds.
 */
export function videoBitrate(family: Family, quality: Quality, width: number, height: number, fps: number, source: number): number {
  const perBpp = width * height * Math.min(fps, 60) * FAMILY_FACTOR[family];
  const floor = 0.03 * perBpp;
  if (quality === "keep") {
    const v = source > 0 ? source : 0.1 * perBpp;
    return Math.round(Math.min(Math.max(v, 0.06 * perBpp), 0.25 * perBpp));
  }
  let v = BPP[quality] * perBpp;
  // Below the source's own rate (a compressed copy should be smaller); a floor only when it is unknown.
  if (source > 0) v = Math.min(v, source * (quality === "high" ? 0.9 : quality === "balanced" ? 0.7 : 0.5));
  else v = Math.max(v, floor);
  return Math.round(Math.max(v, 20_000));
}

export interface Crop {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Geometry {
  /** The decoded picture as shown before any edit (pixel aspect applied, not yet turned). */
  shownWidth: number;
  shownHeight: number;
  /** Clockwise turn from the file's rotation setting. */
  rotation: number;
  /** The region kept, in the turned picture's pixels. */
  crop: Crop;
  flipH: boolean;
  flipV: boolean;
  /** Output size: even numbers. */
  width: number;
  height: number;
  /** Where the picture lands in the output; smaller than it when black bars are added. */
  place: Crop;
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** The turned picture's size. */
export function turned(width: number, height: number, rotation: number): [number, number] {
  return rotation === 90 || rotation === 270 ? [height, width] : [width, height];
}

/**
 * The output picture: `fit` is a box the result fits in (keeping the shape), or exact sizes when
 * `exact` is set. Without either the result keeps the cropped size (rounded to even numbers).
 * `pad` is an output size the picture is fitted into, centred, with black bars around it.
 */
export function geometry(o: { shownWidth: number; shownHeight: number; rotation: number; crop?: Crop | null; flipH?: boolean; flipV?: boolean; fit?: { width: number; height: number } | null; exact?: boolean; pad?: { width: number; height: number } | null }): Geometry {
  const [tw, th] = turned(o.shownWidth, o.shownHeight, o.rotation);
  const c = o.crop ?? { x: 0, y: 0, width: tw, height: th };
  const crop = { x: Math.max(0, Math.min(tw - 2, c.x)), y: Math.max(0, Math.min(th - 2, c.y)), width: 0, height: 0 };
  crop.width = Math.max(2, Math.min(tw - crop.x, c.width));
  crop.height = Math.max(2, Math.min(th - crop.y, c.height));
  let width = crop.width;
  let height = crop.height;
  if (o.fit && o.exact) {
    width = o.fit.width;
    height = o.fit.height;
  } else if (o.fit) {
    const scale = Math.min(1, o.fit.width / width, o.fit.height / height);
    width *= scale;
    height *= scale;
  }
  if (o.pad) {
    const W = even(o.pad.width);
    const H = even(o.pad.height);
    const scale = Math.min(W / crop.width, H / crop.height);
    const w = Math.min(W, even(crop.width * scale));
    const h = Math.min(H, even(crop.height * scale));
    const place = { x: (W - w) / 2, y: (H - h) / 2, width: w, height: h };
    return { shownWidth: o.shownWidth, shownHeight: o.shownHeight, rotation: o.rotation, crop, flipH: !!o.flipH, flipV: !!o.flipV, width: W, height: H, place };
  }
  const W = even(width);
  const H = even(height);
  return { shownWidth: o.shownWidth, shownHeight: o.shownHeight, rotation: o.rotation, crop, flipH: !!o.flipH, flipV: !!o.flipV, width: W, height: H, place: { x: 0, y: 0, width: W, height: H } };
}

/** True when the picture doesn't fill the output, so the bars must be painted. */
export const padded = (g: Geometry) => g.place.width !== g.width || g.place.height !== g.height;

/** True when frames can go to the encoder as decoded, with no drawing. */
export function untouched(g: Geometry, codedWidth: number, codedHeight: number): boolean {
  return !padded(g) && g.rotation === 0 && !g.flipH && !g.flipV && g.crop.x === 0 && g.crop.y === 0 && g.crop.width === g.shownWidth && g.crop.height === g.shownHeight && g.width === codedWidth && g.height === codedHeight && g.shownWidth === codedWidth && g.shownHeight === codedHeight;
}

/**
 * The 2D canvas transform that draws the shown picture (shownWidth × shownHeight at 0,0) turned,
 * cropped, flipped and scaled into the output: [a, b, c, d, e, f] as for setTransform.
 */
export function drawMatrix(g: Geometry): [number, number, number, number, number, number] {
  // Compose right to left: output ← flip ← scale/crop ← turn ← picture.
  type M = [number, number, number, number, number, number];
  const mul = (p: M, q: M): M => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3], p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];
  const W = g.width;
  const H = g.height;
  const flip: M = [g.flipH ? -1 : 1, 0, 0, g.flipV ? -1 : 1, g.flipH ? W : 0, g.flipV ? H : 0];
  const sx = g.place.width / g.crop.width;
  const sy = g.place.height / g.crop.height;
  const scale: M = [sx, 0, 0, sy, g.place.x - g.crop.x * sx, g.place.y - g.crop.y * sy];
  const w = g.shownWidth;
  const h = g.shownHeight;
  const turn: M = g.rotation === 90 ? [0, 1, -1, 0, h, 0] : g.rotation === 180 ? [-1, 0, 0, -1, w, h] : g.rotation === 270 ? [0, -1, 1, 0, 0, w] : [1, 0, 0, 1, 0, 0];
  return mul(mul(flip, scale), turn);
}
