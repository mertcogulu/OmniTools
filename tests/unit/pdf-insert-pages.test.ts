import { PDFDocument, PDFName, PDFRef, PDFString, StandardFonts, degrees } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { blankPlan, duplicatePages, duplicatePlan, insertBlankPages, MAX_RESULT_PAGES } from "@/tools/pdf/stamp/insert-pages";
import { labeledPages, makePdf } from "../helpers/pdf-fixtures";
import { readPdfWithPdfJs } from "../helpers/pdfjs";

const order = (plan: { source: number; copy?: boolean; blank?: boolean }[]) => plan.map((p) => `${p.source + 1}${p.copy ? "'" : p.blank ? "b" : ""}`).join(" ");

describe("Duplicate and insert blank PDF pages", () => {
  it("plans the page order", () => {
    expect(order(duplicatePlan(3, { pages: [0, 2], copies: 2, placement: "after-each" }))).toBe("1 1' 1' 2 3 3' 3'");
    expect(order(duplicatePlan(3, { pages: [2, 0], copies: 1, placement: "at-end" }))).toBe("1 2 3 1' 3'");
    expect(order(duplicatePlan(3, { pages: [0, 1], copies: 2, placement: "at-end" }))).toBe("1 2 3 1' 2' 1' 2'");
    expect(order(blankPlan(3, { pages: [0, 1, 2], where: "after", count: 1, size: "match" }))).toBe("1 1b 2 2b 3 3b");
    expect(order(blankPlan(3, { pages: [0], where: "before", count: 2, size: "a4" }))).toBe("1b 1b 1 2 3");
  });

  it("duplicates pages in place, sharing content and fonts, keeping the outline and title", async () => {
    const src = await makePdf(labeledPages("A", 3, 300), { withOutline: true });
    const doc0 = await PDFDocument.load(src);
    doc0.setTitle("Report");
    const r = await duplicatePages(await doc0.save(), { pages: [1], copies: 2, placement: "after-each" });
    expect(r.added).toBe(2);
    const read = await readPdfWithPdfJs(r.bytes);
    expect(read.pageTexts).toEqual(["A-1", "A-2", "A-2", "A-2", "A-3"]);
    expect(read.widths).toEqual([300, 301, 301, 301, 302]);
    const out = await PDFDocument.load(r.bytes, { updateMetadata: false });
    expect(out.getTitle()).toBe("Report");
    expect(out.catalog.has(PDFName.of("Outlines"))).toBe(true);
    // The copies point to the very same content stream and resources as the original.
    const [, a, b] = out.getPages();
    expect(String(a!.node.get(PDFName.of("Contents")))).toBe(String(b!.node.get(PDFName.of("Contents"))));
    expect(String(a!.node.get(PDFName.of("Contents")))).toMatch(/\d+ 0 R/);
    expect(String(a!.node.Resources())).toBe(String(b!.node.Resources()));
    expect(out.context.enumerateIndirectObjects().filter(([, o]) => String(o).includes("/Type /Font")).length).toBe(1);
    // Barely larger: two small page dictionaries.
    expect(r.bytes.length - src.length).toBeLessThan(600);
  });

  it("carries inherited attributes and links, but not form widgets", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage([300, 200]);
    p.drawText("FORM", { x: 20, y: 150, size: 18, font });
    p.setRotation(degrees(90));
    doc.getForm().createTextField("name").addToPage(p, { x: 20, y: 20, width: 100, height: 20 });
    const link = doc.context.register(doc.context.obj({ Type: "Annot", Subtype: "Link", Rect: [0, 0, 50, 50], A: { S: "URI", URI: PDFString.of("https://example.org/") } }));
    p.node.addAnnot(link);
    // Move MediaBox and Rotate up to the page tree, as some producers do.
    const pages = doc.catalog.Pages();
    pages.set(PDFName.of("MediaBox"), p.node.get(PDFName.of("MediaBox"))!);
    pages.set(PDFName.of("Rotate"), p.node.get(PDFName.of("Rotate"))!);
    p.node.delete(PDFName.of("MediaBox"));
    p.node.delete(PDFName.of("Rotate"));

    const r = await duplicatePages(await doc.save(), { pages: [0], copies: 1, placement: "at-end" });
    expect(r.skippedWidgets).toBe(1);
    const read = await readPdfWithPdfJs(r.bytes);
    expect(read.pageTexts).toEqual(["FORM", "FORM"]);
    expect(read.widths).toEqual([300, 300]);
    expect(read.rotations).toEqual([90, 90]);
    const out = await PDFDocument.load(r.bytes, { updateMetadata: false });
    expect(out.getForm().getFields()).toHaveLength(1);
    const copy = out.getPage(1).node;
    const annots = copy.Annots()!;
    expect(annots.size()).toBe(1);
    const a = annots.lookup(0) as import("pdf-lib").PDFDict;
    expect(a.get(PDFName.of("Subtype"))).toBe(PDFName.of("Link"));
    expect(a.get(PDFName.of("P"))).toBeInstanceOf(PDFRef);
    expect(a.get(PDFName.of("P"))).toBe(out.getPage(1).ref);
  });

  it("inserts blank pages matching their neighbours, or on paper sizes", async () => {
    const src = await makePdf([{ label: "A-1", width: 300, height: 200 }, { label: "A-2", width: 500, height: 700 }]);
    const r = await insertBlankPages(src, { pages: [0, 1], where: "after", count: 1, size: "match" });
    const read = await readPdfWithPdfJs(r.bytes);
    expect(read.pageTexts).toEqual(["A-1", "", "A-2", ""]);
    expect(read.widths).toEqual([300, 300, 500, 500]);

    const a4 = await insertBlankPages(src, { pages: [0], where: "before", count: 2, size: "a4" });
    const read4 = await readPdfWithPdfJs(a4.bytes);
    expect(read4.pageTexts).toEqual(["", "", "A-1", "A-2"]);
    expect(read4.widths.slice(0, 2)).toEqual([595, 595]);
  });

  it("keeps a blank next to a rotated page the same way round, and refuses bad input", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([300, 200]).setRotation(degrees(90));
    const r = await insertBlankPages(await doc.save(), { pages: [0], where: "after", count: 1, size: "match" });
    expect((await readPdfWithPdfJs(r.bytes)).rotations).toEqual([90, 90]);

    const src = await makePdf(labeledPages("A", 2, 300));
    await expect(duplicatePages(src, { pages: [5], copies: 1, placement: "at-end" })).rejects.toMatchObject({ code: "invalid_pages" });
    await expect(duplicatePages(src, { pages: [0], copies: 0, placement: "at-end" })).rejects.toMatchObject({ code: "invalid_pages" });
    await expect(insertBlankPages(src, { pages: [], where: "after", count: 1, size: "a4" })).rejects.toMatchObject({ code: "invalid_pages" });
    const many = Array.from({ length: 2 }, (_, i) => i);
    expect(2 + 2 * 20).toBeLessThan(MAX_RESULT_PAGES);
    await expect(duplicatePages(src, { pages: many, copies: 20, placement: "after-each" })).resolves.toMatchObject({ pageCount: 42 });
  });
});
