/**
 * Lossy PNG compression in our own code: reduce an RGBA image to at most 256
 * colours (median cut on a 5-bit histogram, refined by k-means, optional
 * Floyd–Steinberg dithering) and write it as an indexed PNG. An image that
 * already has few enough colours is stored with its exact palette, losslessly.
 */
import { zlibSync } from "fflate";
import { crc32 } from "@/tools/archive/zip-reader";

export interface Quantized {
  /** RGBA entries, 4 bytes each. Entries with alpha < 255 come first. */
  palette: Uint8Array;
  /** One palette index per pixel. */
  indices: Uint8Array;
  /** True when every pixel kept its exact colour. */
  exact: boolean;
}

const KEY_BITS = 5;
const KEYS = 1 << (KEY_BITS * 4);
/** Alpha differences count a little more than colour ones: edges show them. */
const ALPHA_WEIGHT = 1.5;

const keyOf = (r: number, g: number, b: number, a: number) => ((r >> 3) << 15) | ((g >> 3) << 10) | ((b >> 3) << 5) | (a >> 3);

/** Exact colours, if there are at most `max` (fully transparent pixels count as one). */
function exactColours(rgba: Uint8Array | Uint8ClampedArray, max: number): Map<number, number> | null {
  const map = new Map<number, number>();
  const v = new Uint32Array(rgba.buffer, rgba.byteOffset, rgba.length >> 2);
  for (let i = 0; i < v.length; i++) {
    const c = rgba[i * 4 + 3] === 0 ? 0 : v[i]!;
    if (!map.has(c)) {
      if (map.size >= max) return null;
      map.set(c, map.size);
    }
  }
  return map;
}

interface Bucket {
  count: number;
  c: [number, number, number, number];
}

function distance(p: ArrayLike<number>, i: number, r: number, g: number, b: number, a: number): number {
  const dr = p[i]! - r;
  const dg = p[i + 1]! - g;
  const db = p[i + 2]! - b;
  const da = (p[i + 3]! - a) * ALPHA_WEIGHT;
  return dr * dr + dg * dg + db * db + da * da;
}

function nearest(palette: Float64Array, n: number, r: number, g: number, b: number, a: number, skip: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let j = 0; j < n; j++) {
    if (j === skip) continue;
    const d = distance(palette, j * 4, r, g, b, a);
    if (d < bestD) {
      bestD = d;
      best = j;
    }
  }
  return best;
}

/** Median cut over the histogram buckets, then a few k-means passes. */
function buildPalette(buckets: Bucket[], target: number): Float64Array {
  type Box = { items: Bucket[]; count: number };
  const boxes: Box[] = [{ items: buckets, count: buckets.reduce((s, b) => s + b.count, 0) }];
  const range = (box: Box) => {
    let best = -1;
    let channel = 0;
    for (let ch = 0; ch < 4; ch++) {
      let lo = Infinity;
      let hi = -Infinity;
      for (const it of box.items) {
        lo = Math.min(lo, it.c[ch]!);
        hi = Math.max(hi, it.c[ch]!);
      }
      const span = (hi - lo) * (ch === 3 ? ALPHA_WEIGHT : 1);
      if (span > best) {
        best = span;
        channel = ch;
      }
    }
    return { span: best, channel };
  };
  while (boxes.length < target) {
    let pick = -1;
    let score = 0;
    let channel = 0;
    boxes.forEach((box, i) => {
      if (box.items.length < 2) return;
      const r = range(box);
      const s = r.span * Math.sqrt(box.count);
      if (s > score) {
        score = s;
        pick = i;
        channel = r.channel;
      }
    });
    if (pick < 0) break;
    const box = boxes[pick]!;
    box.items.sort((x, y) => x.c[channel]! - y.c[channel]!);
    let acc = 0;
    let cut = 1;
    for (let i = 0; i < box.items.length - 1; i++) {
      acc += box.items[i]!.count;
      cut = i + 1;
      if (acc * 2 >= box.count) break;
    }
    const left = box.items.slice(0, cut);
    const right = box.items.slice(cut);
    const sum = (list: Bucket[]) => list.reduce((s, b) => s + b.count, 0);
    boxes.splice(pick, 1, { items: left, count: sum(left) }, { items: right, count: sum(right) });
  }
  const n = boxes.length;
  const palette = new Float64Array(n * 4);
  const mean = (items: Bucket[], out: Float64Array, o: number) => {
    let w = 0;
    const s = [0, 0, 0, 0];
    for (const it of items) {
      w += it.count;
      for (let ch = 0; ch < 4; ch++) s[ch]! += it.c[ch]! * it.count;
    }
    for (let ch = 0; ch < 4; ch++) out[o + ch] = w ? s[ch]! / w : 0;
  };
  boxes.forEach((box, j) => mean(box.items, palette, j * 4));
  // k-means refinement on the buckets.
  for (let pass = 0; pass < 3; pass++) {
    const sums = new Float64Array(n * 5);
    for (const it of buckets) {
      const j = nearest(palette, n, it.c[0], it.c[1], it.c[2], it.c[3], -1);
      sums[j * 5] += it.count;
      for (let ch = 0; ch < 4; ch++) sums[j * 5 + 1 + ch] += it.c[ch]! * it.count;
    }
    for (let j = 0; j < n; j++) {
      const w = sums[j * 5]!;
      if (w) for (let ch = 0; ch < 4; ch++) palette[j * 4 + ch] = sums[j * 5 + 1 + ch]! / w;
    }
  }
  return palette;
}

/** Order entries so the ones with alpha < 255 come first (shorter tRNS chunk); returns RGBA bytes and old → new map. */
function finishPalette(entries: number[][]): { bytes: Uint8Array; order: Uint8Array } {
  const idx = entries.map((_, i) => i).sort((x, y) => Number(entries[x]![3] === 255) - Number(entries[y]![3] === 255) || x - y);
  const bytes = new Uint8Array(entries.length * 4);
  const order = new Uint8Array(entries.length);
  idx.forEach((old, i) => {
    bytes.set(entries[old]!, i * 4);
    order[old] = i;
  });
  return { bytes, order };
}

/**
 * Reduce `rgba` (width × height pixels) to at most `colours` (2–256).
 * `dither` spreads the rounding error to neighbours (smoother gradients, larger file).
 */
export function quantize(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number, colours: number, dither: boolean): Quantized {
  const max = Math.max(2, Math.min(256, Math.round(colours)));
  const pixels = width * height;
  const indices = new Uint8Array(pixels);

  const exact = exactColours(rgba, max);
  if (exact) {
    const entries: number[][] = [];
    for (const c of exact.keys()) entries.push([c & 255, (c >>> 8) & 255, (c >>> 16) & 255, c >>> 24]);
    // Uint32 view is little-endian on every platform browsers run on.
    const { bytes, order } = finishPalette(entries);
    const v = new Uint32Array(rgba.buffer, rgba.byteOffset, pixels);
    for (let i = 0; i < pixels; i++) indices[i] = order[exact.get(rgba[i * 4 + 3] === 0 ? 0 : v[i]!)!]!;
    return { palette: bytes, indices, exact: true };
  }

  // Histogram of visible pixels on 5 bits per channel.
  const counts = new Uint32Array(KEYS);
  let transparent = false;
  for (let i = 0; i < pixels; i++) {
    const o = i * 4;
    if (rgba[o + 3] === 0) transparent = true;
    else counts[keyOf(rgba[o]!, rgba[o + 1]!, rgba[o + 2]!, rgba[o + 3]!)]!++;
  }
  const slot = new Int32Array(KEYS).fill(-1);
  const buckets: Bucket[] = [];
  for (let k = 0; k < KEYS; k++) if (counts[k]) {
    slot[k] = buckets.length;
    buckets.push({ count: counts[k]!, c: [0, 0, 0, 0] });
  }
  for (let i = 0; i < pixels; i++) {
    const o = i * 4;
    if (rgba[o + 3] === 0) continue;
    const b = buckets[slot[keyOf(rgba[o]!, rgba[o + 1]!, rgba[o + 2]!, rgba[o + 3]!)]!]!;
    for (let ch = 0; ch < 4; ch++) b.c[ch]! += rgba[o + ch]!;
  }
  for (const b of buckets) for (let ch = 0; ch < 4; ch++) b.c[ch] = b.c[ch]! / b.count;

  const visible = transparent ? max - 1 : max;
  let palette = buckets.length ? buildPalette(buckets, Math.max(1, visible)) : new Float64Array(0);
  let n = palette.length / 4;
  const clear = transparent ? n : -1;
  if (transparent) {
    const p = new Float64Array((n + 1) * 4);
    p.set(palette);
    palette = p;
    n += 1;
  }
  const entries: number[][] = [];
  for (let j = 0; j < n; j++) entries.push([0, 1, 2, 3].map((ch) => (j === clear ? 0 : Math.round(palette[j * 4 + ch]!))));
  // Match against the rounded values that are actually written.
  for (let j = 0; j < n; j++) for (let ch = 0; ch < 4; ch++) palette[j * 4 + ch] = entries[j]![ch]!;
  const { bytes, order } = finishPalette(entries);

  // Nearest entry per 5-bit cell, filled on demand from the cell's centre.
  const cache = new Int16Array(KEYS).fill(-1);
  const lookup = (r: number, g: number, b: number, a: number) => {
    const k = keyOf(r, g, b, a);
    let j = cache[k]!;
    if (j < 0) {
      j = nearest(palette, n, (r & 0xf8) | 4, (g & 0xf8) | 4, (b & 0xf8) | 4, (a & 0xf8) | 4, clear);
      cache[k] = j;
    }
    return j;
  };

  if (!dither) {
    for (let i = 0; i < pixels; i++) {
      const o = i * 4;
      indices[i] = order[rgba[o + 3] === 0 ? clear : lookup(rgba[o]!, rgba[o + 1]!, rgba[o + 2]!, rgba[o + 3]!)]!;
    }
    return { palette: bytes, indices, exact: false };
  }

  // Floyd–Steinberg on colour (not alpha), error damped to 3/4 to limit noise.
  const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);
  let cur = new Float32Array((width + 2) * 3);
  let next = new Float32Array((width + 2) * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const o = i * 4;
      const a = rgba[o + 3]!;
      if (a === 0) {
        indices[i] = order[clear]!;
        continue;
      }
      const e = (x + 1) * 3;
      const r = clamp(rgba[o]! + cur[e]!);
      const g = clamp(rgba[o + 1]! + cur[e + 1]!);
      const b = clamp(rgba[o + 2]! + cur[e + 2]!);
      const j = lookup(r, g, b, a);
      indices[i] = order[j]!;
      const err = [r - palette[j * 4]!, g - palette[j * 4 + 1]!, b - palette[j * 4 + 2]!];
      for (let ch = 0; ch < 3; ch++) {
        const d = err[ch]! * 0.75;
        cur[e + 3 + ch]! += (d * 7) / 16;
        next[e - 3 + ch]! += (d * 3) / 16;
        next[e + ch]! += (d * 5) / 16;
        next[e + 3 + ch]! += d / 16;
      }
    }
    [cur, next] = [next, cur];
    next.fill(0);
  }
  return { palette: bytes, indices, exact: false };
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** Bit depth for a palette size: 1, 2, 4 or 8. */
export const bitDepthFor = (n: number) => (n <= 2 ? 1 : n <= 4 ? 2 : n <= 16 ? 4 : 8);

/** Write an indexed (colour type 3) PNG. */
export function encodeIndexedPng(width: number, height: number, q: Pick<Quantized, "palette" | "indices">): Uint8Array {
  const n = q.palette.length / 4;
  const depth = bitDepthFor(n);
  const stride = Math.ceil((width * depth) / 8);
  const raw = new Uint8Array((stride + 1) * height);
  const perByte = 8 / depth;
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1) + 1; // filter byte 0 (none) stays 0
    for (let x = 0; x < width; x++) {
      const idx = q.indices[y * width + x]!;
      if (depth === 8) raw[row + x] = idx;
      else raw[row + Math.floor(x / perByte)]! |= idx << ((perByte - 1 - (x % perByte)) * depth);
    }
  }
  const ihdr = new Uint8Array(13);
  const hv = new DataView(ihdr.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  ihdr[8] = depth;
  ihdr[9] = 3;
  const plte = new Uint8Array(n * 3);
  let alphaEntries = 0;
  for (let j = 0; j < n; j++) {
    plte.set(q.palette.subarray(j * 4, j * 4 + 3), j * 3);
    if (q.palette[j * 4 + 3] !== 255) alphaEntries = j + 1;
  }
  const trns = new Uint8Array(alphaEntries);
  for (let j = 0; j < alphaEntries; j++) trns[j] = q.palette[j * 4 + 3]!;
  const parts = [
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("PLTE", plte),
    ...(alphaEntries ? [chunk("tRNS", trns)] : []),
    chunk("IDAT", zlibSync(raw, { level: 9 })),
    chunk("IEND", new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Quantize and encode in one step. */
export function compressPng(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number, colours: number, dither: boolean): { png: Uint8Array; colours: number; exact: boolean } {
  const q = quantize(rgba, width, height, colours, dither);
  return { png: encodeIndexedPng(width, height, q), colours: q.palette.length / 4, exact: q.exact };
}
