import { describe, expect, it } from "vitest";
import { decodeGif, lzwDecode, type GifFrame } from "@/tools/image/gif";
import { encodeGif, frameDelays, lzwEncode, mapFrame } from "@/tools/video/gif-encode";

const W = 40;
const H = 30;
/** A frame: background colour plus a white square at x. */
function frame(bg: [number, number, number], squareX: number): Uint8Array {
  const out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      const sq = x >= squareX && x < squareX + 8 && y >= 10 && y < 18;
      out.set(sq ? [255, 255, 255, 255] : [...bg, 255], o);
    }
  return out;
}
const px = (f: GifFrame, x: number, y: number) => Array.from(f.rgba.subarray((y * W + x) * 4, (y * W + x) * 4 + 3));
const near = (a: number[], b: number[], tol = 12) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

describe("lzwEncode", () => {
  it("round-trips through our decoder, including table resets", () => {
    const rnd = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 16) & 255;
    for (const [len, bitsPerPixel] of [
      [0, 2],
      [1, 2],
      [5000, 2],
      [70_000, 8],
    ] as const) {
      const next = rnd(len + 1);
      const data = Uint8Array.from({ length: len }, () => next() % (1 << bitsPerPixel));
      const packed = lzwEncode(data, bitsPerPixel);
      // Strip the sub-block framing for the decoder.
      const raw: number[] = [];
      for (let p = 0; packed[p]; p += packed[p] + 1) raw.push(...packed.subarray(p + 1, p + 1 + packed[p]));
      expect(Array.from(lzwDecode(Uint8Array.from(raw), bitsPerPixel, len))).toEqual(Array.from(data));
    }
  });
});

describe("frameDelays", () => {
  it("spreads hundredths so the total stays right", () => {
    expect(frameDelays(3, 15)).toEqual([7, 6, 7]);
    expect(frameDelays(15, 15).reduce((a, b) => a + b, 0)).toBe(100);
    expect(frameDelays(4, 10)).toEqual([10, 10, 10, 10]);
  });
});

describe("encodeGif", () => {
  it("writes an animation our decoder plays back with the right pixels, delays and loop count", () => {
    const frames = [frame([200, 20, 20], 2), frame([200, 20, 20], 12), frame([20, 40, 200], 22), frame([20, 40, 200], 22)];
    const gif = encodeGif(
      frames.map((rgba) => ({ rgba, delay: 10 })),
      { width: W, height: H, loop: 0, dither: false },
    );
    const out: GifFrame[] = [];
    const info = decodeGif(gif, (f) => out.push({ rgba: f.rgba.slice(), delay: f.delay }));
    expect(info).toMatchObject({ width: W, height: H, frameCount: 4, loops: 0 });
    expect(out.map((f) => f.delay)).toEqual([100, 100, 100, 100]);
    expect(near(px(out[0], 0, 0), [200, 20, 20])).toBe(true);
    expect(near(px(out[0], 4, 12), [255, 255, 255])).toBe(true);
    // Frame 2 moved the square: the old spot shows background again, the new one is white.
    expect(near(px(out[1], 4, 12), [200, 20, 20])).toBe(true);
    expect(near(px(out[1], 14, 12), [255, 255, 255])).toBe(true);
    expect(near(px(out[2], 0, 29), [20, 40, 200])).toBe(true);
    expect(out[3].rgba).toEqual(out[2].rgba);
  });

  it("stores later frames as small changed rectangles", () => {
    const still = frame([90, 90, 90], 5);
    const moved = frame([90, 90, 90], 6);
    const one = encodeGif([{ rgba: still, delay: 5 }], { width: W, height: H, dither: false });
    const two = encodeGif(
      [
        { rgba: still, delay: 5 },
        { rgba: moved, delay: 5 },
        { rgba: moved, delay: 5 },
      ],
      { width: W, height: H, dither: false },
    );
    // Two more frames cost far less than a whole frame each.
    expect(two.length - one.length).toBeLessThan(one.length);
  });

  it("plays once without a loop extension, and dithering keeps the palette", () => {
    const grad = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) grad.set([(i % W) * 6, 128, 255 - (i % W) * 6, 255], i * 4);
    const gif = encodeGif([{ rgba: grad, delay: 4 }], { width: W, height: H, loop: 1, colours: 8, dither: true });
    const info = decodeGif(gif, () => {});
    expect(info.loops).toBe(1);
    const palette = new Uint8Array([0, 0, 0, 255, 255, 255]);
    expect(new Set(mapFrame(grad, W, H, palette, true)).size).toBe(2);
  });
});
