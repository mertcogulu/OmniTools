/**
 * PDF to text on the synthetic fixtures: PDF.js reads each page's text as in
 * the browser, and the tool's own assembly turns it into the .txt content.
 */
import { readFileSync } from "node:fs";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { hasNoText, joinPages, pageText, type PageTextEntry, type TextRun } from "@/tools/pdf/convert/text";

async function extract(name: string, cMaps = true): Promise<PageTextEntry[]> {
  const task = getDocument({
    data: new Uint8Array(readFileSync(`tests/fixtures/${name}`)),
    verbosity: 0,
    disableFontFace: true,
    // The same files the site serves from public/vendor/pdfjs/cmaps/.
    ...(cMaps ? { cMapUrl: "node_modules/pdfjs-dist/cmaps/", cMapPacked: true } : {}),
  });
  const doc = await task.promise;
  try {
    const pages: PageTextEntry[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const content = await (await doc.getPage(i)).getTextContent();
      pages.push({ page: i, text: pageText(content.items.filter((it): it is TextRun & typeof it => "str" in it)) });
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

describe("PDF to text on fixtures", () => {
  it("extracts lines in reading order, with page markers", async () => {
    const pages = await extract("text-3-pages.pdf");
    expect(pages.map((p) => p.text)).toEqual(["Hello from Tulyra\nSecond line of page one", "", "Last page"]);
    expect(joinPages(pages, (n) => `--- Page ${n} ---`)).toBe(
      "--- Page 1 ---\nHello from Tulyra\nSecond line of page one\n\n--- Page 2 ---\n\n--- Page 3 ---\nLast page\n",
    );
    expect(hasNoText(pages)).toBe(false);
  });

  it("extracts only the chosen pages", async () => {
    const pages = (await extract("d-10-pages.pdf")).filter((p) => [2, 9].includes(p.page));
    expect(joinPages(pages)).toBe("D-2\n\nD-9\n");
  });

  it("reads Chinese text that uses a predefined CMap, which needs the CMap files", async () => {
    expect((await extract("chinese-cmap.pdf")).map((p) => p.text)).toEqual(["你好世界"]);
    expect(hasNoText(await extract("chinese-cmap.pdf", false))).toBe(true);
  });

  it("recognises a PDF that only contains pictures", async () => {
    expect(hasNoText(await extract("image-only.pdf"))).toBe(true);
  });
});
