/**
 * Animated GIF writing in our own code (GIF89a).
 *
 * One global palette for the whole animation, built by the PNG quantizer
 * (median cut + k-means) from a mosaic of sampled frames, so colours don't
 * jump between frames. Pixels are mapped to it with optional ordered (Bayer)
 * dithering, which is stable from frame to frame, unlike error diffusion, so
 * still areas stay still. Each frame after the first stores only the
 * rectangle that changed, with unchanged pixels transparent, which is what
 * keeps video GIFs small. LZW with variable code sizes and a clear code when
 * the 4096-entry table fills. Pure; runs in a worker.
 */
import { quantize } from "@/tools/image/png-quant";

export interface GifFrameInput {
  /** RGBA, width × height × 4 (alpha ignored: frames are opaque). */
  rgba: Uint8Array | Uint8ClampedArray;
  /** Hundredths of a second. */
  delay: number;
}

export interface GifEncodeOptions {
  width: number;
  height: number;
  /** Colours in the palette (2–255; one more index is kept for transparency). */
  colours?: number;
  dither?: boolean;
  /** 0 loops forever; any other number plays the animation that many times in total. */
  loop?: number;
  onProgress?: (done: number, total: number) => void;
}

/** Delays in hundredths that add up to the right total for a frame rate (6.67 cs at 15 fps becomes 7, 7, 6, …). */
export function frameDelays(count: number, fps: number): number[] {
  return Array.from({ length: count }, (_, k) => Math.round(((k + 1) * 100) / fps) - Math.round((k * 100) / fps));
}

/** A palette (RGB triples) for all frames, from up to 12 frames sampled evenly and shrunk into one mosaic. */
export function buildPalette(frames: GifFrameInput[], width: number, height: number, colours: number): Uint8Array {
  const samples = Math.min(frames.length, 12);
  const step = Math.max(1, Math.ceil(Math.max(width, height) / 160));
  const sw = Math.ceil(width / step);
  const sh = Math.ceil(height / step);
  const mosaic = new Uint8Array(sw * sh * samples * 4);
  for (let s = 0; s < samples; s++) {
    const f = frames[Math.floor((s * frames.length) / samples)].rgba;
    for (let y = 0; y < sh; y++)
      for (let x = 0; x < sw; x++) {
        const src = (Math.min(height - 1, y * step) * width + Math.min(width - 1, x * step)) * 4;
        const dst = ((s * sh + y) * sw + x) * 4;
        mosaic[dst] = f[src];
        mosaic[dst + 1] = f[src + 1];
        mosaic[dst + 2] = f[src + 2];
        mosaic[dst + 3] = 255;
      }
  }
  const q = quantize(mosaic, sw, sh * samples, colours, false);
  const n = q.palette.length / 4;
  const rgb = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) rgb.set(q.palette.subarray(i * 4, i * 4 + 3), i * 3);
  return rgb;
}

/** Nearest palette entry, cached on 6 bits per channel. */
function mapper(palette: Uint8Array) {
  const n = palette.length / 3;
  const cache = new Int16Array(1 << 18).fill(-1);
  return (r: number, g: number, b: number) => {
    const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
    const hit = cache[key];
    if (hit >= 0) return hit;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < n; i++) {
      const dr = palette[i * 3] - r;
      const dg = palette[i * 3 + 1] - g;
      const db = palette[i * 3 + 2] - b;
      // Weighted for the eye: green matters most, blue least.
      const d = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    cache[key] = best;
    return best;
  };
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v / 16 - 0.5) * 24);

export function mapFrame(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number, palette: Uint8Array, dither: boolean, nearest = mapper(palette)): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const o = i * 4;
      const t = dither ? BAYER[((y & 3) << 2) | (x & 3)] : 0;
      const c = (v: number) => (v + t < 0 ? 0 : v + t > 255 ? 255 : v + t);
      out[i] = nearest(c(rgba[o]), c(rgba[o + 1]), c(rgba[o + 2]));
    }
  return out;
}

/** GIF LZW: codes packed least-significant bit first, in sub-blocks of at most 255 bytes. */
export function lzwEncode(indices: Uint8Array, minCodeSize: number): Uint8Array {
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  const out: number[] = [];
  let cur = 0;
  let bits = 0;
  let size = minCodeSize + 1;
  const emit = (code: number) => {
    cur |= code << bits;
    bits += size;
    while (bits >= 8) {
      out.push(cur & 255);
      cur >>>= 8;
      bits -= 8;
    }
  };
  // Dictionary: (prefix code << 8 | next index) → code, open addressing.
  const HASH = 1 << 13;
  const keys = new Int32Array(HASH);
  const vals = new Int16Array(HASH);
  let next = eoi + 1;
  const reset = () => {
    keys.fill(-1);
    next = eoi + 1;
    size = minCodeSize + 1;
  };
  reset();
  emit(clear);
  if (!indices.length) {
    emit(eoi);
    if (bits) out.push(cur & 255);
    return subBlocks(out);
  }
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    let h = ((key * 2654435761) >>> 19) & (HASH - 1);
    while (keys[h] !== -1 && keys[h] !== key) h = (h + 1) & (HASH - 1);
    if (keys[h] === key) {
      prefix = vals[h];
      continue;
    }
    emit(prefix);
    if (next < 4096) {
      keys[h] = key;
      vals[h] = next++;
      // The decoder widens one code later than the encoder adds the entry.
      if (next > 1 << size && size < 12) size++;
    } else {
      emit(clear);
      reset();
    }
    prefix = k;
  }
  emit(prefix);
  emit(eoi);
  if (bits) out.push(cur & 255);
  return subBlocks(out);
}

function subBlocks(data: number[]): Uint8Array {
  const out = new Uint8Array(data.length + Math.ceil(data.length / 255) + 1);
  let o = 0;
  for (let i = 0; i < data.length; i += 255) {
    const n = Math.min(255, data.length - i);
    out[o++] = n;
    for (let j = 0; j < n; j++) out[o++] = data[i + j];
  }
  out[o++] = 0;
  return out.subarray(0, o);
}

export function encodeGif(frames: GifFrameInput[], o: GifEncodeOptions): Uint8Array {
  const { width, height } = o;
  if (!frames.length || width < 1 || height < 1 || width > 65535 || height > 65535) throw new RangeError("nothing to encode");
  const colours = Math.max(2, Math.min(255, o.colours ?? 255));
  const palette = buildPalette(frames, width, height, colours);
  const used = palette.length / 3;
  const transparent = used; // one index past the colours
  const tableBits = Math.max(1, Math.ceil(Math.log2(used + 1)));
  const tableSize = 1 << tableBits;
  const minCode = Math.max(2, tableBits);
  const parts: Uint8Array[] = [];
  const bytes = (...v: number[]) => parts.push(Uint8Array.from(v));
  const u16 = (n: number) => [n & 255, (n >> 8) & 255];

  parts.push(new TextEncoder().encode("GIF89a"));
  bytes(...u16(width), ...u16(height), 0x80 | ((tableBits - 1) << 4) | (tableBits - 1), 0, 0);
  const table = new Uint8Array(tableSize * 3);
  table.set(palette);
  parts.push(table);
  if (o.loop === undefined || o.loop === 0 || o.loop > 1) {
    // NETSCAPE2.0: repetitions after the first play (0 = forever).
    bytes(0x21, 0xff, 11, ...Array.from("NETSCAPE2.0", (c) => c.charCodeAt(0)), 3, 1, ...u16(o.loop ? o.loop - 1 : 0), 0);
  }

  const nearest = mapper(palette);
  let prev: Uint8Array | null = null;
  frames.forEach((f, n) => {
    const idx = mapFrame(f.rgba, width, height, palette, o.dither ?? true, nearest);
    let x0 = 0;
    let y0 = 0;
    let x1 = width - 1;
    let y1 = height - 1;
    let data = idx;
    let useTransparency = false;
    if (prev) {
      // Bounding box of what changed.
      x0 = width;
      y0 = height;
      x1 = -1;
      y1 = -1;
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++)
          if (idx[y * width + x] !== prev[y * width + x]) {
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
          }
      if (x1 < 0) {
        // Nothing changed: a 1 × 1 transparent frame keeps the timing.
        x0 = x1 = y0 = y1 = 0;
      }
      const w = x1 - x0 + 1;
      const h = y1 - y0 + 1;
      data = new Uint8Array(w * h);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const i = (y0 + y) * width + x0 + x;
          data[y * w + x] = idx[i] === prev[i] ? transparent : idx[i];
        }
      useTransparency = true;
    }
    // Graphic control: disposal 1 (keep), delay, transparency.
    bytes(0x21, 0xf9, 4, (1 << 2) | (useTransparency ? 1 : 0), ...u16(Math.max(0, Math.min(65535, Math.round(f.delay)))), useTransparency ? transparent : 0, 0);
    bytes(0x2c, ...u16(x0), ...u16(y0), ...u16(x1 - x0 + 1), ...u16(y1 - y0 + 1), 0);
    bytes(minCode);
    parts.push(lzwEncode(data, minCode));
    prev = idx;
    o.onProgress?.(n + 1, frames.length);
  });
  bytes(0x3b);
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let p = 0;
  for (const part of parts) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}
