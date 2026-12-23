import { PDFDocument, degrees } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { addTextWatermark, DEFAULT_TEXT_WATERMARK, fittedSize, rotatedBounds, tileCentres, watermarkLines } from "@/tools/pdf/stamp/text-watermark";

/** Text runs as PDF.js shows them: centre of each run in viewport coordinates (origin top-left), and its angle. */
async function runs(bytes: Uint8Array) {
  const doc = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const out: { page: number; text: string; cx: number; cy: number; angle: number; w: number; h: number; width: number }[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    for (const item of (await page.getTextContent()).items) {
      if (!("str" in item) || !item.str.trim()) continue;
      const [a, b, , , e, f] = item.transform as number[];
      // Text direction in page space, then into the viewport (which flips y and applies /Rotate).
      const [x0, y0] = vp.convertToViewportPoint(e, f);
      const [x1, y1] = vp.convertToViewportPoint(e + (a / Math.hypot(a, b)) * item.width, f + (b / Math.hypot(a, b)) * item.width);
      const angle = Math.round((Math.atan2(-(y1 - y0), x1 - x0) * 180) / Math.PI);
      out.push({ page: i, text: item.str, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, angle, w: vp.width, h: vp.height, width: item.width });
    }
  }
  return out;
}

async function pages(spec: { rotate?: number; crop?: [number, number, number, number] }[]) {
  const doc = await PDFDocument.create();
  for (const s of spec) {
    const p = doc.addPage([400, 600]);
    if (s.rotate) p.setRotation(degrees(s.rotate));
    if (s.crop) p.setCropBox(...s.crop);
  }
  return doc.save();
}

describe("PDF text watermark", () => {
  it("splits lines and works out sizes", () => {
    expect(watermarkLines("  DRAFT \n\n Confidential\n")).toEqual(["DRAFT", "Confidential"]);
    expect(watermarkLines("a\nb\nc\nd\ne")).toHaveLength(4);
    expect(rotatedBounds(10, 2, 0)).toEqual({ width: 10, height: 2 });
    const r = rotatedBounds(10, 2, 90);
    expect(r.width).toBeCloseTo(2);
    expect(r.height).toBeCloseTo(10);
    // A 10 × 1 block on a 400 × 600 page, flat: width limits it (0.8 × 400 / 10).
    expect(fittedSize(10, 1, 0, { width: 400, height: 600 })).toBeCloseTo(32);
  });

  it("tiles cover the whole page", () => {
    const c = tileCentres({ width: 400, height: 600 }, { width: 100, height: 40 });
    expect(Math.min(...c.map((p) => p.x))).toBeLessThanOrEqual(0);
    expect(Math.max(...c.map((p) => p.x))).toBeGreaterThanOrEqual(400 - 150);
    expect(Math.min(...c.map((p) => p.y))).toBeLessThanOrEqual(0 + 88);
    expect(Math.max(...c.map((p) => p.y))).toBeGreaterThanOrEqual(600 - 88);
  });

  it("centres a diagonal mark on plain, rotated and cropped pages, reading the same way on screen", async () => {
    const src = await pages([{}, { rotate: 90 }, { rotate: 180 }, { rotate: 270 }, { crop: [50, 100, 300, 400] }]);
    const r = await addTextWatermark(src, { ...DEFAULT_TEXT_WATERMARK, text: "DRAFT" });
    expect(r.marked).toBe(5);
    const found = await runs(r.bytes);
    expect(found).toHaveLength(5);
    for (const m of found) {
      expect(m.text).toBe("DRAFT");
      expect(m.angle, `page ${m.page}`).toBe(45);
      // The baseline's midpoint sits a little below-left of the centre (by half the cap height, turned 45°).
      expect(Math.abs(m.cx - m.w / 2), `page ${m.page}`).toBeLessThan(m.w * 0.1);
      expect(Math.abs(m.cy - m.h / 2), `page ${m.page}`).toBeLessThan(m.h * 0.1);
    }
    expect(found[1]!.w).toBe(600);
    expect(found[4]!.w).toBe(300);
  });

  it("uses a fixed size and angle, tiles, and marks only the chosen pages", async () => {
    const src = await pages([{}, {}, {}]);
    const r = await addTextWatermark(src, { ...DEFAULT_TEXT_WATERMARK, text: "COPY", size: 20, angle: 0, layout: "tile", pages: [1] });
    expect(r.marked).toBe(1);
    const found = await runs(r.bytes);
    expect(new Set(found.map((m) => m.page))).toEqual(new Set([2]));
    expect(found.length).toBeGreaterThan(10);
    for (const m of found) expect(m.angle + 0).toBe(0);
  });

  it("writes two lines, sets transparency, keeps the document and refuses unsupported letters", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([400, 600]);
    doc.setTitle("Keep me");
    const r = await addTextWatermark(await doc.save(), { ...DEFAULT_TEXT_WATERMARK, text: "DRAFT\nDo not copy", opacity: 0.3 });
    expect((await runs(r.bytes)).map((m) => m.text)).toEqual(["DRAFT", "Do not copy"]);
    const out = await PDFDocument.load(r.bytes, { updateMetadata: false });
    expect(out.getTitle()).toBe("Keep me");
    const gs = out.context.enumerateIndirectObjects().map(([, o]) => String(o)).filter((s) => s.includes("/ca 0.3"));
    expect(gs.length).toBeGreaterThan(0);
    await expect(addTextWatermark(r.bytes, { ...DEFAULT_TEXT_WATERMARK, text: "TASLAK İŞ" })).rejects.toMatchObject({ code: "unsupported_output" });
    await expect(addTextWatermark(r.bytes, { ...DEFAULT_TEXT_WATERMARK, text: "X", pages: [3] })).rejects.toMatchObject({ code: "invalid_pages" });
  });
});
