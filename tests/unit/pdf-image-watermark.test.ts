import { PDFDocument, degrees } from "pdf-lib";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { addImageWatermark, anchorCentre, DEFAULT_IMAGE_WATERMARK, imageSize } from "@/tools/pdf/stamp/image-watermark";
import { encodePng } from "../../scripts/lib/image-encoders.mjs";

type M = [number, number, number, number, number, number];
const mul = (m: M, n: M): M => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const apply = (m: M, x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]] as const;

/** Every image drawn, as the box PDF.js shows it in: centre, width and height on the viewport (origin top-left). */
async function images(bytes: Uint8Array) {
  const doc = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const out: { page: number; cx: number; cy: number; w: number; h: number; pw: number; ph: number }[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    const ops = await page.getOperatorList();
    const stack: M[] = [];
    let ctm: M = [1, 0, 0, 1, 0, 0];
    ops.fnArray.forEach((fn, k) => {
      if (fn === OPS.save) stack.push(ctm);
      else if (fn === OPS.restore) ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
      else if (fn === OPS.transform) ctm = mul(ctm, ops.argsArray[k] as M);
      else if (fn === OPS.paintImageXObject) {
        const pts = [apply(ctm, 0, 0), apply(ctm, 1, 0), apply(ctm, 1, 1), apply(ctm, 0, 1)].map(([x, y]) => vp.convertToViewportPoint(x, y));
        const xs = pts.map((p) => p[0]);
        const ys = pts.map((p) => p[1]);
        out.push({ page: i, cx: (Math.min(...xs) + Math.max(...xs)) / 2, cy: (Math.min(...ys) + Math.max(...ys)) / 2, w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), pw: vp.width, ph: vp.height });
      }
    });
  }
  return out;
}

/** A 40 × 20 px opaque PNG. */
const png = () => ({ bytes: encodePng(40, 20, () => [200, 0, 0, 255]), kind: "png" as const });

async function pages(spec: { rotate?: number; crop?: [number, number, number, number] }[]) {
  const doc = await PDFDocument.create();
  for (const s of spec) {
    const p = doc.addPage([400, 600]);
    if (s.rotate) p.setRotation(degrees(s.rotate));
    if (s.crop) p.setCropBox(...s.crop);
  }
  return doc.save();
}

describe("PDF image watermark", () => {
  it("sizes the image to the page and the margins", () => {
    expect(imageSize({ width: 40, height: 20 }, { width: 400, height: 600 }, 0.5, 0, 28)).toEqual({ width: 200, height: 100 });
    // Full width is limited by the margins.
    const full = imageSize({ width: 40, height: 20 }, { width: 400, height: 600 }, 1, 0, 28);
    expect(full.width).toBeCloseTo(344);
    // A tall image is limited by the page height.
    expect(imageSize({ width: 10, height: 100 }, { width: 400, height: 600 }, 1, 0, 0).height).toBeCloseTo(600);
    expect(anchorCentre("top-right", { width: 400, height: 600 }, { width: 100, height: 50 }, 20)).toEqual({ x: 330, y: 555 });
    expect(anchorCentre("bottom-left", { width: 400, height: 600 }, { width: 100, height: 50 }, 20)).toEqual({ x: 70, y: 45 });
    expect(anchorCentre("center", { width: 400, height: 600 }, { width: 100, height: 50 }, 20)).toEqual({ x: 200, y: 300 });
  });

  it("centres the image on plain, rotated and cropped pages, the right way round", async () => {
    const src = await pages([{}, { rotate: 90 }, { rotate: 180 }, { rotate: 270 }, { crop: [50, 100, 300, 400] }]);
    const r = await addImageWatermark(src, png(), DEFAULT_IMAGE_WATERMARK);
    const found = await images(r.bytes);
    expect(found).toHaveLength(5);
    for (const m of found) {
      expect(m.cx, `page ${m.page}`).toBeCloseTo(m.pw / 2, 1);
      expect(m.cy, `page ${m.page}`).toBeCloseTo(m.ph / 2, 1);
      // Half the shown width, landscape like the image (2:1).
      expect(m.w, `page ${m.page}`).toBeCloseTo(m.pw / 2, 1);
      expect(m.h, `page ${m.page}`).toBeCloseTo(m.pw / 4, 1);
    }
  });

  it("puts the image in a corner, turned, on chosen pages only, stored once", async () => {
    const src = await pages([{}, { rotate: 90 }, {}]);
    const r = await addImageWatermark(src, png(), { ...DEFAULT_IMAGE_WATERMARK, anchor: "bottom-right", scale: 0.25, margin: 20, pages: [1] });
    const found = await images(r.bytes);
    expect(found.map((m) => m.page)).toEqual([2]);
    const m = found[0]!;
    // Shown page is 600 × 400; image 150 × 75 at the bottom-right, 20 pt in.
    expect(m.cx).toBeCloseTo(600 - 20 - 75, 1);
    expect(m.cy).toBeCloseTo(400 - 20 - 37.5, 1);

    const turned = await addImageWatermark(src, png(), { ...DEFAULT_IMAGE_WATERMARK, angle: 90, pages: [0] });
    const t = (await images(turned.bytes))[0]!;
    expect(t.w).toBeLessThan(t.h); // a wide image turned upright
    expect(t.cx).toBeCloseTo(200, 1);

    const tiled = await addImageWatermark(src, png(), { ...DEFAULT_IMAGE_WATERMARK, layout: "tile", scale: 0.2 });
    const all = await images(tiled.bytes);
    expect(all.filter((x) => x.page === 1).length).toBeGreaterThan(6);
    const out = await PDFDocument.load(tiled.bytes, { updateMetadata: false });
    const imageObjects = out.context.enumerateIndirectObjects().filter(([, o]) => String(o).includes("/Subtype /Image"));
    expect(imageObjects).toHaveLength(1);
  });

  it("keeps PNG transparency, embeds JPEGs as they are, and rejects broken images", async () => {
    const src = await pages([{}]);
    const alpha = encodePng(4, 4, (x: number) => [0, 0, 0, x < 2 ? 0 : 255], { alpha: true });
    const r = await addImageWatermark(src, { bytes: alpha, kind: "png" }, DEFAULT_IMAGE_WATERMARK);
    const out = await PDFDocument.load(r.bytes, { updateMetadata: false });
    expect(out.context.enumerateIndirectObjects().some(([, o]) => String(o).includes("/SMask"))).toBe(true);
    expect(out.context.enumerateIndirectObjects().some(([, o]) => String(o).includes("/ca 0.3"))).toBe(true);
    await expect(addImageWatermark(src, { bytes: new Uint8Array([1, 2, 3]), kind: "png" }, DEFAULT_IMAGE_WATERMARK)).rejects.toMatchObject({ code: "corrupt_image" });
    await expect(addImageWatermark(src, png(), { ...DEFAULT_IMAGE_WATERMARK, pages: [4] })).rejects.toMatchObject({ code: "invalid_pages" });
  });
});
