import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { linked, makeMobi, TINY_PNG } from "../helpers/mobi-fixtures";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

const HTML = linked(
  `<html><head><guide><reference type="toc" title="İçindekiler" filepos=[[L:toc]] /></guide></head><body>` +
    `[[T:toc]]<h2>İçindekiler</h2><p><a filepos=[[L:a]]>Birinci Bölüm</a></p><p><a filepos=[[L:b]]>İkinci Bölüm</a></p>` +
    `<mbp:pagebreak/>[[T:a]]<h1>Birinci Bölüm</h1><p>Sabah erken kalktı.</p><p align="center"><img recindex="00001"/></p>` +
    `<mbp:pagebreak/>[[T:b]]<h1>İkinci Bölüm</h1><p>Akşam oldu, <a filepos=[[L:a]]>başa dön</a>.</p></body></html>`,
);
const BOOK = () =>
  Buffer.from(
    makeMobi({
      html: HTML,
      exth: [
        [100, "Ayşe Yılmaz"],
        [503, "Deniz Feneri"],
        [524, "tr"],
        [201, 0],
      ],
      images: [TINY_PNG],
      extraFlags: 3,
    }),
  );

test.describe("MOBI to EPUB", () => {
  test("converts a MOBI book with its contents page, links, image and cover, uploading nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/mobi-to-epub/");
    await page.getByTestId("file-input").setInputFiles({ name: "deniz.mobi", mimeType: "application/x-mobipocket-ebook", buffer: BOOK() });
    await expect(page.getByTestId("mobi-title")).toHaveText("Deniz Feneri");
    await expect(page.getByTestId("mobi-authors")).toHaveText("Ayşe Yılmaz");
    await expect(page.getByTestId("mobi-stats")).toHaveText("3 chapters · 1 images · 16 words");
    await expect(page.getByTestId("mobi-contents").getByRole("listitem")).toHaveText(["Birinci Bölüm", "İkinci Bölüm"]);
    await expect(page.getByTestId("mobi-combined")).toHaveCount(0);
    const saved = await downloadResult(page, "deniz.epub");
    expect(saved.name).toBe("deniz.epub");
    const files = unzipSync(new Uint8Array(await readFile(saved.path)));
    expect(Object.keys(files)[0]).toBe("mimetype");
    expect(strFromU8(files["mimetype"]!)).toBe("application/epub+zip");
    const opf = strFromU8(files["OEBPS/content.opf"]!);
    expect(opf).toContain("<dc:title>Deniz Feneri</dc:title><dc:creator>Ayşe Yılmaz</dc:creator><dc:language>tr</dc:language>");
    expect(opf).toContain('href="images/img1.png" media-type="image/png" properties="cover-image"');
    expect(opf).toContain('<itemref idref="cover"/><itemref idref="ch1"/><itemref idref="ch2"/><itemref idref="ch3"/>');
    const nav = strFromU8(files["OEBPS/nav.xhtml"]!);
    expect(nav).toContain("<h1>Contents</h1>");
    expect(nav).toMatch(/<li><a href="text\/ch2\.xhtml#filepos\d+">Birinci Bölüm<\/a><\/li><li><a href="text\/ch3\.xhtml#filepos\d+">İkinci Bölüm<\/a><\/li>/);
    const two = strFromU8(files["OEBPS/text/ch2.xhtml"]!);
    expect(two).toContain('<h1>Birinci Bölüm</h1><p>Sabah erken kalktı.</p><p style="text-align:center"><img src="../images/img1.png" alt=""/></p>');
    expect(strFromU8(files["OEBPS/text/ch3.xhtml"]!)).toMatch(/<a href="ch2\.xhtml#filepos\d+">başa dön<\/a>/);
    expect(files["OEBPS/images/img1.png"]).toEqual(TINY_PNG);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("reads HUFF/CDIC books and combined MOBI/KF8 files, with the page's language for generated pages", async ({ page }) => {
    await page.goto("/tr/tools/mobi-to-epub/");
    const html = "<html><body>" + "<h1>Bir</h1><p>iki üç iki üç</p><mbp:pagebreak/>".repeat(3) + "</body></html>";
    const buffer = Buffer.from(makeMobi({ html, compression: "huffcdic", exth: [[121, 4], [201, 0]], images: [TINY_PNG] }));
    await page.getByTestId("file-input").setInputFiles({ name: "kitap.azw", mimeType: "application/octet-stream", buffer });
    await expect(page.getByTestId("mobi-stats")).toHaveText("3 bölüm · 1 görsel · 15 kelime");
    await expect(page.getByTestId("mobi-combined")).toBeVisible();
    const saved = await downloadResult(page, "kitap.epub");
    const files = unzipSync(new Uint8Array(await readFile(saved.path)));
    expect(strFromU8(files["OEBPS/nav.xhtml"]!)).toContain("<h1>İçindekiler</h1>");
    expect(strFromU8(files["OEBPS/text/cover.xhtml"]!)).toContain('alt="Kapak"');
    expect(strFromU8(files["OEBPS/text/ch3.xhtml"]!)).toContain("<h1>Bir</h1><p>iki üç iki üç</p>");
  });

  test("says when a book has DRM, is KF8 only, or isn't a MOBI", async ({ page }) => {
    await page.goto("/en/tools/mobi-to-epub/");
    const input = page.getByTestId("file-input");
    await input.setInputFiles({ name: "store.azw", mimeType: "application/octet-stream", buffer: Buffer.from(makeMobi({ html: "<p>x</p>", encryption: 2 })) });
    await expect(page.getByTestId("mobi-error")).toHaveText("store.azw is protected with DRM, so it can't be converted.");
    await input.setInputFiles({ name: "new.mobi", mimeType: "application/octet-stream", buffer: Buffer.from(makeMobi({ html: "<p>x</p>", version: 8 })) });
    await expect(page.getByTestId("mobi-error")).toContainText("is a KF8 (AZW3) book");
    await input.setInputFiles({ name: "notes.mobi", mimeType: "application/octet-stream", buffer: Buffer.from("not a book at all, just some text".repeat(4)) });
    await expect(page.getByTestId("mobi-error")).toHaveText("notes.mobi isn't a MOBI e-book.");
    await expect(page.getByTestId("mobi-title")).toHaveCount(0);
  });
});
