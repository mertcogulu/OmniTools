import { describe, expect, it } from "vitest";
import { PDFDocument, degrees } from "pdf-lib";
import { unzipSync } from "fflate";
import { ToolError } from "@/lib/validation/errors";
import { assemblePages, normalizeRotation, rotatePages, splitPdf } from "@/tools/pdf/page-ops/engine";
import { uniqueEntryNames, zipFiles } from "@/tools/pdf/shared/zip";
import { labeledPages, makeEncryptedPdf, makePdf } from "../helpers/pdf-fixtures";
import { readPdfWithPdfJs } from "../helpers/pdfjs";

const tenPages = () => makePdf(labeledPages("D", 10, 300));

async function expectToolError(promise: Promise<unknown>, code: string) {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ToolError);
  expect((err as ToolError).code).toBe(code);
}

function expectValidPdfFraming(bytes: Uint8Array) {
  expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
  expect(new TextDecoder().decode(bytes.slice(-32))).toContain("%%EOF");
}

describe("assemblePages (extract / delete / reorder)", () => {
  it("extracts selected pages in document order with content intact", async () => {
    const out = await assemblePages(await tenPages(), [{ source: 1 }, { source: 4 }, { source: 9 }]);
    expect(out.pageCount).toBe(3);
    expect(out.warnings).toEqual([]);
    expectValidPdfFraming(out.bytes);
    const pdf = await readPdfWithPdfJs(out.bytes);
    expect(pdf.pageTexts).toEqual(["D-2", "D-5", "D-10"]);
    expect(pdf.widths).toEqual([301, 304, 309]);
  });

  it("reorders all pages and applies per-page rotation", async () => {
    const plan = [9, 8, 7, 6, 5, 4, 3, 2, 1, 0].map((source) => ({ source, rotate: source === 0 ? (90 as const) : undefined }));
    const out = await assemblePages(await tenPages(), plan);
    const pdf = await readPdfWithPdfJs(out.bytes);
    expect(pdf.pageTexts).toEqual(["D-10", "D-9", "D-8", "D-7", "D-6", "D-5", "D-4", "D-3", "D-2", "D-1"]);
    expect(pdf.rotations).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 90]);
  });

  it("keeps the document title and reports lost forms and bookmarks", async () => {
    const src = await PDFDocument.load(await makePdf(labeledPages("F", 2, 300), { withForm: true, withOutline: true }));
    src.setTitle("Quarterly report");
    const out = await assemblePages(await src.save(), [{ source: 1 }]);
    expect(out.warnings).toEqual(["forms_not_preserved", "outline_not_preserved"]);
    expect((await PDFDocument.load(out.bytes)).getTitle()).toBe("Quarterly report");
  });

  it("rejects empty or out-of-range plans and unusable files", async () => {
    await expectToolError(assemblePages(await tenPages(), []), "invalid_pages");
    await expectToolError(assemblePages(await tenPages(), [{ source: 10 }]), "invalid_pages");
    await expectToolError(assemblePages(await tenPages(), [{ source: -1 }]), "invalid_pages");
    await expectToolError(assemblePages(makeEncryptedPdf(), [{ source: 0 }]), "encrypted");
    await expectToolError(assemblePages(new TextEncoder().encode("hello"), [{ source: 0 }]), "not_pdf");
  });

  it("stops when aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    await expectToolError(assemblePages(await tenPages(), [{ source: 0 }], { signal: controller.signal }), "aborted");
  });
});

describe("rotatePages", () => {
  it("adds rotation to existing page rotation and preserves everything else", async () => {
    const src = await PDFDocument.load(await makePdf(labeledPages("R", 3, 300), { withForm: true, withOutline: true }));
    src.getPage(1).setRotation(degrees(90));
    const progress: number[] = [];
    const out = await rotatePages(await src.save(), [90, 270, -90], { onProgress: (d) => progress.push(d) });
    expect(out.pageCount).toBe(3);
    expect(progress).toEqual([0, 1, 2]);
    const pdf = await readPdfWithPdfJs(out.bytes);
    expect(pdf.rotations).toEqual([90, 0, 270]);
    expect(pdf.pageTexts).toEqual(["R-1", "R-2", "R-3"]);
    // Edited in place: the form field and outline survive.
    const doc = await PDFDocument.load(out.bytes);
    expect(doc.getForm().getFields().map((f) => f.getName())).toEqual(["name"]);
    expect(doc.catalog.has(doc.context.obj("Outlines") as never)).toBe(true);
  });

  it("leaves pages without an entry untouched and rejects too many rotations", async () => {
    const out = await rotatePages(await tenPages(), [180]);
    expect((await readPdfWithPdfJs(out.bytes)).rotations).toEqual([180, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    await expectToolError(rotatePages(await makePdf(labeledPages("X", 1, 300)), [90, 90]), "invalid_pages");
  });

  it("normalizes any multiple of 90 degrees", () => {
    expect([0, 90, 360, 450, -90, -180, 720].map(normalizeRotation)).toEqual([0, 90, 0, 90, 270, 180, 0]);
  });
});

describe("splitPdf", () => {
  it("creates one valid PDF per part", async () => {
    const out = await splitPdf(await tenPages(), [[0, 1, 2], [3, 4, 5], [6, 7, 8], [9]]);
    expect(out.files.map((f) => f.pageCount)).toEqual([3, 3, 3, 1]);
    expect(out.files.map((f) => f.pages)).toEqual([[0, 1, 2], [3, 4, 5], [6, 7, 8], [9]]);
    const texts = await Promise.all(out.files.map(async (f) => (await readPdfWithPdfJs(f.bytes)).pageTexts));
    expect(texts).toEqual([["D-1", "D-2", "D-3"], ["D-4", "D-5", "D-6"], ["D-7", "D-8", "D-9"], ["D-10"]]);
  });

  it("reports progress per part and validates parts", async () => {
    const progress: [number, number][] = [];
    await splitPdf(await tenPages(), [[0], [1]], { onProgress: (d, t) => progress.push([d, t]) });
    expect(progress).toEqual([[0, 2], [1, 2], [2, 2]]);
    await expectToolError(splitPdf(await tenPages(), []), "invalid_pages");
    await expectToolError(splitPdf(await tenPages(), [[0], []]), "invalid_pages");
    await expectToolError(splitPdf(await tenPages(), [[11]]), "invalid_pages");
  });
});

describe("zipFiles", () => {
  it("packages files under unique names that unzip byte-for-byte", async () => {
    const a = await makePdf(labeledPages("A", 1, 300));
    const b = await makePdf(labeledPages("B", 1, 300));
    const zip = zipFiles([
      { name: "part.pdf", bytes: a },
      { name: "part.pdf", bytes: b },
      { name: "../evil/x.pdf", bytes: a },
    ]);
    const entries = unzipSync(zip);
    expect(Object.keys(entries)).toEqual(["part.pdf", "part (2).pdf", ".._evil_x.pdf"]);
    expect(entries["part (2).pdf"]).toEqual(b);
  });

  it("deduplicates names case-insensitively", () => {
    expect(uniqueEntryNames(["A.pdf", "a.pdf", "a.PDF", "noext", "noext"])).toEqual(["A.pdf", "a (2).pdf", "a (3).PDF", "noext", "noext (2)"]);
  });
});
