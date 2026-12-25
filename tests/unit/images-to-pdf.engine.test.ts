import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { ToolError } from "@/lib/validation/errors";
import {
  describeImage,
  imagesToPdf,
  MARGINS,
  orientationMatrix,
  PAGE_SIZES,
  placeImage,
  POINTS_PER_PIXEL,
} from "@/tools/pdf/images-to-pdf/engine";
import { MAX_PNG_PIXELS, readImageInfo, type Orientation } from "@/tools/pdf/images-to-pdf/image-info";
import { webpTarget } from "@/tools/pdf/images-to-pdf/webp";
import { encodeJpeg, encodePng } from "../../scripts/lib/image-encoders.mjs";

const fixture = (name: string) => new Uint8Array(readFileSync(`tests/fixtures/${name}`));
const red = () => [220, 30, 30];

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    return e instanceof ToolError ? e.code : `not a ToolError: ${String(e)}`;
  }
  return undefined;
}

async function asyncCodeOf(promise: Promise<unknown>): Promise<string | undefined> {
  return promise.then(
    () => undefined,
    (e: unknown) => (e instanceof ToolError ? e.code : `not a ToolError: ${String(e)}`),
  );
}

describe("readImageInfo", () => {
  it("reads JPEG size and EXIF orientation", () => {
    expect(readImageInfo(fixture("photo-landscape.jpg"), "jpeg")).toEqual({ kind: "jpeg", width: 64, height: 48, orientation: 1 });
    expect(readImageInfo(fixture("photo-exif-rotated.jpg"), "jpeg")).toEqual({ kind: "jpeg", width: 64, height: 48, orientation: 6 });
  });

  it("reads every EXIF orientation value", () => {
    for (let o = 1; o <= 8; o++) expect(readImageInfo(encodeJpeg(8, 8, red, { orientation: o }), "jpeg")?.orientation).toBe(o);
  });

  it("reads PNG size", () => {
    expect(readImageInfo(fixture("graphic.png"), "png")).toEqual({ kind: "png", width: 50, height: 40, orientation: 1 });
  });

  it("asks for more bytes when the JPEG header is cut short, and rejects malformed data", () => {
    const jpeg = fixture("photo-exif-rotated.jpg");
    expect(readImageInfo(jpeg.slice(0, 20), "jpeg")).toBeNull();
    expect(() => readImageInfo(fixture("corrupt.jpg"), "jpeg")).toThrow();
  });
});

describe("describeImage", () => {
  it("accepts only the tool's own format, by content", () => {
    expect(describeImage(fixture("photo-landscape.jpg"), ["jpeg"]).kind).toBe("jpeg");
    expect(codeOf(() => describeImage(fixture("graphic.png"), ["jpeg"]))).toBe("wrong_format");
    expect(codeOf(() => describeImage(fixture("pdf-named-as.jpg"), ["jpeg"]))).toBe("wrong_format");
    expect(codeOf(() => describeImage(new Uint8Array(), ["jpeg"]))).toBe("empty_file");
    expect(codeOf(() => describeImage(fixture("corrupt.jpg"), ["jpeg"]))).toBe("corrupt_image");
  });

  it("refuses PNGs above the pixel limit without decoding them", () => {
    const png = encodePng(1, 1, red);
    const huge = png.slice();
    const side = Math.ceil(Math.sqrt(MAX_PNG_PIXELS)) + 1;
    new DataView(huge.buffer).setUint32(16, side);
    new DataView(huge.buffer).setUint32(20, side);
    expect(codeOf(() => describeImage(huge, ["png"]))).toBe("image_too_large");
  });
});

describe("orientationMatrix", () => {
  /** Where EXIF puts stored point (c, r) on screen, normalized, y down (EXIF 2.3, tag 0x0112). */
  const exif: Record<Orientation, (c: number, r: number) => [number, number]> = {
    1: (c, r) => [c, r],
    2: (c, r) => [1 - c, r],
    3: (c, r) => [1 - c, 1 - r],
    4: (c, r) => [c, 1 - r],
    5: (c, r) => [r, c],
    6: (c, r) => [1 - r, c],
    7: (c, r) => [1 - r, 1 - c],
    8: (c, r) => [r, 1 - c],
  };

  it("draws every stored corner where EXIF says it belongs", () => {
    const [x, y, w, h] = [10, 20, 300, 200];
    for (let o = 1 as Orientation; o <= 8; o++) {
      const [a, b, c, d, e, f] = orientationMatrix(o, x, y, w, h);
      for (const [col, row] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.25, 0.75]]) {
        // PDF image space: column → u, row 0 at the top → v = 1.
        const u = col;
        const v = 1 - row;
        const actual = [a * u + c * v + e, b * u + d * v + f];
        const [sx, sy] = exif[o](col, row);
        const expected = [x + sx * w, y + (1 - sy) * h];
        expect(actual[0], `orientation ${o} (${col},${row}) x`).toBeCloseTo(expected[0], 9);
        expect(actual[1], `orientation ${o} (${col},${row}) y`).toBeCloseTo(expected[1], 9);
      }
    }
  });
});

describe("placeImage", () => {
  it("fits a large landscape photo on landscape A4, centred, inside the margin", () => {
    const p = placeImage(4000, 3000, { pageSize: "a4", orientation: "auto", margin: "small" });
    const [short, long] = PAGE_SIZES.a4;
    expect([p.pageWidth, p.pageHeight]).toEqual([long, short]);
    expect(p.height).toBeCloseTo(short - 2 * MARGINS.small, 6);
    expect(p.width / p.height).toBeCloseTo(4 / 3, 6);
    expect(p.x).toBeCloseTo((long - p.width) / 2, 6);
    expect(p.y).toBeCloseTo(MARGINS.small, 6);
  });

  it("honours a forced orientation and never enlarges small images", () => {
    const p = placeImage(100, 50, { pageSize: "letter", orientation: "portrait", margin: "none" });
    expect([p.pageWidth, p.pageHeight]).toEqual(PAGE_SIZES.letter);
    expect([p.width, p.height]).toEqual([100 * POINTS_PER_PIXEL, 50 * POINTS_PER_PIXEL]);
  });

  it("sizes the page to the image for 'Same as the image', plus margins", () => {
    const p = placeImage(200, 100, { pageSize: "fit", orientation: "auto", margin: "large" });
    expect(p.pageWidth).toBeCloseTo(150 + 2 * MARGINS.large, 6);
    expect(p.pageHeight).toBeCloseTo(75 + 2 * MARGINS.large, 6);
    expect([p.x, p.y]).toEqual([MARGINS.large, MARGINS.large]);
  });
});

describe("imagesToPdf", () => {
  it("makes one page per image, in order, sized by the layout", async () => {
    const progress: number[] = [];
    const out = await imagesToPdf(
      [
        { name: "a.jpg", bytes: fixture("photo-landscape.jpg") },
        { name: "b.jpg", bytes: fixture("photo-portrait.jpg") },
        { name: "c.jpg", bytes: fixture("photo-exif-rotated.jpg") },
      ],
      { accept: ["jpeg"], pageSize: "fit", margin: "none", onProgress: (done) => progress.push(done) },
    );
    expect(out.pageCount).toBe(3);
    expect(progress).toEqual([0, 1, 2, 3, 4]);
    const doc = await PDFDocument.load(out.bytes, { updateMetadata: false });
    // Natural size at 96 DPI; the EXIF-rotated photo is upright (portrait).
    expect(doc.getPages().map((p) => [p.getWidth(), p.getHeight()])).toEqual([
      [48, 36],
      [36, 48],
      [36, 48],
    ]);
    expect(doc.getProducer()).toContain("Tulyra");
  });

  it("embeds JPEG bytes unchanged (no recompression)", async () => {
    const jpeg = fixture("photo-landscape.jpg");
    const out = await imagesToPdf([{ name: "a.jpg", bytes: jpeg }], { accept: ["jpeg"] });
    const haystack = Buffer.from(out.bytes);
    expect(haystack.indexOf(Buffer.from(jpeg))).toBeGreaterThan(0);
  });

  it("reports which file is wrong, and supports cancelling", async () => {
    const err = await imagesToPdf(
      [
        { name: "ok.png", bytes: fixture("graphic.png") },
        { name: "bad.png", bytes: fixture("photo-landscape.jpg") },
      ],
      { accept: ["png"] },
    ).catch((e: ToolError) => e);
    expect(err).toBeInstanceOf(ToolError);
    expect((err as ToolError).code).toBe("wrong_format");
    expect((err as ToolError).fileIndex).toBe(1);

    const controller = new AbortController();
    controller.abort();
    expect(await asyncCodeOf(imagesToPdf([{ name: "a.png", bytes: fixture("graphic.png") }], { accept: ["png"], signal: controller.signal }))).toBe(
      "aborted",
    );
    expect(await asyncCodeOf(imagesToPdf([], { accept: ["png"] }))).toBe("too_few_files");
  });
});

/** A RIFF/WEBP file whose first chunk is `id` with `data`. */
function webp(id: string, data: number[], extra: number[] = []): Uint8Array {
  const body = [...Array.from(id, (c) => c.charCodeAt(0)), ...le32(data.length), ...data, ...(data.length % 2 ? [0] : []), ...extra];
  return new Uint8Array([0x52, 0x49, 0x46, 0x46, ...le32(4 + body.length), 0x57, 0x45, 0x42, 0x50, ...body]);
}
const le32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const le24 = (n: number) => le32(n).slice(0, 3);
const vp8 = (w: number, h: number) => webp("VP8 ", [0, 0, 0, 0x9d, 0x01, 0x2a, w & 255, w >> 8, h & 255, h >> 8, 0, 0]);
const vp8l = (w: number, h: number, alpha: boolean) => webp("VP8L", [0x2f, ...le32((w - 1) | ((h - 1) << 14) | ((alpha ? 1 : 0) << 28)), 0, 0, 0, 0, 0]);

describe("WebP", () => {
  it("reads size and compression from lossy, lossless and extended WebPs", () => {
    expect(readImageInfo(vp8(640, 480), "webp")).toEqual({ kind: "webp", width: 640, height: 480, orientation: 1, webp: { lossy: true, alpha: false, animated: false } });
    expect(readImageInfo(vp8l(300, 200, true), "webp")).toMatchObject({ width: 300, height: 200, webp: { lossy: false, alpha: true } });
    const ext = (flags: number, next: Uint8Array) => webp("VP8X", [flags, 0, 0, 0, ...le24(1919), ...le24(1079)], Array.from(next.subarray(12)));
    expect(readImageInfo(ext(0x10, vp8l(1920, 1080, true)), "webp")).toMatchObject({ width: 1920, height: 1080, webp: { lossy: false, alpha: true, animated: false } });
    expect(readImageInfo(ext(0x12, vp8(1920, 1080)), "webp")).toMatchObject({ webp: { lossy: true, alpha: true, animated: true } });
    expect(readImageInfo(vp8(640, 480).subarray(0, 20), "webp")).toBeNull();
    expect(() => readImageInfo(webp("ABCD", [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), "webp")).toThrow();
  });

  it("re-encodes only lossy WebPs without transparency as JPEG", () => {
    expect(webpTarget(readImageInfo(vp8(64, 64), "webp")!)).toBe("jpeg");
    expect(webpTarget(readImageInfo(vp8l(64, 64, false), "webp")!)).toBe("png");
    expect(webpTarget(readImageInfo(vp8l(64, 64, true), "webp")!)).toBe("png");
  });

  it("refuses WebPs above the pixel limit before decoding them", () => {
    expect(codeOf(() => describeImage(vp8l(16384, 16384, false), ["webp"]))).toBe("image_too_large");
    expect(codeOf(() => describeImage(vp8(640, 480), ["png"]))).toBe("wrong_format");
  });

  it("embeds what the WebP decoder returns, and reports its failures per file", async () => {
    const png = encodePng(50, 40, red);
    const seen: boolean[] = [];
    const decodeWebp = async (_bytes: Uint8Array, info: { webp?: { lossy: boolean } }) => {
      seen.push(info.webp!.lossy);
      return { kind: "png" as const, bytes: png };
    };
    const out = await imagesToPdf([{ name: "a.webp", bytes: vp8(50, 40) }, { name: "b.webp", bytes: vp8l(50, 40, true) }], { accept: ["webp"], pageSize: "fit", decodeWebp });
    expect(out.pageCount).toBe(2);
    expect(seen).toEqual([true, false]);
    const doc = await PDFDocument.load(out.bytes);
    expect(doc.getPages().map((p) => [p.getWidth(), p.getHeight()])).toEqual([[37.5, 30], [37.5, 30]]);

    const failing = async () => {
      throw new Error("decode failed");
    };
    const err = await imagesToPdf([{ name: "a.webp", bytes: vp8(50, 40) }, { name: "b.webp", bytes: vp8(50, 40) }], { accept: ["webp"], decodeWebp: failing }).catch((e) => e);
    expect(err).toMatchObject({ code: "corrupt_image", fileIndex: 0 });
    expect(await asyncCodeOf(imagesToPdf([{ name: "a.webp", bytes: vp8(50, 40) }], { accept: ["webp"] }))).toBe("worker_unavailable");
  });
});
