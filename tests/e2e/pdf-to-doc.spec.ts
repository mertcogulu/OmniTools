import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { readDocx } from "../../tools/office/docx";
import { epubToText, readEpub } from "../../tools/office/epub";
import { encodePng } from "../../scripts/lib/image-encoders.mjs";
import { assertNoFileUpload, downloadResult, fixture, recordRequests } from "./helpers";

/** Two pages: a title, a paragraph broken across lines, a list, a table, a picture and running footers. */
async function sample(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const png = await doc.embedPng(encodePng(40, 20, () => [30, 120, 200, 255]));
  for (const n of [1, 2]) {
    const page = doc.addPage([595, 842]);
    const text = (s: string, x: number, top: number, size = 11, font = regular) => page.drawText(s, { x, y: 842 - top, size, font });
    text(`Chapter ${n === 1 ? "One" : "Two"}`, 72, 90, 22, bold);
    text("The orchard report covers apples, pears and plums grown during the", 72, 140);
    text("long summer, with notes on weather and harvest.", 72, 154);
    text("\u2022 Apples were early", 72, 184);
    text("\u2022 Pears were late", 72, 198);
    if (n === 1) {
      [["Fruit", "Kg"], ["Apples", "120"], ["Pears", "80"]].forEach((row, i) => row.forEach((cell, j) => text(cell, 72 + j * 160, 240 + i * 16, 11, i ? regular : bold)));
      page.drawImage(png, { x: 72, y: 842 - 420, width: 160, height: 80 });
    }
    text(`Orchard report \u2014 page ${n}`, 240, 810, 8);
  }
  doc.setTitle("Orchard Report");
  doc.setAuthor("Ada Gardener");
  return Buffer.from(await doc.save());
}

test.describe("PDF to Word, HTML and EPUB", () => {
  test("PDF to Word rebuilds headings, lists, a table and a picture, uploading nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/pdf-to-word/");
    await page.getByTestId("file-input").setInputFiles({ name: "orchard.pdf", mimeType: "application/pdf", buffer: await sample() });
    await page.getByTestId("pdfdoc-run").click();
    await expect(page.getByRole("heading", { name: "Your Word document is ready" })).toBeFocused();
    await expect(page.getByTestId("pdfdoc-stats")).toHaveText("Pages: 2 \u00b7 headings: 2 \u00b7 paragraphs: 2 \u00b7 list items: 4 \u00b7 tables: 1 \u00b7 pictures: 1");
    await expect(page.getByTestId("pdfdoc-notes")).toContainText("Repeated header, footer and page-number lines left out: 2.");
    const { path, name } = await downloadResult(page, "orchard.docx");
    expect(name).toBe("orchard.docx");
    const doc = readDocx(new Uint8Array(readFileSync(path)));
    const text = (b: (typeof doc.blocks)[number]) => (b.type === "p" ? b.runs.map((r) => r.text).join("") : "");
    expect(doc.blocks.filter((b) => b.type === "p" && b.heading).map(text)).toEqual(["Chapter One", "Chapter Two"]);
    expect(doc.blocks.map(text)).toContain("The orchard report covers apples, pears and plums grown during the long summer, with notes on weather and harvest.");
    expect(doc.blocks.filter((b) => b.type === "p" && b.list).map(text)).toEqual(["Apples were early", "Pears were late", "Apples were early", "Pears were late"]);
    expect(doc.blocks.filter((b) => b.type === "table")).toHaveLength(1);
    expect(doc.media).toHaveLength(1);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("PDF to HTML writes one file with the picture embedded; options keep footers and drop pictures", async ({ page }) => {
    await page.goto("/en/tools/pdf-to-html/");
    await page.getByTestId("file-input").setInputFiles({ name: "orchard.pdf", mimeType: "application/pdf", buffer: await sample() });
    await page.getByTestId("pdfdoc-run").click();
    const first = await downloadResult(page, "a.html");
    const html = readFileSync(first.path, "utf8");
    expect(first.name).toBe("orchard.html");
    expect(html).toContain("<h1>Chapter One</h1>");
    expect(html).toContain("<ul><li>Apples were early</li><li>Pears were late</li></ul>");
    expect(html).toMatch(/<img src="data:image\/png;base64,/);
    expect(html).not.toContain("Orchard report \u2014 page");
    await page.getByRole("button", { name: "Start over" }).click();
    await page.getByTestId("file-input").setInputFiles({ name: "orchard.pdf", mimeType: "application/pdf", buffer: await sample() });
    await page.getByTestId("pdfdoc-images").uncheck();
    await page.getByTestId("pdfdoc-repeated").uncheck();
    await page.getByTestId("pdfdoc-run").click();
    const second = readFileSync((await downloadResult(page, "b.html")).path, "utf8");
    expect(second).not.toContain("<img");
    expect(second).toContain("Orchard report \u2014 page 1");
  });

  test("PDF to EPUB makes a chapter per heading with the PDF's title and author; scans and locked files are explained", async ({ page }) => {
    await page.goto("/en/tools/pdf-to-epub/");
    await page.getByTestId("file-input").setInputFiles({ name: "orchard.pdf", mimeType: "application/pdf", buffer: await sample() });
    await page.getByTestId("pdfdoc-run").click();
    const { path, name } = await downloadResult(page, "o.epub");
    expect(name).toBe("orchard.epub");
    const book = readEpub(new Uint8Array(readFileSync(path)));
    expect(book.title).toBe("Orchard Report");
    expect(book.authors).toEqual(["Ada Gardener"]);
    expect(book.chapters).toHaveLength(2);
    expect(epubToText(book)).toContain("Pears were late");
    // A scan: one page holding only a picture.
    const scan = await PDFDocument.create();
    const photo = await scan.embedPng(encodePng(60, 80, (x, y) => [(x * 4) % 256, (y * 3) % 256, 90, 255]));
    scan.addPage([300, 400]).drawImage(photo, { x: 0, y: 0, width: 300, height: 400 });
    await page.getByRole("button", { name: "Start over" }).click();
    await page.getByTestId("file-input").setInputFiles({ name: "scan.pdf", mimeType: "application/pdf", buffer: Buffer.from(await scan.save()) });
    await page.getByTestId("pdfdoc-run").click();
    await expect(page.getByTestId("pdfdoc-stats")).toHaveText("Pages: 1 \u00b7 headings: 0 \u00b7 paragraphs: 0 \u00b7 list items: 0 \u00b7 tables: 0 \u00b7 pictures: 1");
    await expect(page.getByTestId("pdfdoc-notes")).toContainText("Pages without text (blank, or scans and photos of text): 1.");
    await page.getByRole("button", { name: "Start over" }).click();
    await page.getByTestId("file-input").setInputFiles({ name: "scan.pdf", mimeType: "application/pdf", buffer: Buffer.from(await scan.save()) });
    await page.getByTestId("pdfdoc-images").uncheck();
    await page.getByTestId("pdfdoc-run").click();
    await expect(page.getByTestId("pdfdoc-error")).toContainText("No text was found.");
    await page.getByTestId("file-input").setInputFiles(fixture("encrypted.pdf"));
    await expect(page.getByTestId("pdfdoc-error")).toHaveCount(0);
    await page.getByTestId("pdfdoc-run").click();
    await expect(page.getByTestId("pdfdoc-error")).toContainText("This PDF is password-protected.");
  });
});
