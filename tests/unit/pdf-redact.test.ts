import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { assembleRedacted, findTextBoxes, normalizeBox, type TextItem } from "@/tools/pdf/redact/redact";
import { encodePng } from "../../scripts/lib/image-encoders.mjs";
import { readPdfWithPdfJs } from "../helpers/pdfjs";

async function source(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const n of [1, 2, 3]) doc.addPage([300, 200]).drawText(`Page ${n} secret`, { x: 20, y: 100, size: 20, font });
  doc.setTitle("Contains the secret");
  doc.setSubject("secret");
  const outline = doc.context.obj({ Type: "Outlines", Count: 0 });
  doc.catalog.set(doc.context.obj("Outlines") as never, doc.context.register(outline));
  return doc.save();
}

/** A plain black PNG standing in for a redacted page render. */
const blackPng = (): Uint8Array => encodePng(30, 20, () => [0, 0, 0, 255]);

describe("assembleRedacted", () => {
  it("replaces redacted pages with images and keeps the others, without the document's extras", async () => {
    const out = await assembleRedacted(await source(), [
      { kind: "keep", index: 0 },
      { kind: "image", bytes: blackPng(), type: "png", widthPt: 300, heightPt: 200 },
      { kind: "keep", index: 2 },
    ]);
    const pdf = await readPdfWithPdfJs(out);
    expect(pdf.pageTexts).toEqual(["Page 1 secret", "", "Page 3 secret"]);
    expect(pdf.widths).toEqual([300, 300, 300]);
    const doc = await PDFDocument.load(out);
    expect(doc.getTitle()).toBeUndefined();
    expect(doc.getSubject()).toBeUndefined();
    expect(doc.catalog.get(doc.context.obj("Outlines") as never)).toBeUndefined();
    // "secret" from page 2 appears nowhere in the file.
    expect(Buffer.from(out).toString("latin1").match(/secret/g)).toBeNull();
  });

  it("refuses page numbers outside the document", async () => {
    await expect(assembleRedacted(await source(), [{ kind: "keep", index: 7 }])).rejects.toMatchObject({ code: "invalid_pages" });
  });
});

describe("normalizeBox", () => {
  it("flips boxes drawn backwards, clamps them to the page and drops specks", () => {
    expect(normalizeBox({ x: 0.5, y: 0.5, w: -0.2, h: -0.1 })).toEqual({ x: 0.3, y: 0.4, w: 0.2, h: 0.09999999999999998 });
    expect(normalizeBox({ x: 0.9, y: -0.1, w: 0.3, h: 0.3 })).toEqual({ x: 0.9, y: 0, w: 0.09999999999999998, h: 0.19999999999999998 });
    expect(normalizeBox({ x: 0.2, y: 0.2, w: 0.001, h: 0.3 })).toBeNull();
  });
});

describe("findTextBoxes", () => {
  const items: TextItem[] = [
    { str: "Patient: Jane", x: 0.1, y: 0.1, w: 0.26, h: 0.04 },
    { str: " Doe", x: 0.36, y: 0.1, w: 0.08, h: 0.04, hasEOL: true },
    { str: "JANE DOE was seen by Dr. İNCE", x: 0.1, y: 0.2, w: 0.58, h: 0.04 },
  ];

  it("finds every occurrence, ignoring case, across pieces and line breaks", () => {
    const boxes = findTextBoxes(items, "jane doe");
    // "Jane" + " Doe" on line 1 (two pieces), "JANE DOE" on line 2.
    expect(boxes).toHaveLength(3);
    const [a, b, c] = boxes;
    expect(a.x).toBeCloseTo(0.1 + (0.26 * 9) / 13 - 0.004, 3);
    expect(a.x + a.w).toBeCloseTo(0.36 + 0.004, 3);
    expect(b.x).toBeCloseTo(0.36 - 0.004, 3);
    expect(c.x).toBeCloseTo(0.1 - 0.004, 3);
    expect(c.w).toBeCloseTo((0.58 * 8) / 29 + 0.008, 3);
    expect(c.y).toBeCloseTo(0.2 - 0.006, 4);
  });

  it("matches Turkish dotted and dotless i either way, and respects Match case", () => {
    expect(findTextBoxes(items, "ince")).toHaveLength(1);
    expect(findTextBoxes(items, "jane", { matchCase: true })).toHaveLength(0);
    expect(findTextBoxes(items, "Jane", { matchCase: true })).toHaveLength(1);
    expect(findTextBoxes(items, "   ")).toEqual([]);
  });

  it("uses measured character positions and padding when the page gives them", () => {
    // "iiWW": narrow letters first, so "WW" starts well before the middle.
    const [b] = findTextBoxes([{ str: "iiWW", x: 0.1, y: 0.1, w: 0.2, h: 0.04, offsets: [0, 0.1, 0.2, 0.6, 1], padX: 0.01 }], "ww");
    expect(b.x).toBeCloseTo(0.1 + 0.2 * 0.2 - 0.01, 6);
    expect(b.w).toBeCloseTo(0.2 * 0.8 + 0.02, 6);
  });

  it("covers the whole piece for text running up or down the page", () => {
    const boxes = findTextBoxes([{ str: "Confidential", x: 0.9, y: 0.2, w: 0.03, h: 0.5, vertical: true }], "dential");
    expect(boxes).toHaveLength(1);
    const [b] = boxes;
    [b.x, b.y, b.w, b.h].forEach((v, i) => expect(v).toBeCloseTo([0.896, 0.196, 0.038, 0.508][i], 6));
  });
});
