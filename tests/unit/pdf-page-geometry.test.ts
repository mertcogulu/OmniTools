import { PDFDocument, PDFName, PDFString, StandardFonts, degrees } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { duplicatePages } from "@/tools/pdf/stamp/insert-pages";
import { cropPages, fitPlan, marginsToUserSpace, MM, PAPER_SIZES, readPageSizes, resizePages } from "@/tools/pdf/stamp/page-geometry";

/** Two pages sharing one content stream, as Duplicate PDF pages makes them. */
const duplicatePagesForTest = async (bytes: Uint8Array) => (await duplicatePages(bytes, { pages: [0], copies: 1, placement: "at-end" })).bytes;

/** First text run of each page: where PDF.js shows it, as a share of the shown page, and the page size. */
async function marks(bytes: Uint8Array) {
  const doc = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const out: { text: string; fx: number; fy: number; w: number; h: number; size: number }[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    const item = (await page.getTextContent()).items.find((it) => "str" in it && it.str.trim());
    if (!item || !("str" in item)) continue;
    const [x, y] = vp.convertToViewportPoint(item.transform[4], item.transform[5]);
    out.push({ text: item.str, fx: x / vp.width, fy: y / vp.height, w: vp.width, h: vp.height, size: Math.hypot(item.transform[0], item.transform[1]) });
  }
  return out;
}

/** 400 × 600 pages, each with a label 100 pt in and 100 pt up from the lower-left of the page box, at rotations 0/90/180/270. */
async function sample() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const r of [0, 90, 180, 270]) {
    const p = doc.addPage([400, 600]);
    p.drawText(`R${r}`, { x: 100, y: 100, size: 20, font });
    p.setRotation(degrees(r));
  }
  return doc.save();
}

describe("Crop and resize PDF pages", () => {
  it("maps shown margins to the page's own sides", () => {
    const m = { top: 1, right: 2, bottom: 3, left: 4 };
    expect(marginsToUserSpace(m, 0)).toEqual(m);
    expect(marginsToUserSpace(m, 90)).toEqual({ left: 1, right: 3, bottom: 4, top: 2 });
    expect(marginsToUserSpace(m, 180)).toEqual({ left: 2, right: 4, bottom: 1, top: 3 });
    expect(marginsToUserSpace(m, 270)).toEqual({ left: 3, right: 1, bottom: 2, top: 4 });
    const plan = fitPlan({ width: 612, height: 792 }, { size: PAPER_SIZES.a4, orientation: "auto", margin: 0 });
    expect(plan.target.width).toBeCloseTo(595.28);
    expect(plan.scale).toBeCloseTo(595.28 / 612);
    expect(fitPlan({ width: 800, height: 600 }, { size: PAPER_SIZES.a4, orientation: "auto", margin: 0 }).target.width).toBeCloseTo(841.89);
  });

  it("crops the visible top of every page, whatever its rotation", async () => {
    const src = await sample();
    const before = await readPageSizes(src);
    expect(before.map((s) => [s.width, s.height])).toEqual([
      [400, 600],
      [600, 400],
      [400, 600],
      [600, 400],
    ]);
    const r = await cropPages(src, { margins: { top: 50, right: 0, bottom: 0, left: 0 }, pages: null });
    const after = await readPageSizes(r.bytes);
    expect(after.map((s) => [Math.round(s.width), Math.round(s.height)])).toEqual([
      [400, 550],
      [600, 350],
      [400, 550],
      [600, 350],
    ]);
    // The label keeps its distance from the visible bottom: it was not the top that moved under it.
    const m0 = await marks(src);
    const m1 = await marks(r.bytes);
    m0.forEach((a, i) => {
      const b = m1[i]!;
      expect((1 - b.fy) * b.h, a.text).toBeCloseTo((1 - a.fy) * a.h, 0);
    });
  });

  it("crops only chosen pages, trims other boxes, and refuses a crop that leaves nothing", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([400, 600]).setTrimBox(0, 0, 400, 600);
    doc.addPage([400, 600]);
    const r = await cropPages(await doc.save(), { margins: { top: 10 * MM, right: 10 * MM, bottom: 10 * MM, left: 10 * MM }, pages: [0] });
    const out = await PDFDocument.load(r.bytes);
    const c = out.getPage(0).getCropBox();
    expect(c.x).toBeCloseTo(28.35, 1);
    expect(c.width).toBeCloseTo(400 - 56.69, 1);
    expect(out.getPage(0).getTrimBox().width).toBeCloseTo(c.width, 1);
    expect(out.getPage(1).getCropBox().width).toBe(400);
    await expect(cropPages(r.bytes, { margins: { top: 300, right: 0, bottom: 300, left: 0 }, pages: null })).rejects.toMatchObject({ code: "output_too_large" });
  });

  it("resizes to A4, keeping each page's orientation and the content's place on it", async () => {
    const src = await sample();
    const r = await resizePages(src, { size: PAPER_SIZES.a4, orientation: "auto", margin: 0, pages: null });
    const sizes = await readPageSizes(r.bytes);
    expect(sizes.map((s) => [Math.round(s.width), Math.round(s.height)])).toEqual([
      [595, 842],
      [842, 595],
      [595, 842],
      [842, 595],
    ]);
    const before = await marks(src);
    const after = await marks(r.bytes);
    after.forEach((b, i) => {
      const a = before[i]!;
      const scale = Math.min(b.w / a.w, b.h / a.h);
      const offX = (b.w - a.w * scale) / 2;
      const offY = (b.h - a.h * scale) / 2;
      expect(b.fx * b.w, a.text).toBeCloseTo(offX + a.fx * a.w * scale, 0);
      expect(b.fy * b.h, a.text).toBeCloseTo(offY + a.fy * a.h * scale, 0);
      expect(b.size).toBeCloseTo(a.size * scale, 1);
    });
  });

  it("moves links with the content, leaves shared content of duplicates alone, and keeps margins", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage([300, 300]);
    p.drawText("X", { x: 10, y: 10, size: 10, font });
    p.node.addAnnot(doc.context.register(doc.context.obj({ Type: "Annot", Subtype: "Link", Rect: [0, 0, 100, 100], A: { S: "URI", URI: PDFString.of("https://example.org/") } })));
    const dup = await duplicatePagesForTest(await doc.save());
    // Resize only the first of two pages that share one content stream.
    const r = await resizePages(dup, { size: [600, 600], orientation: "portrait", margin: 30, pages: [0] });
    const out = await PDFDocument.load(r.bytes);
    expect(out.getPage(0).getWidth()).toBe(600);
    expect(out.getPage(1).getWidth()).toBe(300);
    const rect = out.getPage(0).node.Annots()!.lookup(0) as import("pdf-lib").PDFDict;
    // Scale 540 / 300 = 1.8, offset 30.
    expect(String(rect.get(PDFName.of("Rect")))).toBe("[ 30 30 210 210 ]");
    const m = await marks(r.bytes);
    expect(m[1]!.size).toBeCloseTo(10, 1); // the duplicate is untouched
    expect(m[0]!.size).toBeCloseTo(18, 1);
  });
});
