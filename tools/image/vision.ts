/**
 * Colour-vision simulation (Machado, Oliveira & Fernandes 2009, severity 1.0,
 * applied in linear RGB) and dominant colours by k-means (unit-tested).
 */

export type Deficiency = "protanopia" | "deuteranopia" | "tritanopia" | "achromatopsia";
export const DEFICIENCIES: Deficiency[] = ["protanopia", "deuteranopia", "tritanopia", "achromatopsia"];

type M3 = [number, number, number, number, number, number, number, number, number];
export const MACHADO: Record<Exclude<Deficiency, "achromatopsia">, M3> = {
  protanopia: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  deuteranopia: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
  tritanopia: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039],
};

const TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
// Linear → sRGB byte through a 4096-step table (error well under one byte).
const STEPS = 4096;
const TO_SRGB = new Uint8ClampedArray(STEPS + 1);
for (let i = 0; i <= STEPS; i++) {
  const l = i / STEPS;
  TO_SRGB[i] = Math.round((l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055) * 255);
}
const enc = (l: number) => TO_SRGB[Math.round(Math.min(1, Math.max(0, l)) * STEPS)]!;

/** Simulate a colour-vision deficiency in place on RGBA pixel data; alpha is kept. */
export function simulate(data: Uint8ClampedArray, kind: Deficiency): void {
  if (kind === "achromatopsia") {
    for (let i = 0; i < data.length; i += 4) {
      const y = enc(0.2126 * TO_LINEAR[data[i]!]! + 0.7152 * TO_LINEAR[data[i + 1]!]! + 0.0722 * TO_LINEAR[data[i + 2]!]!);
      data[i] = data[i + 1] = data[i + 2] = y;
    }
    return;
  }
  const [a, b, c, d, e, f, g, h, k] = MACHADO[kind];
  for (let i = 0; i < data.length; i += 4) {
    const r = TO_LINEAR[data[i]!]!;
    const gr = TO_LINEAR[data[i + 1]!]!;
    const bl = TO_LINEAR[data[i + 2]!]!;
    data[i] = enc(a * r + b * gr + c * bl);
    data[i + 1] = enc(d * r + e * gr + f * bl);
    data[i + 2] = enc(g * r + h * gr + k * bl);
  }
}

export interface Dominant {
  r: number;
  g: number;
  b: number;
  /** Share of the sampled opaque pixels, 0–1. */
  share: number;
}

/** A small seeded PRNG (mulberry32) so results don't change between runs. */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The `k` main colours of an image: k-means (k-means++ start, fixed seed) on up to
 * `maxSamples` evenly spaced opaque pixels. Fewer colours come back when the image has fewer.
 */
export function dominantColors(data: Uint8ClampedArray, k: number, maxSamples = 20000): Dominant[] {
  const total = data.length / 4;
  const stride = Math.max(1, Math.floor(total / maxSamples));
  const pts: number[] = [];
  for (let p = 0; p < total; p += stride) {
    const i = p * 4;
    if (data[i + 3]! >= 128) pts.push(data[i]!, data[i + 1]!, data[i + 2]!);
  }
  const n = pts.length / 3;
  if (!n) return [];
  const rand = rng(12345);
  const dist = (i: number, c: number[], j: number) => {
    const dr = pts[i * 3]! - c[j * 3]!;
    const dg = pts[i * 3 + 1]! - c[j * 3 + 1]!;
    const db = pts[i * 3 + 2]! - c[j * 3 + 2]!;
    return dr * dr + dg * dg + db * db;
  };
  // k-means++ initialisation.
  const centres: number[] = [];
  const first = Math.floor(rand() * n);
  centres.push(pts[first * 3]!, pts[first * 3 + 1]!, pts[first * 3 + 2]!);
  const best = new Float64Array(n).fill(Infinity);
  while (centres.length / 3 < k) {
    const j = centres.length / 3 - 1;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      best[i] = Math.min(best[i]!, dist(i, centres, j));
      sum += best[i]!;
    }
    if (sum === 0) break; // fewer distinct colours than k
    let target = rand() * sum;
    let pick = n - 1;
    for (let i = 0; i < n; i++) {
      target -= best[i]!;
      if (target <= 0) {
        pick = i;
        break;
      }
    }
    centres.push(pts[pick * 3]!, pts[pick * 3 + 1]!, pts[pick * 3 + 2]!);
  }
  const K = centres.length / 3;
  const assign = new Int32Array(n);
  for (let iter = 0; iter < 30; iter++) {
    let moved = false;
    for (let i = 0; i < n; i++) {
      let bj = 0;
      let bd = Infinity;
      for (let j = 0; j < K; j++) {
        const d = dist(i, centres, j);
        if (d < bd) {
          bd = d;
          bj = j;
        }
      }
      if (assign[i] !== bj) {
        assign[i] = bj;
        moved = true;
      }
    }
    const sums = new Float64Array(K * 4);
    for (let i = 0; i < n; i++) {
      const j = assign[i]!;
      sums[j * 4] += pts[i * 3]!;
      sums[j * 4 + 1] += pts[i * 3 + 1]!;
      sums[j * 4 + 2] += pts[i * 3 + 2]!;
      sums[j * 4 + 3] += 1;
    }
    for (let j = 0; j < K; j++) {
      const c = sums[j * 4 + 3]!;
      if (c) for (let q = 0; q < 3; q++) centres[j * 3 + q] = sums[j * 4 + q]! / c;
    }
    if (!moved && iter > 0) break;
  }
  const counts = new Array<number>(K).fill(0);
  for (let i = 0; i < n; i++) counts[assign[i]!]!++;
  return counts
    .map((count, j) => ({ r: Math.round(centres[j * 3]!), g: Math.round(centres[j * 3 + 1]!), b: Math.round(centres[j * 3 + 2]!), share: count / n }))
    .filter((c) => c.share > 0)
    .sort((a, b) => b.share - a.share);
}
