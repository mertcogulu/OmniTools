/**
 * Lossless PNG writer for RGBA pixels (own code). Picks the smallest colour type that keeps
 * every pixel exactly (1-bit or 8-bit grey, grey with alpha, RGB, RGBA), filters each row
 * adaptively and records the resolution (pHYs) when it is known. A canvas would premultiply
 * alpha and round half-transparent colours; this doesn't.
 */
import { zlibSync } from "fflate";
import { crc32 } from "@/tools/archive/zip-reader";

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

export type PngColour = "bilevel" | "grey" | "grey-alpha" | "rgb" | "rgba";

/** The smallest colour type that holds these pixels exactly. */
export function pngColourFor(rgba: Uint8Array | Uint8ClampedArray): PngColour {
  let grey = true;
  let opaque = true;
  let bilevel = true;
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i]!;
    if (r !== rgba[i + 1] || r !== rgba[i + 2]) {
      grey = false;
      bilevel = false;
    } else if (r !== 0 && r !== 255) bilevel = false;
    if (rgba[i + 3] !== 255) {
      opaque = false;
      bilevel = false;
    }
    if (!grey && !opaque) break;
  }
  return bilevel ? "bilevel" : grey ? (opaque ? "grey" : "grey-alpha") : opaque ? "rgb" : "rgba";
}

const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** Encodes RGBA pixels as a PNG. `dpi` (pixels per inch) is written as pHYs when given. */
export function encodePng(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number, options: { dpi?: number | null; colour?: PngColour } = {}): Uint8Array {
  const colour = options.colour ?? pngColourFor(rgba);
  const [type, depth, channels] = { bilevel: [0, 1, 1], grey: [0, 8, 1], "grey-alpha": [4, 8, 2], rgb: [2, 8, 3], rgba: [6, 8, 4] }[colour] as [number, number, number];
  const stride = depth === 1 ? Math.ceil(width / 8) : width * channels;
  const bpp = Math.max(1, (channels * depth) >> 3);
  const raw = new Uint8Array((stride + 1) * height);
  let prev = new Uint8Array(stride);
  let line = new Uint8Array(stride);
  const trial = new Uint8Array(stride);
  const best = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    line.fill(0);
    for (let x = 0; x < width; x++) {
      const s = (y * width + x) * 4;
      if (depth === 1) {
        if (rgba[s]! >= 128) line[x >> 3]! |= 0x80 >> (x & 7);
      } else if (channels === 1) line[x] = rgba[s]!;
      else if (channels === 2) {
        line[x * 2] = rgba[s]!;
        line[x * 2 + 1] = rgba[s + 3]!;
      } else if (channels === 3) {
        line[x * 3] = rgba[s]!;
        line[x * 3 + 1] = rgba[s + 1]!;
        line[x * 3 + 2] = rgba[s + 2]!;
      } else line.set(rgba.subarray(s, s + 4), x * 4);
    }
    // Adaptive filtering: the filter whose output has the smallest sum of absolute values.
    let bestType = 0;
    let bestScore = Infinity;
    for (let f = 0; f < 5; f++) {
      let score = 0;
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? line[i - bpp]! : 0;
        const b = prev[i]!;
        const c = i >= bpp ? prev[i - bpp]! : 0;
        const v = (line[i]! - (f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : paeth(a, b, c))) & 0xff;
        trial[i] = v;
        score += v < 128 ? v : 256 - v;
      }
      if (score < bestScore) {
        bestScore = score;
        bestType = f;
        best.set(trial);
      }
    }
    raw[y * (stride + 1)] = bestType;
    raw.set(best, y * (stride + 1) + 1);
    [prev, line] = [line, prev];
  }
  const ihdr = new Uint8Array(13);
  const hv = new DataView(ihdr.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  ihdr[8] = depth;
  ihdr[9] = type;
  const parts = [Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr)];
  if (options.dpi && options.dpi > 0) {
    const ppm = Math.round(options.dpi / 0.0254);
    const phys = new Uint8Array(9);
    const pv = new DataView(phys.buffer);
    pv.setUint32(0, ppm);
    pv.setUint32(4, ppm);
    phys[8] = 1;
    parts.push(chunk("pHYs", phys));
  }
  parts.push(chunk("IDAT", zlibSync(raw, { level: 9 })), chunk("IEND", new Uint8Array(0)));
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
