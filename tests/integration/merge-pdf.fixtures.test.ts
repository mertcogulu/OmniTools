/**
 * Integration test against the committed on-disk fixtures (the same files the
 * browser test uploads). Output is verified independently with PDF.js.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { inspectPdf, mergePdfs } from "@/tools/pdf/merge-pdf/engine";
import { ToolError } from "@/lib/validation/errors";
import { readPdfWithPdfJs } from "../helpers/pdfjs";

const fixture = (name: string) => new Uint8Array(readFileSync(`tests/fixtures/${name}`));

describe("Merge PDF with fixture files", () => {
  it("merges A(2) + B(3) + C(1) into 6 pages in order", async () => {
    const result = await mergePdfs([
      { name: "a-2-pages.pdf", bytes: fixture("a-2-pages.pdf") },
      { name: "b-3-pages.pdf", bytes: fixture("b-3-pages.pdf") },
      { name: "c-1-page.pdf", bytes: fixture("c-1-page.pdf") },
    ]);
    const parsed = await readPdfWithPdfJs(result.bytes);
    expect(parsed.pageCount).toBe(6);
    expect(parsed.pageTexts).toEqual(["A-1", "A-2", "B-1", "B-2", "B-3", "C-1"]);
    expect(parsed.widths).toEqual([300, 301, 400, 401, 402, 500]);
  });

  it("flags the form fixture with a forms warning but still merges it", async () => {
    const result = await mergePdfs([
      { name: "form-1-page.pdf", bytes: fixture("form-1-page.pdf") },
      { name: "c-1-page.pdf", bytes: fixture("c-1-page.pdf") },
    ]);
    expect(result.warnings).toEqual([{ code: "forms_not_preserved", fileIndex: 0 }]);
    expect((await readPdfWithPdfJs(result.bytes)).pageTexts[1]).toBe("C-1");
  });

  it.each([
    ["encrypted.pdf", ["encrypted"]],
    ["truncated.pdf", ["corrupt", "no_pages"]],
    ["image-named-as.pdf", ["not_pdf"]],
    ["empty.pdf", ["empty_file"]],
  ])("rejects %s", async (name, codes) => {
    const err = await inspectPdf(fixture(name)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ToolError);
    expect(codes).toContain((err as ToolError).code);
  });
});
