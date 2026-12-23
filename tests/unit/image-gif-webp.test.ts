import { describe, expect, it } from "vitest";
import { decodeGif, displayDelay, GifError, gifInfo, lzwDecode } from "@/tools/image/gif";
import { extractFrame, readAnimation, WebpError, writeAnimatedWebp } from "@/tools/image/webp-anim";

/** Standard GIF LZW encoder (independent of the decoder under test). */
function lzwEncode(indices: number[], minCode: number): Uint8Array {
  const clear = 1 << minCode;
  const eoi = clear + 1;
  let size = minCode + 1;
  let next = eoi + 1;
  let dict = new Map<number, number>();
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  const write = (code: number) => {
    acc |= code << bits;
    bits += size;
    while (bits >= 8) {
      out.push(acc & 255);
      acc >>>= 8;
      bits -= 8;
    }
  };
  write(clear);
  let w = indices[0]!;
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i]!;
    const key = w * 4096 + k;
    const hit = dict.get(key);
    if (hit !== undefined) {
      w = hit;
      continue;
    }
    write(w);
    if (next === 4096) {
      write(clear);
      size = minCode + 1;
      next = eoi + 1;
      dict = new Map();
    } else {
      if (next >= 1 << size) size++;
      dict.set(key, next++);
    }
    w = k;
  }
  write(w);
  write(eoi);
  if (bits) out.push(acc & 255);
  return Uint8Array.from(out);
}

const blocks = (d: Uint8Array) => {
  const out: number[] = [];
  for (let o = 0; o < d.length; o += 255) {
    const part = d.subarray(o, o + 255);
    out.push(part.length, ...part);
  }
  out.push(0);
  return out;
};

interface TestFrame {
  x?: number;
  y?: number;
  w: number;
  h: number;
  pixels: number[];
  delay?: number;
  transparent?: number;
  disposal?: number;
  interlaced?: boolean;
}

/** Build a GIF with a 4-colour global palette: 0 black, 1 red, 2 green, 3 blue. */
function gif(width: number, height: number, frames: TestFrame[], loops: number | null = 0, trailer = true): Uint8Array {
  const b: number[] = [...Array.from("GIF89a", (c) => c.charCodeAt(0)), width & 255, width >> 8, height & 255, height >> 8, 0x81, 0, 0];
  b.push(0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255);
  if (loops !== null) b.push(0x21, 0xff, 11, ...Array.from("NETSCAPE2.0", (c) => c.charCodeAt(0)), 3, 1, loops & 255, loops >> 8, 0);
  for (const f of frames) {
    const t = f.transparent ?? -1;
    b.push(0x21, 0xf9, 4, ((f.disposal ?? 0) << 2) | (t >= 0 ? 1 : 0), (f.delay ?? 10) & 255, (f.delay ?? 10) >> 8, t >= 0 ? t : 0, 0);
    const x = f.x ?? 0, y = f.y ?? 0;
    b.push(0x2c, x & 255, x >> 8, y & 255, y >> 8, f.w & 255, f.w >> 8, f.h & 255, f.h >> 8, f.interlaced ? 0x40 : 0);
    b.push(2, ...blocks(lzwEncode(f.pixels, 2)));
  }
  if (trailer) b.push(0x3b);
  return Uint8Array.from(b);
}

const COLOURS = [[0, 0, 0], [255, 0, 0], [0, 255, 0], [0, 0, 255]];
/** Palette index of each pixel of a frame, or -1 for transparent. */
const indexOf = (rgba: Uint8ClampedArray) => {
  const out: number[] = [];
  for (let i = 0; i < rgba.length; i += 4) out.push(rgba[i + 3] === 0 ? -1 : COLOURS.findIndex((c) => c[0] === rgba[i] && c[1] === rgba[i + 1] && c[2] === rgba[i + 2]));
  return out;
};
const frames = (bytes: Uint8Array) => {
  const out: { px: number[]; delay: number }[] = [];
  const info = decodeGif(bytes, (f) => out.push({ px: indexOf(f.rgba), delay: f.delay }));
  return { info, out };
};

describe("LZW", () => {
  it("round-trips random and repetitive data, including a full code table", () => {
    let s = 7;
    const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) >>> 16);
    for (const minCode of [2, 4, 8]) {
      const max = 1 << minCode;
      const random = Array.from({ length: 20000 }, () => rnd() % max);
      expect(Array.from(lzwDecode(lzwEncode(random, minCode), minCode, random.length))).toEqual(random);
      const runs = Array.from({ length: 30000 }, (_, i) => Math.floor(i / 50) % max);
      expect(Array.from(lzwDecode(lzwEncode(runs, minCode), minCode, runs.length))).toEqual(runs);
    }
  });

  it("leaves zeros where data runs out", () => {
    const data = lzwEncode([1, 2, 3, 1, 2, 3], 2);
    // The first byte holds the clear code and the first pixel only.
    expect(Array.from(lzwDecode(data.subarray(0, 1), 2, 6))).toEqual([1, 0, 0, 0, 0, 0]);
  });
});

describe("GIF decoder", () => {
  it("composites partial frames with transparency, delays and loop count", () => {
    const g = gif(4, 2, [
      { w: 4, h: 2, pixels: [1, 1, 1, 1, 1, 1, 1, 1], delay: 5 },
      { x: 1, y: 0, w: 2, h: 2, pixels: [2, 0, 0, 3], transparent: 0, delay: 0 },
    ], 3);
    // NETSCAPE 3 = three repeats after the first play.
    expect(gifInfo(g)).toEqual({ width: 4, height: 2, frameCount: 2, loops: 4 });
    const { out } = frames(g);
    expect(out[0]).toEqual({ px: [1, 1, 1, 1, 1, 1, 1, 1], delay: 50 });
    expect(out[1]).toEqual({ px: [1, 2, 1, 1, 1, 1, 3, 1], delay: 100 });
  });

  it("applies disposal to background and to previous", () => {
    const g = gif(3, 1, [
      { w: 3, h: 1, pixels: [1, 1, 1], disposal: 1 },
      { x: 1, w: 1, h: 1, pixels: [2], disposal: 2 },
      { x: 2, w: 1, h: 1, pixels: [3], disposal: 3 },
      { x: 0, w: 1, h: 1, pixels: [2] },
    ]);
    const { out } = frames(g);
    expect(out.map((f) => f.px)).toEqual([
      [1, 1, 1],
      [1, 2, 1],
      [1, -1, 3],
      [2, -1, 1],
    ]);
  });

  it("starts transparent and reads interlaced rows in order", () => {
    const rows = [0, 1, 2, 3, 0, 1, 2, 3, 0, 1];
    // Storage order: 0, 8, 4, 2, 6, 1, 3, 5, 7, 9.
    const stored = [0, 8, 4, 2, 6, 1, 3, 5, 7, 9].map((r) => rows[r]!);
    const g = gif(2, 10, [
      { w: 1, h: 10, pixels: stored, interlaced: true },
    ], null);
    const { info, out } = frames(g);
    expect(info.loops).toBe(1);
    expect(out[0]!.px.filter((_, i) => i % 2 === 0)).toEqual(rows);
    expect(out[0]!.px.filter((_, i) => i % 2 === 1)).toEqual(Array(10).fill(-1));
  });

  it("keeps frames read before a missing trailer and rejects non-GIF data", () => {
    const g = gif(2, 1, [{ w: 2, h: 1, pixels: [1, 2] }, { w: 2, h: 1, pixels: [3, 3] }], 0, false);
    expect(frames(g).out).toHaveLength(2);
    expect(() => gifInfo(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).toThrow(GifError);
    expect([0, 1, 2, 5, 10].map(displayDelay)).toEqual([100, 100, 20, 50, 100]);
  });

  it("stops after maxFrames", () => {
    const g = gif(1, 1, Array.from({ length: 5 }, () => ({ w: 1, h: 1, pixels: [1] })));
    let n = 0;
    decodeGif(g, () => n++, 3);
    expect(n).toBe(3);
  });
});

/** A still WebP with a fake (header-only) bitstream of the given kind. */
function stillWebp(kind: "VP8L" | "VP8" | "VP8+ALPH", width: number, height: number): Uint8Array {
  const parts: number[][] = [];
  const chunk = (fourcc: string, payload: number[]) => {
    const len = payload.length;
    return [...Array.from(fourcc, (c) => c.charCodeAt(0)), len & 255, (len >> 8) & 255, 0, 0, ...payload, ...(len & 1 ? [0] : [])];
  };
  if (kind === "VP8L") {
    const bits = (width - 1) | ((height - 1) << 14) | (1 << 28);
    parts.push(chunk("VP8L", [0x2f, bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, (bits >>> 24) & 255, 9, 9]));
  } else {
    const vp8 = [0, 0, 0, 0x9d, 0x01, 0x2a, width & 255, width >> 8, height & 255, height >> 8, 1];
    if (kind === "VP8+ALPH") {
      parts.push(chunk("VP8X", [0x10, 0, 0, 0, (width - 1) & 255, 0, 0, (height - 1) & 255, 0, 0]));
      parts.push(chunk("ALPH", [0, 1, 2]));
    }
    parts.push(chunk("VP8 ", vp8));
  }
  const body = parts.flat();
  const size = 4 + body.length;
  return Uint8Array.from([0x52, 0x49, 0x46, 0x46, size & 255, size >> 8, 0, 0, 0x57, 0x45, 0x42, 0x50, ...body]);
}

describe("animated WebP writer", () => {
  it("extracts the image chunks of still WebPs", () => {
    const l = extractFrame(stillWebp("VP8L", 30, 20));
    expect([l.width, l.height, l.alpha]).toEqual([30, 20, true]);
    expect(String.fromCharCode(...l.chunks.subarray(0, 4))).toBe("VP8L");
    const v = extractFrame(stillWebp("VP8", 30, 20));
    expect([v.width, v.height, v.alpha]).toEqual([30, 20, false]);
    const a = extractFrame(stillWebp("VP8+ALPH", 30, 20));
    expect(a.alpha).toBe(true);
    expect(String.fromCharCode(...a.chunks.subarray(0, 4))).toBe("ALPH");
    expect(String.fromCharCode(...a.chunks.subarray(12, 16))).toBe("VP8 ");
    expect(() => extractFrame(Uint8Array.from([1, 2, 3]))).toThrow(WebpError);
  });

  it("writes VP8X, ANIM and ANMF chunks with sizes, durations and loops", () => {
    const f1 = { ...extractFrame(stillWebp("VP8", 30, 20)), duration: 120 };
    const f2 = { ...extractFrame(stillWebp("VP8+ALPH", 30, 20)), duration: 40 };
    const out = writeAnimatedWebp(30, 20, [f1, f2], 2);
    expect(String.fromCharCode(...out.subarray(0, 4))).toBe("RIFF");
    expect(new DataView(out.buffer).getUint32(4, true)).toBe(out.length - 8);
    expect(out[20]).toBe(0x12); // animation + alpha
    expect(readAnimation(out)).toEqual({ width: 30, height: 20, loops: 2, durations: [120, 40] });
    expect(out.length % 2).toBe(0);
    expect(() => writeAnimatedWebp(31, 20, [f1], 0)).toThrow(WebpError);
    expect(() => writeAnimatedWebp(30, 20, [], 0)).toThrow(WebpError);
  });
});
