import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

const PNG_HEX = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4zwAE/wEHAAH/4iOeWQAAAABJRU5ErkJggg==", "base64").toString("hex");
const RTF = String.raw`{\rtf1\ansi\ansicpg1254\deff0{\fonttbl{\f0\fswiss\fcharset162 Arial;}}
{\stylesheet{\s0 Normal;}{\s1\outlinelevel0 heading 1;}}{\info{\title Toplant\'fd}}
\pard\s1 Toplant\'fd notlar\'fd\par
\pard\s0 B\'fct\'e7e {\b onayland\'fd}. {\field{\*\fldinst HYPERLINK "https://example.com/"}{\fldrslt Ayr\'fdnt\'fdlar}}\par
\trowd\cellx3000\cellx6000\pard\intbl Kalem\cell Tutar\cell\row
\pard {\pict\pngblip ${PNG_HEX}}\par
}`;

test.describe("RTF to DOCX", () => {
  test("keeps headings, formatting, links, tables and pictures", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/rtf-to-docx/");
    await page.getByTestId("file-input").setInputFiles({ name: "notlar.rtf", mimeType: "application/rtf", buffer: Buffer.from(RTF, "latin1") });
    await expect(page.getByTestId("od-title")).toHaveText("Title: Toplantı");
    await expect(page.getByTestId("od-stats")).toHaveText("4 paragraphs · 1 tables · 1 images · 7 words");
    const saved = await downloadResult(page, "notlar.docx");
    expect(saved.name).toBe("notlar.docx");
    const files = unzipSync(new Uint8Array(await readFile(saved.path)));
    const doc = strFromU8(files["word/document.xml"]!);
    expect(doc).toContain('<w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t xml:space="preserve">Toplantı notları</w:t></w:r>');
    expect(doc).toContain('<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">onaylandı</w:t></w:r>');
    expect(doc).toContain("<w:hyperlink");
    expect(doc).toContain("<w:tbl>");
    expect(files["word/media/image1.png"]).toHaveLength(70);
    expect(strFromU8(files["docProps/core.xml"]!)).toContain("<dc:title>Toplantı</dc:title>");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("explains files that aren't RTF", async ({ page }) => {
    await page.goto("/en/tools/rtf-to-docx/");
    await page.getByTestId("file-input").setInputFiles({ name: "notes.rtf", mimeType: "application/rtf", buffer: Buffer.from("just text") });
    await expect(page.getByTestId("od-error")).toHaveText("notes.rtf isn't an RTF file.");
  });
});
