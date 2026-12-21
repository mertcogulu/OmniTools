import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { inspectPdf, mergePdfs } from "@/tools/pdf/merge-pdf/engine";
import { ToolError } from "@/lib/validation/errors";
import { labeledPages, makeEncryptedPdf, makePdf } from "../helpers/pdf-fixtures";
import { readPdfWithPdfJs } from "../helpers/pdfjs";

async function expectToolError(promise: Promise<unknown>, code: string, fileIndex?: number) {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ToolError);
  expect((err as ToolError).code).toBe(code);
  if (fileIndex !== undefined) expect((err as ToolError).fileIndex).toBe(fileIndex);
}

describe("mergePdfs", () => {
  it("merges documents with correct total page count and order", async () => {
    const a = await makePdf(labeledPages("A", 2, 300));
    const b = await makePdf(labeledPages("B", 3, 400));
    const c = await makePdf(labeledPages("C", 1, 500));

    const result = await mergePdfs([
      { name: "a.pdf", bytes: a },
      { name: "b.pdf", bytes: b },
      { name: "c.pdf", bytes: c },
    ]);

    expect(result.pageCount).toBe(6);
    expect(result.sourcePageCounts).toEqual([2, 3, 1]);
    expect(result.warnings).toEqual([]);

    // Valid PDF framing.
    const head = new TextDecoder().decode(result.bytes.slice(0, 8));
    expect(head.startsWith("%PDF-")).toBe(true);
    const tail = new TextDecoder().decode(result.bytes.slice(-32));
    expect(tail).toContain("%%EOF");

    // Independent parser confirms content and order.
    const parsed = await readPdfWithPdfJs(result.bytes);
    expect(parsed.pageCount).toBe(6);
    expect(parsed.pageTexts).toEqual(["A-1", "A-2", "B-1", "B-2", "B-3", "C-1"]);
    expect(parsed.widths).toEqual([300, 301, 400, 401, 402, 500]);
  });

  it("respects the order in which inputs are given", async () => {
    const a = await makePdf(labeledPages("A", 1, 300));
    const b = await makePdf(labeledPages("B", 1, 400));
    const result = await mergePdfs([
      { name: "b.pdf", bytes: b },
      { name: "a.pdf", bytes: a },
    ]);
    const parsed = await readPdfWithPdfJs(result.bytes);
    expect(parsed.pageTexts).toEqual(["B-1", "A-1"]);
  });

  it("allows the same document to be merged twice", async () => {
    const a = await makePdf(labeledPages("A", 2, 300));
    const result = await mergePdfs([
      { name: "a.pdf", bytes: a },
      { name: "a.pdf", bytes: a },
    ]);
    const parsed = await readPdfWithPdfJs(result.bytes);
    expect(parsed.pageTexts).toEqual(["A-1", "A-2", "A-1", "A-2"]);
  });

  it("reports progress monotonically up to completion", async () => {
    const a = await makePdf(labeledPages("A", 1, 300));
    const b = await makePdf(labeledPages("B", 1, 300));
    const events: [number, number][] = [];
    await mergePdfs(
      [
        { name: "a.pdf", bytes: a },
        { name: "b.pdf", bytes: b },
      ],
      { onProgress: (p) => events.push([p.done, p.total]) },
    );
    expect(events[0]).toEqual([0, 3]);
    expect(events.at(-1)).toEqual([3, 3]);
    for (let i = 1; i < events.length; i++) expect(events[i][0]).toBeGreaterThanOrEqual(events[i - 1][0]);
  });

  it("writes OmniTools producer metadata and does not copy source titles", async () => {
    const src = await PDFDocument.create();
    src.setTitle("Secret title");
    src.addPage();
    const bytes = await src.save();
    const result = await mergePdfs([
      { name: "a.pdf", bytes },
      { name: "b.pdf", bytes },
    ]);
    const out = await PDFDocument.load(result.bytes, { updateMetadata: false });
    expect(out.getTitle()).toBeUndefined();
    expect(out.getProducer()).toContain("OmniTools");
  });

  it("warns when form fields or outlines cannot be preserved", async () => {
    const form = await makePdf(labeledPages("F", 1, 300), { withForm: true });
    const outline = await makePdf(labeledPages("O", 1, 300), { withOutline: true });
    const result = await mergePdfs([
      { name: "form.pdf", bytes: form },
      { name: "outline.pdf", bytes: outline },
    ]);
    expect(result.warnings).toEqual([
      { code: "forms_not_preserved", fileIndex: 0 },
      { code: "outline_not_preserved", fileIndex: 1 },
    ]);
  });

  it("rejects fewer than two files", async () => {
    const a = await makePdf(labeledPages("A", 1, 300));
    await expectToolError(mergePdfs([{ name: "a.pdf", bytes: a }]), "too_few_files");
    await expectToolError(mergePdfs([]), "too_few_files");
  });

  it("rejects non-PDF content even with a .pdf name", async () => {
    const a = await makePdf(labeledPages("A", 1, 300));
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    await expectToolError(
      mergePdfs([
        { name: "a.pdf", bytes: a },
        { name: "fake.pdf", bytes: png },
      ]),
      "not_pdf",
      1,
    );
  });

  it("rejects empty files", async () => {
    const a = await makePdf(labeledPages("A", 1, 300));
    await expectToolError(
      mergePdfs([
        { name: "empty.pdf", bytes: new Uint8Array() },
        { name: "a.pdf", bytes: a },
      ]),
      "empty_file",
      0,
    );
  });

  it("rejects encrypted PDFs with a specific error", async () => {
    const a = await makePdf(labeledPages("A", 1, 300));
    await expectToolError(
      mergePdfs([
        { name: "a.pdf", bytes: a },
        { name: "locked.pdf", bytes: makeEncryptedPdf() },
      ]),
      "encrypted",
      1,
    );
  });

  it("rejects truncated / corrupt PDFs", async () => {
    const a = await makePdf(labeledPages("A", 3, 300));
    const truncated = a.slice(0, 60);
    const err = await mergePdfs([
      { name: "a.pdf", bytes: a },
      { name: "broken.pdf", bytes: truncated },
    ]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ToolError);
    expect(["corrupt", "no_pages"]).toContain((err as ToolError).code);
    expect((err as ToolError).fileIndex).toBe(1);
  });

  it("rejects a PDF header followed by garbage", async () => {
    const a = await makePdf(labeledPages("A", 1, 300));
    const garbage = new TextEncoder().encode("%PDF-1.7\n" + "x".repeat(500));
    const err = await mergePdfs([
      { name: "a.pdf", bytes: a },
      { name: "garbage.pdf", bytes: garbage },
    ]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ToolError);
    expect(["corrupt", "no_pages"]).toContain((err as ToolError).code);
    expect((err as ToolError).fileIndex).toBe(1);
  });

  it("stops when the abort signal fires", async () => {
    const a = await makePdf(labeledPages("A", 1, 300));
    const controller = new AbortController();
    controller.abort();
    await expectToolError(
      mergePdfs(
        [
          { name: "a.pdf", bytes: a },
          { name: "b.pdf", bytes: a },
        ],
        { signal: controller.signal },
      ),
      "aborted",
    );
  });

  it("aborts mid-run after the first document", async () => {
    const a = await makePdf(labeledPages("A", 1, 300));
    const controller = new AbortController();
    await expectToolError(
      mergePdfs(
        [
          { name: "a.pdf", bytes: a },
          { name: "b.pdf", bytes: a },
          { name: "c.pdf", bytes: a },
        ],
        {
          signal: controller.signal,
          onProgress: (p) => {
            if (p.done === 1) controller.abort();
          },
        },
      ),
      "aborted",
    );
  });
});

describe("inspectPdf", () => {
  it("reports page count and features", async () => {
    const bytes = await makePdf(labeledPages("A", 4, 300), { withForm: true });
    expect(await inspectPdf(bytes)).toEqual({ pageCount: 4, hasForm: true, hasOutline: false });
  });

  it("tolerates a short junk prefix before the PDF header", async () => {
    const bytes = await makePdf(labeledPages("A", 1, 300));
    const prefixed = new Uint8Array(bytes.length + 3);
    prefixed.set([0xef, 0xbb, 0xbf]);
    prefixed.set(bytes, 3);
    expect((await inspectPdf(prefixed)).pageCount).toBe(1);
  });
});
