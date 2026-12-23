import { unzlibSync } from "fflate";
import { describe, expect, it } from "vitest";
import { crc32 } from "@/tools/archive/zip-reader";
import { bitDepthFor, compressPng, quantize } from "@/tools/image/png-quant";

/** Minimal decoder for the indexed PNGs we write (filter 0 only); checks every CRC. */
function decode(png: Uint8Array): { width: number; height: number; depth: number; rgba: Uint8Array; chunks: string[] } {
  const v = new DataView(png.buffer, png.byteOffset, png.length);
  expect(Array.from(png.subarray(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let o = 8;
  let width = 0, height = 0, depth = 0;
  let plte: Uint8Array = new Uint8Array(0);
  let trns: Uint8Array = new Uint8Array(0);
  const idat: Uint8Array[] = [];
  const chunks: string[] = [];
  while (o < png.length) {
    const len = v.getUint32(o);
    const type = String.fromCharCode(...png.subarray(o + 4, o + 8));
    const data = png.subarray(o + 8, o + 8 + len);
    expect(v.getUint32(o + 8 + len)).toBe(crc32(png.subarray(o + 4, o + 8 + len)));
    chunks.push(type);
    if (type === "IHDR") {
      width = v.getUint32(o + 8);
      height = v.getUint32(o + 12);
      depth = png[o + 16]!;
      expect(png[o + 17]).toBe(3);
    } else if (type === "PLTE") plte = data;
    else if (type === "tRNS") trns = data;
    else if (type === "IDAT") idat.push(data);
    o += 12 + len;
  }
  const raw = unzlibSync(Uint8Array.from(idat.flatMap((d) => Array.from(d))));
  const stride = Math.ceil((width * depth) / 8);
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    expect(raw[y * (stride + 1)]).toBe(0);
    for (let x = 0; x < width; x++) {
      const bit = x * depth;
      const byte = raw[y * (stride + 1) + 1 + (bit >> 3)]!;
      const idx = depth === 8 ? byte : (byte >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
      const p = (y * width + x) * 4;
      rgba.set([plte[idx * 3]!, plte[idx * 3 + 1]!, plte[idx * 3 + 2]!, idx < trns.length ? trns[idx]! : 255], p);
    }
  }
  return { width, height, depth, rgba, chunks };
}

function image(width: number, height: number, f: (x: number, y: number) => [number, number, number, number]): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out.set(f(x, y), (y * width + x) * 4);
  return out;
}

describe("png-quant", () => {
  it("picks the bit depth from the palette size", () => {
    expect([2, 3, 4, 5, 16, 17, 256].map(bitDepthFor)).toEqual([1, 2, 2, 4, 4, 8, 8]);
  });

  it("keeps an image with few colours exactly, with 1-bit depth for two colours", () => {
    const px = image(13, 5, (x, y) => ((x + y) % 2 ? [255, 0, 0, 255] : [0, 0, 255, 255]));
    const { png, colours, exact } = compressPng(px, 13, 5, 256, false);
    expect(exact).toBe(true);
    expect(colours).toBe(2);
    const d = decode(png);
    expect(d.depth).toBe(1);
    expect(Array.from(d.rgba)).toEqual(Array.from(px));
    expect(d.chunks).toEqual(["IHDR", "PLTE", "IDAT", "IEND"]);
  });

  it("keeps transparency: clear pixels stay clear, semi-transparent entries go first in tRNS", () => {
    const px = image(8, 8, (x) => (x < 2 ? [9, 9, 9, 0] : x < 4 ? [0, 255, 0, 128] : [255, 255, 0, 255]));
    const { png, exact } = compressPng(px, 8, 8, 256, false);
    expect(exact).toBe(true);
    const d = decode(png);
    expect(d.chunks).toContain("tRNS");
    for (let i = 0; i < 64; i++) {
      const x = i % 8;
      const a = d.rgba[i * 4 + 3];
      expect(a).toBe(x < 2 ? 0 : x < 4 ? 128 : 255);
    }
  });

  it("reduces a gradient to the requested number of colours with small error", () => {
    const w = 64, h = 64;
    const px = image(w, h, (x, y) => [x * 4, y * 4, 128, 255]);
    const { png, colours, exact } = compressPng(px, w, h, 16, false);
    expect(exact).toBe(false);
    expect(colours).toBeLessThanOrEqual(16);
    const d = decode(png);
    expect(d.depth).toBe(4);
    let sum = 0;
    for (let i = 0; i < w * h * 4; i++) sum += Math.abs(d.rgba[i]! - px[i]!);
    expect(sum / (w * h * 3)).toBeLessThan(12);
    expect(png.length).toBeLessThan(w * h);
  });

  it("dithering keeps the local average of a smooth gradient", () => {
    const w = 128, h = 8;
    const px = image(w, h, (x) => [x * 2, x * 2, x * 2, 255]);
    const q = quantize(px, w, h, 4, true);
    const avg = (from: number, to: number, src: (i: number) => number) => {
      let s = 0;
      for (let y = 0; y < h; y++) for (let x = from; x < to; x++) s += src(y * w + x);
      return s / ((to - from) * h);
    };
    const value = (i: number) => q.palette[q.indices[i]! * 4]!;
    for (const [from, to] of [[16, 32], [48, 64], [80, 96]]) {
      expect(Math.abs(avg(from, to, value) - avg(from, to, (i) => px[i * 4]!))).toBeLessThan(10);
    }
  });

  it("never uses the transparent entry for visible pixels", () => {
    const w = 32, h = 32;
    const px = image(w, h, (x, y) => (x < 4 ? [0, 0, 0, 0] : [x * 8, y * 8, (x + y) * 4, 255]));
    const q = quantize(px, w, h, 8, false);
    const clear = Array.from({ length: q.palette.length / 4 }, (_, j) => j).filter((j) => q.palette[j * 4 + 3] === 0);
    expect(clear).toHaveLength(1);
    for (let i = 0; i < w * h; i++) expect(q.indices[i] === clear[0]).toBe(i % w < 4);
  });
});
