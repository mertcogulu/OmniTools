import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

// 2×1 PNG.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4zwAE/wEHAAH/4iOeWQAAAABJRU5ErkJggg==", "base64");
const ODF =
  'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/"';
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

function odt() {
  const content = `<office:document-content ${ODF}><office:automatic-styles><style:style style:name="T1" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style><text:list-style style:name="L1"><text:list-level-style-number text:level="1"/></text:list-style></office:automatic-styles><office:body><office:text>
<text:h text:outline-level="1">Meeting notes</text:h><text:p>Budget is <text:span text:style-name="T1">approved</text:span>.</text:p>
<text:list text:style-name="L1"><text:list-item><text:p>Hire</text:p></text:list-item><text:list-item><text:p>Launch</text:p></text:list-item></text:list>
<table:table><table:table-row><table:table-cell><text:p>Q1</text:p></table:table-cell><table:table-cell><text:p>10</text:p></table:table-cell></table:table-row></table:table>
<text:p><draw:frame><draw:image xlink:href="Pictures/a.png"/></draw:frame></text:p></office:text></office:body></office:document-content>`;
  return Buffer.from(
    zipSync({
      mimetype: [strToU8("application/vnd.oasis.opendocument.text"), { level: 0 }],
      "content.xml": strToU8(content),
      "meta.xml": strToU8(`<office:document-meta ${ODF}><office:meta><dc:title>Notes</dc:title></office:meta></office:document-meta>`),
      "Pictures/a.png": PNG,
    }),
  );
}

function docx() {
  return Buffer.from(
    zipSync({
      "_rels/.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
      "word/document.xml": strToU8(`<w:document ${W}><w:body><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:i/></w:rPr><w:t>Centered italic</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Two  spaces</w:t></w:r></w:p></w:body></w:document>`),
    }),
  );
}

test.describe("ODT and DOCX conversion", () => {
  test("ODT to DOCX keeps headings, formatting, lists, tables and images", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/odt-to-docx/");
    await page.getByTestId("file-input").setInputFiles({ name: "notes.odt", mimeType: "application/vnd.oasis.opendocument.text", buffer: odt() });
    await expect(page.getByTestId("od-title")).toHaveText("Title: Notes");
    await expect(page.getByTestId("od-stats")).toHaveText("6 paragraphs · 1 tables · 1 images · 9 words");
    const saved = await downloadResult(page, "notes.docx");
    expect(saved.name).toBe("notes.docx");
    const files = unzipSync(new Uint8Array(await readFile(saved.path)));
    const doc = strFromU8(files["word/document.xml"]!);
    expect(doc).toContain('<w:pStyle w:val="Heading1"/>');
    expect(doc).toContain('<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">approved</w:t></w:r>');
    expect(doc).toContain('<w:numPr><w:ilvl w:val="0"/>');
    expect(doc).toContain("<w:tbl>");
    expect(files["word/media/image1.png"]).toHaveLength(70);
    expect(strFromU8(files["word/numbering.xml"]!)).toContain('<w:numFmt w:val="decimal"/>');
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("DOCX to ODT writes an OpenDocument package", async ({ page }) => {
    await page.goto("/en/tools/docx-to-odt/");
    await page.getByTestId("file-input").setInputFiles({ name: "letter.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: docx() });
    await expect(page.getByTestId("od-stats")).toHaveText("2 paragraphs · 0 tables · 0 images · 4 words");
    await page.getByTestId("od-font").selectOption("Georgia");
    const saved = await downloadResult(page, "letter.odt");
    expect(saved.name).toBe("letter.odt");
    const bytes = new Uint8Array(await readFile(saved.path));
    const files = unzipSync(bytes);
    expect(Object.keys(files)[0]).toBe("mimetype");
    expect(strFromU8(files.mimetype!)).toBe("application/vnd.oasis.opendocument.text");
    const content = strFromU8(files["content.xml"]!);
    expect(content).toMatch(/<text:p text:style-name="P1"><text:span text:style-name="T1">Centered italic<\/text:span><\/text:p>/);
    expect(content).toContain('Two<text:s text:c="2"/>spaces');
    expect(strFromU8(files["styles.xml"]!)).toContain('style:font-name="Georgia"');
  });

  test("explains files it can't read", async ({ page }) => {
    await page.goto("/en/tools/odt-to-docx/");
    await page.getByTestId("file-input").setInputFiles({ name: "report.docx", mimeType: "application/zip", buffer: docx() });
    await expect(page.getByTestId("od-error")).toHaveText("report.docx isn't an OpenDocument text (ODT) file.");
    await page.goto("/en/tools/docx-to-odt/");
    await page.getByTestId("file-input").setInputFiles({ name: "old.doc", mimeType: "application/msword", buffer: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]) });
    await expect(page.getByTestId("od-error")).toHaveText("old.doc is an older binary Word 97–2003 (.doc) file. Convert it with DOC to DOCX first.");
  });
});
