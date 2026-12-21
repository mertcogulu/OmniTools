/**
 * Integration test of the page tools against the committed fixtures, through
 * the same runner the Web Worker uses (including ZIP packaging for Split).
 * Output is verified independently with PDF.js.
 */
import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { ToolError } from "@/lib/validation/errors";
import { assemble, inspect, rotate, split } from "@/tools/pdf/page-ops/run";
import { parsePageRanges, rangesToParts } from "@/tools/pdf/page-ops/ranges";
import { readPdfWithPdfJs } from "../helpers/pdfjs";

const buffer = (name: string) => {
  const b = readFileSync(`tests/fixtures/${name}`);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const texts = async (buf: ArrayBuffer) => (await readPdfWithPdfJs(new Uint8Array(buf))).pageTexts;

describe("page tools with fixture files", () => {
  it("inspects the 10-page fixture", async () => {
    expect(await inspect({ buffer: buffer("d-10-pages.pdf") })).toEqual({ pageCount: 10, hasForm: false, hasOutline: false });
  });

  it("splits by custom ranges into a ZIP of named PDFs", async () => {
    const parsed = parsePageRanges("1-3, 4-8, 10", 10);
    if (!parsed.ok) throw new Error("ranges");
    const out = await split({ buffer: buffer("d-10-pages.pdf"), parts: rangesToParts(parsed.ranges), baseName: "report" });
    expect(out.kind).toBe("zip");
    expect(out.pageCount).toBe(9);
    const entries = unzipSync(new Uint8Array(out.buffer));
    expect(Object.keys(entries)).toEqual(["report-pages-1-3.pdf", "report-pages-4-8.pdf", "report-page-10.pdf"]);
    expect((await readPdfWithPdfJs(entries["report-pages-4-8.pdf"])).pageTexts).toEqual(["D-4", "D-5", "D-6", "D-7", "D-8"]);
  });

  it("returns a plain PDF when Split produces one part", async () => {
    const out = await split({ buffer: buffer("d-10-pages.pdf"), parts: [[1, 2]], baseName: "x" });
    expect(out.kind).toBe("pdf");
    expect(await texts(out.buffer)).toEqual(["D-2", "D-3"]);
  });

  it("extracts, deletes and reorders through assemble", async () => {
    const extracted = await assemble({ buffer: buffer("d-10-pages.pdf"), plan: [0, 4, 9].map((source) => ({ source })) });
    expect(await texts(extracted.buffer)).toEqual(["D-1", "D-5", "D-10"]);
    const kept = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter((p) => ![1, 6, 7].includes(p));
    const deleted = await assemble({ buffer: buffer("d-10-pages.pdf"), plan: kept.map((source) => ({ source })) });
    expect(await texts(deleted.buffer)).toEqual(["D-1", "D-3", "D-4", "D-5", "D-6", "D-9", "D-10"]);
    const reordered = await assemble({ buffer: buffer("b-3-pages.pdf"), plan: [2, 0, 1].map((source) => ({ source })) });
    expect(await texts(reordered.buffer)).toEqual(["B-3", "B-1", "B-2"]);
  });

  it("rotates in place and keeps the form fixture's warnings off", async () => {
    const out = await rotate({ buffer: buffer("form-1-page.pdf"), rotations: [90] });
    expect(out.warnings).toEqual([]);
    expect((await readPdfWithPdfJs(new Uint8Array(out.buffer))).rotations).toEqual([90]);
  });

  it("warns that forms are lost when pages are copied out of the form fixture", async () => {
    const out = await assemble({ buffer: buffer("form-1-page.pdf"), plan: [{ source: 0 }] });
    expect(out.warnings).toEqual(["forms_not_preserved"]);
  });

  it.each([
    ["encrypted.pdf", "encrypted"],
    ["truncated.pdf", "corrupt"],
    ["image-named-as.pdf", "not_pdf"],
    ["empty.pdf", "empty_file"],
  ])("rejects %s with %s", async (name, code) => {
    const err = await inspect({ buffer: buffer(name) }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ToolError);
    expect([code, "no_pages"]).toContain((err as ToolError).code);
  });
});
