import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { ToolError } from "@/lib/validation/errors";
import { repairPdf } from "@/tools/pdf/repair/repair";
import { makeEncryptedPdf } from "../helpers/pdf-fixtures";
import { readPdfWithPdfJs } from "../helpers/pdfjs";

const latin1 = (b: Uint8Array) => Buffer.from(b).toString("latin1");
const bytes = (s: string) => new Uint8Array(Buffer.from(s, "latin1"));

/** Three labelled pages, written with a classic cross-reference table so the tests can damage it. */
async function plainPdf(): Promise<string> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const n of [1, 2, 3]) doc.addPage([300 + n, 200]).drawText(`R-${n}`, { x: 20, y: 100, size: 24, font });
  return latin1(await doc.save({ useObjectStreams: false }));
}

/** The text of indirect object `n` ("n 0 obj … endobj"). */
const objectText = (pdf: string, n: number) => {
  const start = pdf.indexOf(`\n${n} 0 obj`) + 1;
  return pdf.slice(start, pdf.indexOf("endobj", start) + 6);
};

const errorCode = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof ToolError ? e.code : String(e);
  }
  return "no error";
};

describe("repairPdf", () => {
  it("rewrites a healthy PDF unchanged in content and reports nothing", async () => {
    const r = await repairPdf(bytes(await plainPdf()));
    expect(r.report).toEqual({ xrefDamaged: false, trailerMissing: false, truncated: false, invalidObjects: 0, lengthsFixed: 0, pageTreeRebuilt: false, missingRefs: 0, sizesAdded: 0, pages: 3 });
    const pdf = await readPdfWithPdfJs(r.bytes);
    expect(pdf.pageTexts).toEqual(["R-1", "R-2", "R-3"]);
    expect(pdf.widths).toEqual([301, 302, 303]);
  });

  it("rebuilds a wrong startxref and a missing trailer", async () => {
    const pdf = await plainPdf();
    const badXref = pdf.replace(/startxref\s+\d+/, "startxref\n7");
    let r = await repairPdf(bytes(badXref));
    expect(r.report).toMatchObject({ xrefDamaged: true, trailerMissing: false, pages: 3 });
    expect((await readPdfWithPdfJs(r.bytes)).pageTexts).toEqual(["R-1", "R-2", "R-3"]);

    const noTrailer = pdf.slice(0, pdf.lastIndexOf("endobj") + 6);
    r = await repairPdf(bytes(noTrailer));
    expect(r.report).toMatchObject({ xrefDamaged: true, trailerMissing: true, truncated: false, pages: 3 });
    expect((await readPdfWithPdfJs(r.bytes)).pageTexts).toEqual(["R-1", "R-2", "R-3"]);
    // The copy has a proper cross-reference table again.
    expect(latin1(r.bytes)).toMatch(/xref\s+0 \d+[\s\S]*trailer[\s\S]*startxref\s+\d+\s+%%EOF\s*$/);
  });

  it("fixes wrong stream lengths and drops unreadable objects", async () => {
    let pdf = await plainPdf();
    // pdf-lib's layout: 1 page tree, 2 catalog, 3 info, 4 font, then each page and its content (5–6, 7–8, 9–10).
    // Page 1's content stream claims the wrong length.
    const content = objectText(pdf, 6);
    expect(content).toContain("stream");
    pdf = pdf.replace(content, content.replace(/\/Length \d+/, "/Length 3"));
    // The Info dictionary is garbled.
    const info = objectText(pdf, 3);
    expect(info).toContain("/Producer");
    pdf = pdf.replace(info, "3 0 obj\n<< /Producer (pdf-lib ) ]] >> >> endobj");
    const r = await repairPdf(bytes(pdf));
    expect(r.report.lengthsFixed).toBe(1);
    expect(r.report.invalidObjects).toBe(1);
    expect((await readPdfWithPdfJs(r.bytes)).pageTexts).toEqual(["R-1", "R-2", "R-3"]);
  });

  it("recovers a file cut off mid-way, keeping pages whose content survived", async () => {
    const pdf = await plainPdf();
    // Cut inside the last page's content stream.
    const cut = pdf.indexOf("stream", pdf.indexOf(objectText(pdf, 10))) + 10;
    const r = await repairPdf(bytes(pdf.slice(0, cut)));
    expect(r.report.truncated).toBe(true);
    expect(r.report.pages).toBe(3);
    expect(r.report.missingRefs).toBeGreaterThan(0);
    const out = await readPdfWithPdfJs(r.bytes);
    expect(out.pageCount).toBe(3);
    expect(out.pageTexts.slice(0, 2)).toEqual(["R-1", "R-2"]);
    expect(out.pageTexts[2]).toBe("");
  });

  it("rebuilds a lost page tree from the surviving pages, in order", async () => {
    let pdf = await plainPdf();
    // Object 1 is the page tree; lose it entirely.
    pdf = pdf.replace(objectText(pdf, 1), "1 0 obj\nnull\nendobj");
    // Page 2 also lost its size.
    const page2 = objectText(pdf, 7);
    expect(page2).toContain("/Type /Page");
    pdf = pdf.replace(page2, page2.replace(/\/MediaBox \[[^\]]*\]/, "/MediaBox [0 0 0]"));
    const r = await repairPdf(bytes(pdf));
    expect(r.report).toMatchObject({ pageTreeRebuilt: true, sizesAdded: 1, pages: 3 });
    const out = await readPdfWithPdfJs(r.bytes);
    expect(out.pageTexts).toEqual(["R-1", "R-2", "R-3"]);
    expect(out.widths).toEqual([301, 612, 303]);
  });

  it("does not bring back pages that were deleted on purpose", async () => {
    const doc = await PDFDocument.load(bytes(await plainPdf()));
    doc.removePage(1);
    // pdf-lib keeps the removed page object in the file, still pointing at its old parent.
    const saved = latin1(await doc.save({ useObjectStreams: false }));
    expect(saved).toContain("/MediaBox [ 0 0 302 200 ]");
    const r = await repairPdf(bytes(saved));
    expect(r.report).toMatchObject({ pageTreeRebuilt: false, pages: 2 });
    expect((await readPdfWithPdfJs(r.bytes)).pageTexts).toEqual(["R-1", "R-3"]);
    // The unused page is dropped from the copy.
    expect(latin1(r.bytes)).not.toContain("/MediaBox [ 0 0 302 200 ]");
  });

  it("refuses files it cannot read", async () => {
    expect(await errorCode(repairPdf(new Uint8Array()))).toBe("empty_file");
    expect(await errorCode(repairPdf(bytes("hello")))).toBe("not_pdf");
    expect(await errorCode(repairPdf(new Uint8Array(readFileSync("tests/fixtures/truncated.pdf"))))).toBe("corrupt");
    expect(await errorCode(repairPdf(makeEncryptedPdf()))).toBe("encrypted");
  });
});
