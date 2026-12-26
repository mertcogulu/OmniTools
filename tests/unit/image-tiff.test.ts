import { readFileSync } from "node:fs";
import { join } from "node:path";
import { unzlibSync } from "fflate";
import { describe, expect, it } from "vitest";
import { encodePng, pngColourFor } from "@/tools/image/png-write";
import { decodePage, orient, readTiff, TiffError, type Rgba } from "@/tools/image/tiff";
import { BILEVEL, CMYK, FLOAT, GRAY16, PALETTE, RGB, RGBA, type Pixel } from "../helpers/tiff-pixels";

const DIR = join(__dirname, "../fixtures/tiff");
const load = (name: string) => new Uint8Array(readFileSync(join(DIR, name)));

async function decode(name: string, page = 0): Promise<Rgba> {
  const b = load(name);
  const file = readTiff(b);
  return decodePage(b, file, file.pages[page]!);
}

function expectPixels(img: Rgba, w: number, h: number, at: (x: number, y: number) => Pixel, tolerance = 0) {
  expect([img.width, img.height]).toEqual([w, h]);
  let worst = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const want = at(x, y);
      for (let c = 0; c < 4; c++) worst = Math.max(worst, Math.abs(img.data[(y * w + x) * 4 + c]! - want[c]!));
    }
  expect(worst).toBeLessThanOrEqual(tolerance);
}

/** A small PNG reader for the writer's output (8-bit and 1-bit grey, no interlace). */
function readPng(png: Uint8Array) {
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let o = 8;
  let width = 0, height = 0, depth = 0, type = 0, dpi: number | null = null;
  const idat: Uint8Array[] = [];
  while (o < png.length) {
    const len = dv.getUint32(o);
    const t = String.fromCharCode(...png.subarray(o + 4, o + 8));
    const d = png.subarray(o + 8, o + 8 + len);
    if (t === "IHDR") [width, height, depth, type] = [dv.getUint32(o + 8), dv.getUint32(o + 12), d[8]!, d[9]!];
    if (t === "pHYs") dpi = Math.round(dv.getUint32(o + 8) * 0.0254);
    if (t === "IDAT") idat.push(d);
    o += 12 + len;
  }
  const z = new Uint8Array(idat.reduce((s, x) => s + x.length, 0));
  let p = 0;
  for (const x of idat) {
    z.set(x, p);
    p += x.length;
  }
  const raw = unzlibSync(z);
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[type]!;
  const stride = depth === 1 ? Math.ceil(width / 8) : width * channels;
  const bpp = Math.max(1, (channels * depth) >> 3);
  const rows: Uint8Array[] = [];
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]!;
    const line = raw.slice(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? line[i - bpp]! : 0;
      const b = prev[i]!;
      const c = i >= bpp ? prev[i - bpp]! : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      line[i] = (line[i]! + [0, a, b, (a + b) >> 1, pr][f]!) & 0xff;
    }
    rows.push(line);
    prev = line;
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const r = rows[y]!;
      const px = depth === 1 ? [(r[x >> 3]! >> (7 - (x & 7))) & 1 ? 255 : 0] : Array.from(r.subarray(x * channels, x * channels + channels));
      const out = channels === 1 ? [px[0], px[0], px[0], 255] : channels === 2 ? [px[0], px[0], px[0], px[1]] : channels === 3 ? [...px, 255] : px;
      rgba.set(out as number[], (y * width + x) * 4);
    }
  return { width, height, depth, type, dpi, rgba };
}

describe("TIFF structure", () => {
  it("reads headers of classic, big-endian and BigTIFF files and lists pages", () => {
    const classic = readTiff(load("rgb-lzw.tif"));
    expect(classic).toMatchObject({ littleEndian: true, big: false });
    expect(classic.pages[0]).toMatchObject({ width: 64, height: 48, bits: 8, samples: 3, compression: 5, photometric: 2 });
    expect(readTiff(load("rgb-big-endian.tif")).littleEndian).toBe(false);
    expect(readTiff(load("rgb-bigtiff.tif")).big).toBe(true);
    const two = readTiff(load("two-pages.tif"));
    expect(two.pages.map((p) => [p.width, p.height, p.compression])).toEqual([
      [64, 48, 5],
      [200, 80, 4],
    ]);
  });

  it("refuses what isn't a TIFF and stops at broken page links", () => {
    expect(() => readTiff(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]))).toThrow(TiffError);
    expect(() => readTiff(Uint8Array.from([0x49, 0x49, 42, 0, 8, 0, 0, 0]))).toThrow(/corrupt/);
    // A page list that points back at itself.
    const b = load("rgb-none.tif").slice();
    const file = readTiff(b);
    expect(file.pages).toHaveLength(1);
    const dv = new DataView(b.buffer);
    const ifd = dv.getUint32(4, true);
    const count = dv.getUint16(ifd, true);
    dv.setUint32(ifd + 2 + count * 12, ifd, true);
    expect(() => readTiff(b)).toThrow(/corrupt/);
  });
});

describe("TIFF pixels", () => {
  it.each([
    "rgb-none.tif",
    "rgb-packbits.tif",
    "rgb-lzw.tif",
    "rgb-lzw-predictor.tif",
    "rgb-deflate-strips.tif",
    "rgb-lzw-tiles.tif",
    "rgb-deflate-planar.tif",
    "rgb-bigtiff.tif",
    "rgb-big-endian.tif",
  ])("%s decodes exactly", async (name) => {
    expectPixels(await decode(name), RGB.width, RGB.height, RGB.at);
  });

  it("keeps unassociated alpha, 16-bit grey, palettes, CMYK and float samples", async () => {
    expectPixels(await decode("rgba-deflate.tif"), RGBA.width, RGBA.height, RGBA.at);
    expect(readTiff(load("rgba-deflate.tif")).pages[0]!.dpi).toBe(300);
    expectPixels(await decode("gray16-lzw-predictor.tif"), GRAY16.width, GRAY16.height, GRAY16.at);
    expectPixels(await decode("palette-packbits.tif"), PALETTE.width, PALETTE.height, PALETTE.at);
    expectPixels(await decode("cmyk-lzw.tif"), CMYK.width, CMYK.height, CMYK.at, 1);
    expectPixels(await decode("float-deflate.tif"), FLOAT.width, FLOAT.height, FLOAT.at);
  });

  it("reads a file written by Apple ImageIO (LZW, predictor, ICC profile, unassociated alpha)", async () => {
    // tests/fixtures/graphic-alpha.png: coloured quadrants, the left half opaque, the right half clear.
    const img = await decode("graphic-alpha-sips.tif");
    expect([img.width, img.height]).toEqual([40, 40]);
    const at = (x: number, y: number) => Array.from(img.data.subarray((y * 40 + x) * 4, (y * 40 + x) * 4 + 4));
    expect(at(5, 5)).toEqual([220, 30, 30, 255]);
    expect(at(5, 35)).toEqual([20, 60, 220, 255]);
    expect(at(25, 5)[3]).toBe(0);
    expect(at(35, 35)[3]).toBe(0);
  });

  it.each(["bilevel-g3.tif", "bilevel-g3-2d.tif", "bilevel-g4.tif", "bilevel-g4-big-endian.tif"])("%s (fax) decodes exactly", async (name) => {
    expectPixels(await decode(name), BILEVEL.width, BILEVEL.height, (x, y) => (BILEVEL.black(x, y) ? [0, 0, 0, 255] : [255, 255, 255, 255]));
  });

  it("turns pictures upright by the Orientation tag", async () => {
    // Orientation 6: stored 64×48, shown 48×64; stored pixel (x, y) appears at (47 − y, x).
    expectPixels(await decode("rgb-orientation6.tif"), 48, 64, (X, Y) => RGB.at(Y, 47 - X));
    const img: Rgba = { width: 2, height: 1, data: Uint8ClampedArray.from([1, 1, 1, 1, 2, 2, 2, 2]) };
    expect(Array.from(orient(img, 2).data)).toEqual([2, 2, 2, 2, 1, 1, 1, 1]);
    expect(orient(img, 8)).toMatchObject({ width: 1, height: 2 });
    expect(Array.from(orient(img, 8).data)).toEqual([2, 2, 2, 2, 1, 1, 1, 1]);
  });

  it("reads each page of a multi-page file", async () => {
    expectPixels(await decode("two-pages.tif", 0), RGB.width, RGB.height, RGB.at);
    expectPixels(await decode("two-pages.tif", 1), BILEVEL.width, BILEVEL.height, (x, y) => (BILEVEL.black(x, y) ? [0, 0, 0, 255] : [255, 255, 255, 255]));
  });

  it("hands JPEG strips, with their shared tables, to the given decoder", async () => {
    const b = load("rgb-jpeg.tif");
    const file = readTiff(b);
    await expect(decodePage(b, file, file.pages[0]!)).rejects.toThrow(/jpeg/);
    const seen: Uint8Array[] = [];
    const img = await decodePage(b, file, file.pages[0]!, async (jpeg) => {
      seen.push(jpeg);
      return { width: 64, height: 16, data: new Uint8ClampedArray(64 * 16 * 4).fill(seen.length * 40) };
    });
    expect(seen).toHaveLength(3);
    for (const j of seen) {
      // A whole JPEG: start of image, tables, a frame, then end of image.
      expect([j[0], j[1], j[j.length - 2], j[j.length - 1]]).toEqual([0xff, 0xd8, 0xff, 0xd9]);
      expect(j.findIndex((v, i) => v === 0xff && j[i + 1] === 0xdb)).toBeGreaterThan(0);
      expect(j.findIndex((v, i) => v === 0xff && j[i + 1] === 0xc0)).toBeGreaterThan(0);
      expect(j.filter((v, i) => v === 0xff && j[i + 1] === 0xd8)).toHaveLength(1);
    }
    expect([img.data[0], img.data[(20 * 64) * 4], img.data[(40 * 64) * 4], img.data[3]]).toEqual([40, 80, 120, 255]);
  });

  it("reports damaged data and unread compressions", async () => {
    const b = load("rgb-deflate-strips.tif").slice();
    const file = readTiff(b);
    const off = file.pages[0]!.tags.get(273)![0]!;
    b.fill(0x55, off, off + 20);
    await expect(decodePage(b, file, file.pages[0]!)).rejects.toThrow(/corrupt/);
    const odd = { ...file.pages[0]!, compression: 34712 };
    await expect(decodePage(b, file, odd)).rejects.toThrow(/unsupported/);
  });
});

describe("PNG writer", () => {
  it("picks the smallest exact colour type and round-trips pixels and resolution", async () => {
    const rgb = await decode("rgb-lzw.tif");
    const fax = await decode("bilevel-g4.tif");
    const grey = await decode("gray16-lzw-predictor.tif");
    const alpha = await decode("rgba-deflate.tif");
    expect([pngColourFor(rgb.data), pngColourFor(fax.data), pngColourFor(grey.data), pngColourFor(alpha.data)]).toEqual(["rgb", "bilevel", "grey", "rgba"]);
    for (const img of [rgb, fax, grey, alpha]) {
      const png = readPng(encodePng(img.data, img.width, img.height, { dpi: 300 }));
      expect([png.width, png.height, png.dpi]).toEqual([img.width, img.height, 300]);
      expect(Buffer.from(png.rgba).equals(Buffer.from(img.data))).toBe(true);
    }
    expect(readPng(encodePng(fax.data, fax.width, fax.height)).depth).toBe(1);
    const ga = new Uint8Array([10, 10, 10, 128, 200, 200, 200, 0]);
    expect(pngColourFor(ga)).toBe("grey-alpha");
    expect(Array.from(readPng(encodePng(ga, 2, 1)).rgba)).toEqual(Array.from(ga));
  });
});
