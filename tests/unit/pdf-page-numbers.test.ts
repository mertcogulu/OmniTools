import { PDFDocument, StandardFonts, degrees } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { addPageNumbers, DEFAULT_PAGE_NUMBERS, pageLabel, shownSize, toUserSpace, unsupportedChars, winAnsiUnsupported } from "@/tools/pdf/stamp/page-numbers";

/** Pages of 400 × 600 pt: plain, rotated 90, 180 and 270, and one with a crop box. */
async function sample(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (const r of [0, 90, 180, 270]) doc.addPage([400, 600]).setRotation(degrees(r));
  const cropped = doc.addPage([400, 600]);
  cropped.setCropBox(50, 100, 300, 400);
  return doc.save();
}

/** Where PDF.js shows each text run: viewport coordinates, origin top-left of the shown page. */
async function positions(bytes: Uint8Array) {
  const doc = await getDocument({ data: bytes, verbosity: 0 }).promise;
  const out: { page: number; text: string; x: number; y: number; w: number; h: number }[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    for (const item of (await page.getTextContent()).items) {
      if (!("str" in item) || !item.str.trim()) continue;
      const [x, y] = vp.convertToViewportPoint(item.transform[4], item.transform[5]);
      out.push({ page: i, text: item.str, x, y, w: vp.width, h: vp.height });
    }
  }
  return out;
}

describe("PDF page numbers", () => {
  it("fills in templates", () => {
    expect(pageLabel("{n}", 3, 9)).toBe("3");
    expect(pageLabel("Page {n} of {total}", 3, 9)).toBe("Page 3 of 9");
    expect(pageLabel("- {n} -", 12, 12)).toBe("- 12 -");
  });

  it("maps shown positions to page space for every rotation", () => {
    const box = { x: 10, y: 20, width: 400, height: 600 };
    expect(toUserSpace(box, 0, 5, 7)).toEqual({ x: 15, y: 27, angle: 0 });
    expect(toUserSpace(box, 90, 5, 7)).toEqual({ x: 403, y: 25, angle: 90 });
    expect(toUserSpace(box, 180, 5, 7)).toEqual({ x: 405, y: 613, angle: 180 });
    expect(toUserSpace(box, 270, 5, 7)).toEqual({ x: 17, y: 615, angle: 270 });
    expect(shownSize(box, 90)).toEqual({ width: 600, height: 400 });
    expect(shownSize(box, -90)).toEqual({ width: 600, height: 400 });
  });

  it("puts the number at the visible bottom centre of plain, rotated and cropped pages", async () => {
    const r = await addPageNumbers(await sample(), DEFAULT_PAGE_NUMBERS);
    expect(r.numbered).toBe(5);
    const pos = await positions(r.bytes);
    expect(pos.map((p) => p.text)).toEqual(["1", "2", "3", "4", "5"]);
    for (const p of pos) {
      // Baseline 28 pt above the shown bottom edge, centred (text is ~6 pt wide).
      expect(p.y, `page ${p.page}`).toBeCloseTo(p.h - 28, 0);
      expect(Math.abs(p.x + 3 - p.w / 2), `page ${p.page}`).toBeLessThan(3);
    }
    expect(pos[1]!.w).toBe(600); // rotated pages are shown landscape
    expect(pos[4]!.w).toBe(300); // the crop box is what is shown
  });

  it("skips a cover, starts at a chosen number, mirrors on even pages and fills {total}", async () => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < 4; i++) doc.addPage([400, 600]);
    const r = await addPageNumbers(await doc.save(), { ...DEFAULT_PAGE_NUMBERS, template: "Page {n} of {total}", fromPage: 2, startAt: 1, horizontal: "right", vertical: "top", mirror: true });
    const pos = await positions(r.bytes);
    expect(pos.map((p) => [p.page, p.text])).toEqual([
      [2, "Page 1 of 3"],
      [3, "Page 2 of 3"],
      [4, "Page 3 of 3"],
    ]);
    // Odd numbers on the right, even on the left; top margin measured to the cap height.
    expect(pos[0]!.x).toBeGreaterThan(250);
    expect(pos[1]!.x).toBeCloseTo(28, 0);
    expect(pos[2]!.x).toBeGreaterThan(250);
    expect(pos[0]!.y).toBeCloseTo(28 + 11 * 0.72, 0);
  });

  it("keeps the rest of the document, and rejects characters the standard font lacks", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([400, 600]);
    doc.setTitle("Keep me");
    const r = await addPageNumbers(await doc.save(), DEFAULT_PAGE_NUMBERS);
    expect((await PDFDocument.load(r.bytes, { updateMetadata: false })).getTitle()).toBe("Keep me");
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    expect(unsupportedChars(font, "Sayfa {n} / Seite é")).toEqual([]);
    expect(unsupportedChars(font, "Sayfa ş ğ İ Стр")).toEqual(["ş", "ğ", "İ", "С", "т", "р"]);
    // The quick check agrees with the font for every character up to U+05FF and the Windows-1252 extras.
    const all = Array.from({ length: 0x600 - 0x20 }, (_, i) => String.fromCodePoint(0x20 + i)).join("") + "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
    expect(winAnsiUnsupported(all)).toEqual(unsupportedChars(font, all));
    await expect(addPageNumbers(r.bytes, { ...DEFAULT_PAGE_NUMBERS, template: "Страница {n}" })).rejects.toMatchObject({ code: "unsupported_output" });
    await expect(addPageNumbers(r.bytes, { ...DEFAULT_PAGE_NUMBERS, fromPage: 5 })).rejects.toMatchObject({ code: "invalid_pages" });
  });
});
