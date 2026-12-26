import { PDFDocument, StandardFonts, degrees, type PDFFont, type PDFPage } from "pdf-lib";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import type { Block, Paragraph } from "@/tools/office/docx";
import { readDocx } from "@/tools/office/docx";
import { epubToText, readEpub } from "@/tools/office/epub";
import { analyzeLayout, type LayoutOptions } from "@/tools/pdf/convert/layout";
import { layoutToDocx, layoutToEpub, layoutToHtml } from "@/tools/pdf/convert/pdf-to-doc";
import { extractLayoutPage } from "@/tools/pdf/convert/layout-extract";
import { encodePng } from "../../scripts/lib/image-encoders.mjs";

async function layout(bytes: Uint8Array, o: Partial<LayoutOptions> = {}) {
  const doc = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const pages = [];
  let rotated = 0;
  for (let i = 1; i <= doc.numPages; i++) {
    const r = await extractLayoutPage(await doc.getPage(i), OPS);
    pages.push(r.layout);
    rotated += r.rotatedRuns;
  }
  return { ...analyzeLayout(pages, { images: true, dropRepeated: true, ...o }), rotated };
}

const text = (b: Block): string => (b.type === "p" ? b.runs.map((r) => r.text).join("") : b.rows.map((r) => r.cells.map((c) => c.blocks.map(text).join("")).join(" | ")).join(" / "));
const summary = (blocks: Block[]) => blocks.map((b) => (b.type === "table" ? `table:${text(b)}` : b.list ? `${b.list.ordered ? "ol" : "ul"}${b.list.level}:${text(b)}` : b.heading ? `h${b.heading}:${text(b)}` : b.runs.some((r) => r.image) ? "img" : `p:${text(b)}`));

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  mono: PDFFont;
}
async function fonts(doc: PDFDocument): Promise<Fonts> {
  return { regular: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold), italic: await doc.embedFont(StandardFonts.HelveticaOblique), mono: await doc.embedFont(StandardFonts.Courier) };
}
/** Writes lines top-down from `top` (points from the top) with the given leading. */
function lines(page: PDFPage, font: PDFFont, size: number, x: number, top: number, list: string[], leading = size * 1.25) {
  const h = page.getHeight();
  list.forEach((s, i) => page.drawText(s, { x, y: h - top - i * leading, size, font }));
  return top + list.length * leading;
}

describe("PDF layout reconstruction", () => {
  it("finds headings, paragraphs, joins hyphenated lines and reads lists", async () => {
    const doc = await PDFDocument.create();
    const f = await fonts(doc);
    const page = doc.addPage([595, 842]);
    let y = lines(page, f.bold, 24, 72, 80, ["Annual Report"]);
    y = lines(page, f.bold, 16, 72, y + 20, ["1. Introduction"]);
    y = lines(page, f.regular, 11, 72, y + 12, ["This report describes the results of the year. It covers sales, hir-", "ing and the outlook for the next quarter in some detail, with charts", "and tables."]);
    y = lines(page, f.regular, 11, 72, y + 8, ["A second paragraph starts after a gap and ends here."]);
    y = lines(page, f.regular, 11, 72, y + 8, ["\u2022 First point", "\u2022 Second point", "1. One", "2. Two"]);
    page.drawText("Bold lead", { x: 72, y: 842 - (y + 20), size: 11, font: f.bold });
    page.drawText("code()", { x: 72, y: 842 - (y + 40), size: 11, font: f.mono });
    page.drawText(" in italics", { x: 72 + f.mono.widthOfTextAtSize("code()", 11), y: 842 - (y + 40), size: 11, font: f.italic });
    const r = await layout(await doc.save());
    expect(summary(r.blocks)).toEqual([
      "h1:Annual Report",
      "h2:1. Introduction",
      "p:This report describes the results of the year. It covers sales, hiring and the outlook for the next quarter in some detail, with charts and tables.",
      "p:A second paragraph starts after a gap and ends here.",
      "ul0:First point",
      "ul0:Second point",
      "ol0:One",
      "ol0:Two",
      "h3:Bold lead",
      "p:code() in italics",
    ]);
    const last = r.blocks[9] as Paragraph;
    expect(last.runs.map((x) => [x.text.trim(), !!x.mono, !!x.italic])).toEqual([
      ["code()", true, false],
      ["in italics", false, true],
    ]);
    expect(r.stats).toMatchObject({ pages: 1, headings: 3, listItems: 4, paragraphs: 3 });
    // Bulleted and numbered lists are separate lists.
    const ids = r.blocks.filter((b): b is Paragraph => b.type === "p" && !!b.list).map((b) => b.list!.numId);
    expect(new Set(ids).size).toBe(2);
  });

  it("drops running headers, footers and page numbers and joins paragraphs across pages", async () => {
    const doc = await PDFDocument.create();
    const f = await fonts(doc);
    const body = [
      ["The first page talks about apples and pears and how they", "grow in the orchard during the long and sunny summer"],
      ["months, until autumn comes.", "", "Second page paragraph."],
      ["Third page."],
    ];
    body.forEach((ls, i) => {
      const page = doc.addPage([595, 842]);
      lines(page, f.italic, 9, 72, 40, ["Orchard Handbook \u2014 Draft"]);
      let y = 100;
      for (const l of ls) {
        if (l) lines(page, f.regular, 11, 72, y, [l]);
        y += l ? 14 : 14;
      }
      lines(page, f.regular, 9, 290, 810, [`Page ${i + 1} of 3`]);
    });
    const r = await layout(await doc.save());
    expect(summary(r.blocks)).toEqual(["p:The first page talks about apples and pears and how they grow in the orchard during the long and sunny summer months, until autumn comes.", "p:Second page paragraph.", "p:Third page."]);
    expect(r.stats.removedLines).toBe(6);
    const kept = await layout(await doc.save(), { dropRepeated: false });
    expect(summary(kept.blocks)[0]).toContain("Orchard Handbook");
  });

  it("reads two columns one after the other, below a full-width title", async () => {
    const doc = await PDFDocument.create();
    const f = await fonts(doc);
    const page = doc.addPage([595, 842]);
    lines(page, f.bold, 20, 150, 60, ["Two Column Article"]);
    const left = Array.from({ length: 10 }, (_, i) => `Left column line ${i + 1} with words`);
    const right = Array.from({ length: 10 }, (_, i) => `Right column line ${i + 1} with text`);
    lines(page, f.regular, 10, 50, 120, left, 13);
    lines(page, f.regular, 10, 320, 120, right, 13);
    const r = await layout(await doc.save());
    const s = summary(r.blocks);
    expect(s[0]).toBe("h1:Two Column Article");
    expect(s[1]).toMatch(/^p:Left column line 1 .* Left column line 10 with words$/);
    expect(s[2]).toMatch(/^p:Right column line 1 .* Right column line 10 with text$/);
    expect(s).toHaveLength(3);
  });

  it("recognises a simple table by its aligned columns", async () => {
    const doc = await PDFDocument.create();
    const f = await fonts(doc);
    const page = doc.addPage([595, 842]);
    lines(page, f.regular, 11, 72, 80, ["Prices for this week:"]);
    const rows = [
      ["Item", "Qty", "Price"],
      ["Apples", "3", "4.50"],
      ["Pears", "12", "9.00"],
    ];
    rows.forEach((row, i) => row.forEach((cell, j) => page.drawText(cell, { x: 72 + j * 150, y: 842 - 120 - i * 16, size: 11, font: i ? f.regular : f.bold })));
    lines(page, f.regular, 11, 72, 200, ["Thank you."]);
    const r = await layout(await doc.save());
    expect(summary(r.blocks)).toEqual(["p:Prices for this week:", "table:Item | Qty | Price / Apples | 3 | 4.50 / Pears | 12 | 9.00", "p:Thank you."]);
    expect(r.stats.tables).toBe(1);
  });

  it("places pictures in reading order, skips tiny ones and can leave them out", async () => {
    const doc = await PDFDocument.create();
    const f = await fonts(doc);
    const page = doc.addPage([595, 842]);
    lines(page, f.regular, 11, 72, 80, ["Before the picture."]);
    const png = await doc.embedPng(encodePng(40, 20, () => [200, 0, 0, 255]));
    page.drawImage(png, { x: 72, y: 842 - 300, width: 200, height: 100 });
    page.drawImage(png, { x: 400, y: 842 - 300, width: 8, height: 4 });
    lines(page, f.regular, 11, 72, 340, ["After the picture."]);
    const r = await layout(await doc.save());
    expect(summary(r.blocks)).toEqual(["p:Before the picture.", "img", "p:After the picture."]);
    expect(r.pictures).toHaveLength(1);
    expect(r.pictures[0]).toMatchObject({ page: 0, path: "media/p1-1.png" });
    expect(Math.round(r.pictures[0]!.widthPt)).toBe(200);
    const none = await layout(await doc.save(), { images: false });
    expect(summary(none.blocks)).toEqual(["p:Before the picture.", "p:After the picture."]);
  });

  it("follows /Rotate and counts text it can't lay out", async () => {
    const doc = await PDFDocument.create();
    const f = await fonts(doc);
    // Turned 90° clockwise: text drawn at 90° reads left to right on screen.
    const page = doc.addPage([595, 842]);
    page.setRotation(degrees(90));
    page.drawText("Landscape heading", { x: 100, y: 100, size: 20, font: f.bold, rotate: degrees(90) });
    page.drawText("Body text on a turned page.", { x: 130, y: 100, size: 11, font: f.regular, rotate: degrees(90) });
    page.drawText("Upright text that now runs down the page", { x: 300, y: 400, size: 11, font: f.regular });
    const r = await layout(await doc.save());
    expect(summary(r.blocks)).toEqual(["h1:Landscape heading", "p:Body text on a turned page."]);
    expect(r.rotated).toBe(1);
  });

  it("reports empty pages and keeps a scanned page's picture", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([300, 300]);
    const page = doc.addPage([300, 300]);
    const png = await doc.embedPng(encodePng(30, 30, () => [10, 10, 10, 255]));
    page.drawImage(png, { x: 0, y: 0, width: 300, height: 300 });
    const r = await layout(await doc.save());
    expect(r.stats.textlessPages).toBe(2);
    expect(summary(r.blocks)).toEqual(["img"]);
  });
});

describe("PDF to Word, HTML and EPUB writers", () => {
  async function sample() {
    const doc = await PDFDocument.create();
    const f = await fonts(doc);
    for (const [i, title] of ["Chapter One", "Chapter Two"].entries()) {
      const page = doc.addPage([595, 842]);
      lines(page, f.bold, 22, 72, 80, [title]);
      lines(page, f.regular, 11, 72, 130, [`Text of chapter ${i + 1} with \u00e9\u00fc\u00df and <tags> & ampersands.`]);
      lines(page, f.regular, 11, 72, 160, ["\u2022 Point A", "\u2022 Point B"]);
      if (i === 0) {
        const png = await doc.embedPng(encodePng(40, 20, () => [0, 120, 200, 255]));
        page.drawImage(png, { x: 72, y: 842 - 320, width: 120, height: 60 });
      }
    }
    const r = await layout(await doc.save());
    const media = new Map([[r.pictures[0]!.path, encodePng(40, 20, () => [0, 120, 200, 255])]]);
    return { r, media };
  }

  it("writes a DOCX that reads back with the same structure", async () => {
    const { r, media } = await sample();
    const docx = readDocx(layoutToDocx(r, media, { title: "Book" }));
    expect(docx.blocks.filter((b) => b.type === "p" && b.heading).map(text)).toEqual(["Chapter One", "Chapter Two"]);
    expect(docx.blocks.filter((b) => b.type === "p" && b.list).map(text)).toEqual(["Point A", "Point B", "Point A", "Point B"]);
    expect(docx.blocks.map(text)).toContain("Text of chapter 1 with \u00e9\u00fc\u00df and <tags> & ampersands.");
    expect(docx.media).toHaveLength(1);
  });

  it("writes one HTML file with the picture embedded", async () => {
    const { r, media } = await sample();
    const html = layoutToHtml(r, media, { title: "Book" });
    expect(html).toContain("<h1>Chapter One</h1>");
    expect(html).toContain("&lt;tags&gt; &amp; ampersands");
    expect(html).toContain("<ul><li>Point A</li><li>Point B</li></ul>");
    expect(html).toMatch(/<img src="data:image\/png;base64,/);
  });

  it("writes an EPUB with a chapter per top heading and a table of contents", async () => {
    const { r, media } = await sample();
    const book = readEpub(layoutToEpub(r, media, { title: "Book", author: "Ada", labels: { contents: "Contents", cover: "Cover" }, modified: new Date("2026-12-26T00:00:00Z") }));
    expect(book.title).toBe("Book");
    expect(book.authors).toEqual(["Ada"]);
    expect(book.chapters.map((c) => c.path)).toEqual(["OEBPS/text/ch001.xhtml", "OEBPS/text/ch002.xhtml"]);
    const nav = new TextDecoder().decode(book.read("OEBPS/nav.xhtml")!);
    expect(nav).toContain('href="text/ch001.xhtml#h1">Chapter One</a>');
    expect(nav).toContain('href="text/ch002.xhtml#h2">Chapter Two</a>');
    const ch1 = new TextDecoder().decode(book.read("OEBPS/text/ch001.xhtml")!);
    expect(ch1).toContain("&lt;tags&gt; &amp; ampersands");
    expect(ch1).toContain('<img src="../images/p1-1.png" alt=""/>');
    expect(book.read("OEBPS/images/p1-1.png")).not.toBeNull();
    expect(epubToText(book)).toContain("Point B");
  });
});
