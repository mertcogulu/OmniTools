import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4zwAE/wEHAAH/4iOeWQAAAABJRU5ErkJggg==";
const FB2 = `<?xml version="1.0" encoding="UTF-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info><author><first-name>Ayşe</first-name><last-name>Yılmaz</last-name></author><book-title>Deniz Feneri</book-title><coverpage><image l:href="#c.png"/></coverpage><lang>tr</lang></title-info></description>
<body><section><title><p>Birinci Bölüm</p></title><p>Sabah erken kalktı<a l:href="#n1" type="note">1</a>.</p></section>
<section><title><p>İkinci Bölüm</p></title><p>Akşam oldu.</p></section></body>
<body name="notes"><section id="n1"><title><p>1</p></title><p>Bir dipnot.</p></section></body>
<binary id="c.png" content-type="image/png">${PNG}</binary>
</FictionBook>`;

test.describe("FB2 to EPUB", () => {
  test("converts an FB2 book with cover, chapters and notes", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/fb2-to-epub/");
    await page.getByTestId("file-input").setInputFiles({ name: "deniz.fb2", mimeType: "application/x-fictionbook+xml", buffer: Buffer.from(FB2) });
    await expect(page.getByTestId("fb-title")).toHaveText("Deniz Feneri");
    await expect(page.getByTestId("fb-authors")).toHaveText("Ayşe Yılmaz");
    await expect(page.getByTestId("fb-stats")).toHaveText("2 chapters · 1 images · 9 words · footnotes included");
    await expect(page.getByTestId("fb-contents").getByRole("listitem")).toHaveText(["Birinci Bölüm", "İkinci Bölüm"]);
    const saved = await downloadResult(page, "deniz.epub");
    expect(saved.name).toBe("deniz.epub");
    const files = unzipSync(new Uint8Array(await readFile(saved.path)));
    expect(Object.keys(files)[0]).toBe("mimetype");
    expect(strFromU8(files["mimetype"]!)).toBe("application/epub+zip");
    const opf = strFromU8(files["OEBPS/content.opf"]!);
    expect(opf).toContain("<dc:title>Deniz Feneri</dc:title><dc:creator>Ayşe Yılmaz</dc:creator><dc:language>tr</dc:language>");
    expect(opf).toContain('properties="cover-image"');
    expect(strFromU8(files["OEBPS/nav.xhtml"]!)).toContain("<h1>Contents</h1>");
    expect(strFromU8(files["OEBPS/text/ch1.xhtml"]!)).toContain('epub:type="noteref"');
    expect(strFromU8(files["OEBPS/text/ch3.xhtml"]!)).toContain("<title>Notes</title>");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("reads .fb2.zip and uses the page language for generated pages", async ({ page }) => {
    await page.goto("/tr/tools/fb2-to-epub/");
    await page.getByTestId("file-input").setInputFiles({ name: "deniz.fb2.zip", mimeType: "application/zip", buffer: Buffer.from(zipSync({ "deniz.fb2": strToU8(FB2) })) });
    await expect(page.getByTestId("fb-title")).toHaveText("Deniz Feneri");
    const saved = await downloadResult(page, "deniz.epub");
    expect(saved.name).toBe("deniz.epub");
    const files = unzipSync(new Uint8Array(await readFile(saved.path)));
    expect(strFromU8(files["OEBPS/nav.xhtml"]!)).toContain("<h1>İçindekiler</h1>");
  });

  test("explains files that are not FB2", async ({ page }) => {
    await page.goto("/en/tools/fb2-to-epub/");
    await page.getByTestId("file-input").setInputFiles({ name: "page.fb2", mimeType: "application/x-fictionbook+xml", buffer: Buffer.from("<html><body>hi</body></html>") });
    await expect(page.getByTestId("fb-error")).toHaveText("page.fb2 isn't an FB2 e-book.");
  });
});
