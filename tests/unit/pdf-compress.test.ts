import { readFileSync } from "node:fs";
import { zlibSync } from "fflate";
import { PDFDocument, PDFName, PDFRawStream, PDFRef } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { compressPdf, unpredictPng, type ImageJob, type Recompress } from "@/tools/pdf/compress/compress";
import { encodePng } from "../../scripts/lib/image-encoders.mjs";

const SMALL_JPEG = readFileSync("tests/fixtures/photo-landscape.jpg");
const LARGE_JPEG = readFileSync("tests/fixtures/photo-large.jpg");

/** A stand-in for the canvas: records what it was given and answers with a small real JPEG. */
function stub() {
  const seen: (Omit<ImageJob, "bytes"> & { length: number; target: { maxSide: number; quality: number } })[] = [];
  const fn: Recompress = async (img, target) => {
    seen.push({ kind: img.kind, width: img.width, height: img.height, components: img.components, length: img.bytes.length, target } as never);
    const k = Math.min(1, target.maxSide / Math.max(img.width, img.height));
    return { bytes: new Uint8Array(SMALL_JPEG), width: Math.round(img.width * k), height: Math.round(img.height * k) };
  };
  return { fn, seen };
}

const images = (doc: PDFDocument) =>
  doc.context
    .enumerateIndirectObjects()
    .map(([, o]) => o)
    .filter((o): o is PDFRawStream => o instanceof PDFRawStream && o.dict.get(PDFName.of("Subtype")) === PDFName.of("Image"));

describe("PDF compression", () => {
  it("undoes PNG predictors", () => {
    // Two rows of 2 gray pixels: Sub filter, then Up filter.
    expect([...unpredictPng(new Uint8Array([1, 10, 5, 2, 1, 1]), 2, 2, 1)!]).toEqual([10, 15, 11, 16]);
    // Paeth on the second row.
    expect([...unpredictPng(new Uint8Array([0, 10, 20, 4, 1, 1]), 2, 2, 1)!]).toEqual([10, 20, 11, 21]);
    expect(unpredictPng(new Uint8Array([9, 1, 2]), 2, 1, 1)).toBeNull();
  });

  it("re-encodes photos, keeps masks, deflates raw streams and drops orphans", async () => {
    const src = await PDFDocument.create();
    const page = src.addPage([600, 800]);
    const jpg = await src.embedJpg(LARGE_JPEG);
    page.drawImage(jpg, { x: 0, y: 400, width: 600, height: 400 });
    const png = await src.embedPng(encodePng(400, 300, (x: number, y: number) => [(x * 7) % 256, (y * 3) % 256, (x ^ y) % 256, x < 200 ? 255 : 128], { alpha: true }));
    page.drawImage(png, { x: 0, y: 0, width: 400, height: 300 });
    const tiny = await src.embedPng(encodePng(20, 20, () => [0, 0, 0, 255]));
    page.drawImage(tiny, { x: 500, y: 0, width: 20, height: 20 });
    // An uncompressed content stream and an object nothing uses.
    const raw = src.context.register(src.context.stream("q 1 0 0 1 0 0 cm 0 0 m 100 100 l S Q\n".repeat(20)));
    page.node.addContentStream(raw);
    const orphan = src.context.register(src.context.obj({ Unused: "yes" }));
    const before = await src.save({ useObjectStreams: false });

    const { fn, seen } = stub();
    const progress: number[] = [];
    const r = await compressPdf(before, "balanced", fn, (done) => progress.push(done));
    expect(r.unchanged).toBe(false);
    expect(r.after).toBeLessThan(r.before);
    expect(r.after).toBe(r.bytes.length);
    // The JPEG photo and the PNG's colour image; not the 20 × 20 icon, not the PNG's alpha mask.
    expect(seen.map((s) => [s.kind, s.width, s.height, s.components])).toEqual([
      ["jpeg", 1600, 1200, 3],
      ["raw", 400, 300, 3],
    ]);
    expect(seen[0]!.target).toEqual({ maxSide: 1800, quality: 0.7 });
    expect(r).toMatchObject({ images: 2, recompressed: 2 });
    expect(progress.at(-1)).toBe(progress.length - 1);

    const out = await PDFDocument.load(r.bytes);
    const imgs = images(out);
    const dct = imgs.filter((s) => s.dict.get(PDFName.of("Filter")) === PDFName.of("DCTDecode"));
    expect(dct).toHaveLength(2);
    // The PNG keeps its soft mask, untouched.
    const withMask = dct.find((s) => s.dict.has(PDFName.of("SMask")))!;
    const mask = out.context.lookup(withMask.dict.get(PDFName.of("SMask")) as PDFRef) as PDFRawStream;
    expect(mask.dict.get(PDFName.of("Filter"))).toBe(PDFName.of("FlateDecode"));
    expect(String(mask.dict.get(PDFName.of("Width")))).toBe("400");
    expect(withMask.dict.has(PDFName.of("DecodeParms"))).toBe(false);
    // Every stream is compressed now, and the orphan is gone.
    const streams = out.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream);
    expect(streams.every(([, o]) => (o as PDFRawStream).dict.has(PDFName.of("Filter")))).toBe(true);
    expect(out.context.lookup(orphan)).toBeUndefined();
    // PDF.js still opens and draws it.
    const pdf = await getDocument({ data: r.bytes.slice(), verbosity: 0 }).promise;
    expect((await (await pdf.getPage(1)).getOperatorList()).fnArray.length).toBeGreaterThan(0);
  });

  it("re-encodes Flate images with PNG predictors and raw images", async () => {
    const src = await PDFDocument.create();
    const page = src.addPage([300, 300]);
    const w = 200;
    const h = 150;
    // Noisy rows (so the original is not tiny), each with the Up filter.
    let seed = 7;
    const rows = new Uint8Array((w + 1) * h).map((_, i) => (i % (w + 1) === 0 ? 2 : (seed = (seed * 1103515245 + 12345) >>> 0) >>> 24));
    const predicted = src.context.register(src.context.stream(zlibSync(rows), { Type: "XObject", Subtype: "Image", Width: w, Height: h, ColorSpace: "DeviceGray", BitsPerComponent: 8, Filter: "FlateDecode", DecodeParms: { Predictor: 15, Colors: 1, BitsPerComponent: 8, Columns: w } }));
    const bare = src.context.register(src.context.stream(new Uint8Array(w * h * 3).fill(90), { Type: "XObject", Subtype: "Image", Width: w, Height: h, ColorSpace: "DeviceRGB", BitsPerComponent: 8 }));
    page.node.setXObject(PDFName.of("Im1"), predicted);
    page.node.setXObject(PDFName.of("Im2"), bare);
    const { fn, seen } = stub();
    const r = await compressPdf(await src.save(), "strong", fn);
    expect(seen.map((s) => [s.kind, s.components, s.length])).toEqual([
      ["raw", 1, w * h],
      ["raw", 3, w * h * 3],
    ]);
    const out = await PDFDocument.load(r.bytes);
    const gray = out.context.lookup(predicted) as PDFRawStream;
    // Canvas JPEGs are RGB.
    expect(gray.dict.get(PDFName.of("ColorSpace"))).toBe(PDFName.of("DeviceRGB"));
    expect(gray.dict.has(PDFName.of("DecodeParms"))).toBe(false);
  });

  it("tries the full size when a scaled copy is not smaller", async () => {
    const src = await PDFDocument.create();
    src.addPage([600, 800]).drawImage(await src.embedJpg(LARGE_JPEG), { x: 0, y: 0, width: 600, height: 450 });
    const sizes: number[] = [];
    const r = await compressPdf(await src.save(), "strong", async (img, target) => {
      const k = Math.min(1, target.maxSide / Math.max(img.width, img.height));
      sizes.push(target.maxSide);
      // Scaled: bigger than the original; full size: small.
      return k < 1 ? { bytes: new Uint8Array(LARGE_JPEG.length * 2), width: 1200, height: 900 } : { bytes: new Uint8Array(SMALL_JPEG), width: img.width, height: img.height };
    });
    expect(sizes).toEqual([1200, 1600]);
    expect(r.recompressed).toBe(1);
  });

  it("keeps the original when nothing gets smaller", async () => {
    const src = await PDFDocument.create();
    src.addPage();
    const bytes = await src.save();
    const r = await compressPdf(bytes, "light", stub().fn);
    expect(r.unchanged).toBe(true);
    expect(r.bytes).toBe(bytes);
    await expect(compressPdf(readFileSync("tests/fixtures/encrypted.pdf"), "light", stub().fn)).rejects.toThrow(/encrypted/);
  });
});
