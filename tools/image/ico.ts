/**
 * ICO (and CUR) reading and writing. Each icon image is either a whole PNG
 * file or a headerless BMP ("DIB") with an AND transparency mask. PNG images
 * are passed through untouched; DIBs are decoded here to RGBA.
 * All reads are bounds-checked: the bytes come from an untrusted file.
 */

import { isIco } from "@/lib/validation/signatures";

export { isIco };

export interface IcoEntry {
  width: number;
  height: number;
  /** Bits per pixel as stored (PNG entries report what the directory says). */
  bpp: number;
  format: "png" | "bmp";
  data: Uint8Array;
}

export class IcoError extends Error {}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const isPng = (b: Uint8Array) => b.length >= 8 && PNG_SIG.every((v, i) => b[i] === v);
const MAX_SIDE = 1024;

export function parseIco(b: Uint8Array): IcoEntry[] {
  if (!isIco(b)) throw new IcoError("not an icon");
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const count = Math.min(v.getUint16(4, true), 256);
  if (6 + count * 16 > b.length) throw new IcoError("directory cut off");
  const entries: IcoEntry[] = [];
  for (let i = 0; i < count; i++) {
    const o = 6 + i * 16;
    const size = v.getUint32(o + 8, true);
    const offset = v.getUint32(o + 12, true);
    if (size < 8 || offset + size > b.length) continue;
    const data = b.subarray(offset, offset + size);
    if (isPng(data)) {
      if (data.length < 24) continue;
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      entries.push({ width: dv.getUint32(16), height: dv.getUint32(20), bpp: v.getUint16(o + 6, true) || 32, format: "png", data });
    } else {
      const head = dibHeader(data);
      if (head) entries.push({ width: head.width, height: head.height, bpp: head.bpp, format: "bmp", data });
    }
  }
  if (!entries.length) throw new IcoError("no readable images");
  return entries;
}

interface DibHeader {
  width: number;
  height: number;
  bpp: number;
  headerSize: number;
  colors: number;
}

function dibHeader(d: Uint8Array): DibHeader | null {
  if (d.length < 40) return null;
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const headerSize = v.getUint32(0, true);
  const width = v.getInt32(4, true);
  // The height covers the image and its mask.
  const height = Math.abs(v.getInt32(8, true)) / 2;
  const bpp = v.getUint16(14, true);
  const compression = v.getUint32(16, true);
  if (headerSize < 40 || headerSize > d.length || width < 1 || width > MAX_SIDE || !Number.isInteger(height) || height < 1 || height > MAX_SIDE) return null;
  if (![1, 4, 8, 24, 32].includes(bpp) || !(compression === 0 || (compression === 3 && bpp === 32))) return null;
  const colors = bpp <= 8 ? v.getUint32(32, true) || 1 << bpp : 0;
  if (colors > 256) return null;
  return { width, height, bpp, headerSize, colors };
}

const stride = (width: number, bpp: number) => (((width * bpp + 31) >>> 5) << 2);

/** Decode a DIB icon image to straight RGBA, top row first. */
export function decodeDib(d: Uint8Array): { width: number; height: number; rgba: Uint8ClampedArray } {
  const h = dibHeader(d);
  if (!h) throw new IcoError("unsupported bitmap");
  const { width, height, bpp, headerSize, colors } = h;
  const palette = headerSize;
  const pixels = palette + colors * 4;
  const xorStride = stride(width, bpp);
  const andStride = stride(width, 1);
  const andStart = pixels + xorStride * height;
  if (andStart > d.length) throw new IcoError("bitmap cut off");
  // Older icons may leave out the mask; then nothing is masked.
  const hasMask = andStart + andStride * height <= d.length;
  const rgba = new Uint8ClampedArray(width * height * 4);
  let anyAlpha = false;
  for (let y = 0; y < height; y++) {
    const row = pixels + (height - 1 - y) * xorStride; // bottom-up
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      let r: number, g: number, b: number, a = 255;
      if (bpp === 32 || bpp === 24) {
        const p = row + x * (bpp / 8);
        b = d[p]!;
        g = d[p + 1]!;
        r = d[p + 2]!;
        if (bpp === 32) {
          a = d[p + 3]!;
          if (a) anyAlpha = true;
        }
      } else {
        const bit = x * bpp;
        const byte = d[row + (bit >>> 3)]!;
        const index = (byte >>> (8 - bpp - (bit & 7))) & ((1 << bpp) - 1);
        const c = palette + Math.min(index, colors - 1) * 4;
        b = d[c]!;
        g = d[c + 1]!;
        r = d[c + 2]!;
      }
      rgba[o] = r;
      rgba[o + 1] = g;
      rgba[o + 2] = b;
      rgba[o + 3] = a;
    }
  }
  // The AND mask decides transparency unless a 32-bit image has its own alpha.
  if (hasMask && !(bpp === 32 && anyAlpha)) {
    for (let y = 0; y < height; y++) {
      const row = andStart + (height - 1 - y) * andStride;
      for (let x = 0; x < width; x++) {
        const masked = (d[row + (x >>> 3)]! >>> (7 - (x & 7))) & 1;
        rgba[(y * width + x) * 4 + 3] = masked ? 0 : 255;
      }
    }
  }
  return { width, height, rgba };
}

/** A 32-bit DIB with an all-zero AND mask (alpha does the work), as Windows writes small icons. */
export function encodeDib(width: number, height: number, rgba: Uint8ClampedArray | Uint8Array): Uint8Array {
  const xorStride = width * 4;
  const andStride = stride(width, 1);
  const out = new Uint8Array(40 + xorStride * height + andStride * height);
  const v = new DataView(out.buffer);
  v.setUint32(0, 40, true);
  v.setInt32(4, width, true);
  v.setInt32(8, height * 2, true);
  v.setUint16(12, 1, true);
  v.setUint16(14, 32, true);
  v.setUint32(20, xorStride * height + andStride * height, true);
  for (let y = 0; y < height; y++) {
    const row = 40 + (height - 1 - y) * xorStride;
    for (let x = 0; x < width; x++) {
      const s = (y * width + x) * 4;
      const p = row + x * 4;
      out[p] = rgba[s + 2]!;
      out[p + 1] = rgba[s + 1]!;
      out[p + 2] = rgba[s]!;
      out[p + 3] = rgba[s + 3]!;
    }
  }
  return out;
}

/** Assemble an ICO; images are written in the order given. */
export function writeIco(images: { width: number; height: number; data: Uint8Array }[]): Uint8Array {
  const dir = 6 + images.length * 16;
  const out = new Uint8Array(dir + images.reduce((n, i) => n + i.data.length, 0));
  const v = new DataView(out.buffer);
  v.setUint16(2, 1, true);
  v.setUint16(4, images.length, true);
  let offset = dir;
  images.forEach((img, i) => {
    const o = 6 + i * 16;
    out[o] = img.width >= 256 ? 0 : img.width;
    out[o + 1] = img.height >= 256 ? 0 : img.height;
    v.setUint16(o + 4, 1, true);
    v.setUint16(o + 6, 32, true);
    v.setUint32(o + 8, img.data.length, true);
    v.setUint32(o + 12, offset, true);
    out.set(img.data, offset);
    offset += img.data.length;
  });
  return out;
}

export const ICON_SIZES = [16, 24, 32, 48, 64, 128, 256] as const;
export const DEFAULT_ICON_SIZES: readonly number[] = [16, 32, 48, 256];
