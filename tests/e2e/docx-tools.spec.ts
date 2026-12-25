import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { strToU8, unzipSync, zipSync } from "fflate";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"';
// A 2×1 PNG (red, blue).
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4zwAE/wEHAAH/4iOeWQAAAABJRU5ErkJggg==", "base64");
const p = (inner: string, style = "") => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}${inner}</w:p>`;
const r = (t: string, b = false) => `<w:r>${b ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t xml:space="preserve">${t}</w:t></w:r>`;
const li = (t: string) => `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>${r(t)}</w:p>`;

function docx(withImage = true) {
  const body = [
    p(r("Quarterly report"), "Heading1"),
    p(r("Sales grew ") + r("twelve percent", true) + r(" in Q3.")),
    li("North"),
    li("South"),
    `<w:tbl><w:tr><w:tc>${p(r("Region"))}</w:tc><w:tc>${p(r("Total"))}</w:tc></w:tr><w:tr><w:tc>${p(r("North"))}</w:tc><w:tc>${p(r("120"))}</w:tc></w:tr></w:tbl>`,
    withImage ? p(`<w:r><w:drawing><wp:inline><wp:docPr id="1" name="Chart" descr="Sales chart"/><a:graphic><a:graphicData><a:blip r:embed="rId9"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`) : "",
    p(r("Çok teşekkürler — Спасибо.")),
  ].join("");
  return Buffer.from(
    zipSync({
      "[Content_Types].xml": strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
      "_rels/.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
      "word/_rels/document.xml.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="x/image" Target="media/image1.png"/></Relationships>'),
      "word/styles.xml": strToU8(`<w:styles ${W}><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>`),
      "word/numbering.xml": strToU8(`<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`),
      "word/document.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>${body}</w:body></w:document>`),
      ...(withImage ? { "word/media/image1.png": PNG, "word/media/image2.emf": new Uint8Array([1, 0, 0, 0, 9, 9]) } : {}),
    }),
  );
}
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

test.describe("DOCX tools", () => {
  test("DOCX to TXT extracts the text with lists and tables", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/docx-to-txt/");
    await page.getByTestId("file-input").setInputFiles({ name: "Q3 report.docx", mimeType: DOCX_MIME, buffer: docx() });
    await expect(page.getByTestId("dx-stats")).toHaveText("9 paragraphs · 17 words · 1 tables · 1 images");
    await expect(page.getByTestId("dx-preview")).toContainText("• North\n• South\nRegion\tTotal");
    const { path, name } = await downloadResult(page, "Q3 report.txt");
    expect(name).toBe("Q3 report.txt");
    expect(await readFile(path, "utf8")).toBe("Quarterly report\nSales grew twelve percent in Q3.\n• North\n• South\nRegion\tTotal\nNorth\t120\n\n\nÇok teşekkürler — Спасибо.\n".replace("\n\n\n", "\n\n"));
    await page.getByTestId("dx-markers").uncheck();
    await expect(page.getByTestId("dx-preview")).toContainText("Q3.\nNorth\nSouth\n");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("DOCX to HTML gives semantic HTML with an embedded image", async ({ page }) => {
    await page.goto("/en/tools/docx-to-html/");
    await page.getByTestId("file-input").setInputFiles({ name: "report.docx", mimeType: DOCX_MIME, buffer: docx() });
    const preview = page.getByTestId("dx-preview");
    await expect(preview.locator("h1")).toHaveText("Quarterly report");
    await expect(preview.locator("strong")).toHaveText("twelve percent");
    await expect(preview.locator("ul li")).toHaveText(["North", "South"]);
    await expect(preview.locator("td")).toHaveCount(4);
    await expect(preview.locator('img[alt="Sales chart"]')).toBeVisible();
    const saved = await downloadResult(page, "report.html");
    expect(saved.name).toBe("report.html");
    const html = await readFile(saved.path, "utf8");
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain("<title>Quarterly report</title>");
    expect(html).toContain(`<img src="data:image/png;base64,${PNG.toString("base64")}" alt="Sales chart">`);
    await page.getByTestId("dx-images").uncheck();
    const textOnly = await readFile((await downloadResult(page, "report.html")).path, "utf8");
    expect(textOnly).not.toContain("<img");
  });

  test("extract DOCX images saves them unchanged", async ({ page }) => {
    await page.goto("/en/tools/extract-docx-images/");
    await page.getByTestId("file-input").setInputFiles({ name: "report.docx", mimeType: DOCX_MIME, buffer: docx() });
    await expect(page.getByTestId("dx-found")).toHaveText("2 images (76 B)");
    await expect(page.getByTestId("dx-list").locator("img")).toHaveCount(1);
    await expect(page.getByTestId("dx-list")).toContainText("No preview for this format");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("dx-one").first().click()]);
    expect(download.suggestedFilename()).toBe("report-image1.png");
    const one = await readFile((await download.path())!);
    expect(one.equals(PNG)).toBe(true);
    const zip = unzipSync(await readFile((await downloadResult(page, "report-images.zip")).path));
    expect(Object.keys(zip).sort()).toEqual(["image1.png", "image2.emf"]);
    expect(Buffer.from(zip["image1.png"]!).equals(PNG)).toBe(true);
  });

  test("a document without images says so; old .doc and other files are refused", async ({ page }) => {
    await page.goto("/en/tools/extract-docx-images/");
    await page.getByTestId("file-input").setInputFiles({ name: "plain.docx", mimeType: DOCX_MIME, buffer: docx(false) });
    await expect(page.getByTestId("dx-found")).toHaveText("This document has no embedded images.");
    await page.getByTestId("file-input").setInputFiles({ name: "old.doc", mimeType: "application/msword", buffer: Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(504)]) });
    await expect(page.getByTestId("dx-error")).toContainText("Word 97–2003");
    await page.getByTestId("file-input").setInputFiles({ name: "x.docx", mimeType: DOCX_MIME, buffer: Buffer.from(zipSync({ "a.txt": strToU8("hi") })) });
    await expect(page.getByTestId("dx-error")).toHaveText("This isn't a Word document (DOCX).");
  });

  test("TXT to DOCX writes a Word file that reads back", async ({ page }) => {
    await page.goto("/en/tools/txt-to-docx/");
    await expect(page.getByTestId("download-link")).toBeDisabled();
    await page.getByTestId("text-input").fill("Dear team,\n\n\tThanks — merci.\nSecond line\n\nBye");
    await expect(page.getByTestId("dx-count")).toHaveText("3 paragraphs");
    await page.getByTestId("dx-font").selectOption("Georgia");
    await page.getByTestId("dx-size").selectOption("12");
    await page.getByTestId("dx-title").fill("Letter");
    await page.getByTestId("dx-name").fill("letter");
    const files = unzipSync(await readFile((await downloadResult(page, "letter.docx")).path));
    const doc = new TextDecoder().decode(files["word/document.xml"]);
    expect(doc.match(/<w:p>/g)).toHaveLength(3);
    expect(doc).toContain('<w:tab/><w:t xml:space="preserve">Thanks — merci.</w:t><w:br/>');
    const styles = new TextDecoder().decode(files["word/styles.xml"]);
    expect(styles).toContain('w:ascii="Georgia"');
    expect(styles).toContain('<w:sz w:val="24"/>');
    expect(new TextDecoder().decode(files["docProps/core.xml"])).toContain("<dc:title>Letter</dc:title>");
    await page.getByTestId("dx-paragraphs").selectOption("lines");
    await expect(page.getByTestId("dx-count")).toHaveText("6 paragraphs");
  });
});
