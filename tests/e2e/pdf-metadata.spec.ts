import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { PDFDict, PDFDocument, PDFName, PDFString, StandardFonts } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { assertNoFileUpload, downloadResult, readPdf, recordRequests } from "./helpers";

/** A PDF with info fields, a custom entry and an XMP packet, built fresh for each test. */
async function samplePdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([300, 200]).drawText("Contract page", { x: 20, y: 100, size: 14, font });
  doc.setTitle("Draft contract");
  doc.setAuthor("Jane Secret");
  doc.setSubject("Lease");
  doc.setKeywords(["lease", "2026"]);
  doc.setCreator("Word Processor 9");
  doc.setProducer("PDF Exporter 3");
  doc.setCreationDate(new Date("2026-01-15T09:30:00Z"));
  (doc.context.lookup(doc.context.trailerInfo.Info) as PDFDict).set(PDFName.of("Company"), PDFString.of("Secret Ltd"));
  const xmp = '<?xpacket begin=""?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator><rdf:Seq><rdf:li>Jane Secret</rdf:li></rdf:Seq></dc:creator></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>';
  doc.catalog.set(PDFName.of("Metadata"), doc.context.register(doc.context.stream(xmp, { Type: "Metadata", Subtype: "XML" })));
  return Buffer.from(await doc.save());
}

/** Metadata as PDF.js, an independent reader, sees it. */
async function pdfjsMetadata(path: string) {
  const doc = await getDocument({ data: new Uint8Array(await readFile(path)), verbosity: 0 }).promise;
  const { info, metadata } = await doc.getMetadata();
  return { info: info as Record<string, unknown>, xmp: metadata ? String(metadata.getRaw()) : null };
}

async function load(page: Page, url: string) {
  await page.goto(url);
  await page.getByTestId("file-input").setInputFiles({ name: "contract.pdf", mimeType: "application/pdf", buffer: await samplePdf() });
}

test.describe("PDF metadata", () => {
  test("Remove: shows what is there, removes it all and keeps the page", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await load(page, "/en/tools/remove-pdf-metadata/");
    const before = page.getByTestId("meta-before");
    await expect(before).toContainText("Jane Secret");
    await expect(before).toContainText("Company");
    await page.getByTestId("meta-run").click();
    await expect(page.getByRole("heading", { name: "Metadata removed" })).toBeFocused();
    await expect(page.getByTestId("meta-removed")).toHaveText("Removed — information entries: 9, XMP packets: 1, application data blocks: 0.");
    await expect(page.getByTestId("meta-after")).not.toContainText("Jane Secret");

    const { path, name } = await downloadResult(page, "clean.pdf");
    expect(name).toBe("contract-clean.pdf");
    const meta = await pdfjsMetadata(path);
    for (const k of ["Title", "Author", "Subject", "Keywords", "Creator", "Producer", "CreationDate", "Custom"]) expect(meta.info[k]).toBeUndefined();
    expect(meta.xmp).toBeNull();
    expect((await readFile(path)).includes("Jane Secret")).toBe(false);
    expect((await readPdf(path)).pageTexts).toEqual(["Contract page"]);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("Edit: prefilled fields, changes and cleared fields reach the file", async ({ page }) => {
    await load(page, "/en/tools/edit-pdf-metadata/");
    await expect(page.getByTestId("meta-title")).toHaveValue("Draft contract");
    await expect(page.getByTestId("meta-created")).not.toHaveValue("");
    await page.getByTestId("meta-title").fill("Signed lease");
    await page.getByTestId("meta-author").fill("");
    await page.getByTestId("meta-keywords").fill("lease, signed");
    await page.getByTestId("meta-run").click();
    await expect(page.getByRole("heading", { name: "Metadata updated" })).toBeFocused();

    const { path, name } = await downloadResult(page, "edited.pdf");
    expect(name).toBe("contract-edited.pdf");
    const meta = await pdfjsMetadata(path);
    expect(meta.info.Title).toBe("Signed lease");
    expect(meta.info.Author).toBeUndefined();
    expect(meta.info.Keywords).toBe("lease, signed");
    expect(meta.info.Subject).toBe("Lease");
    expect(Object.fromEntries(meta.info.Custom as Map<string, unknown>)).toEqual({ Company: "Secret Ltd" });
    expect(String(meta.info.CreationDate)).toMatch(/^D:20260115093000/);
    expect(meta.xmp).toBeNull();
    expect((await readPdf(path)).pageTexts).toEqual(["Contract page"]);
  });

  test("refuses a file that isn't a PDF, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/remove-pdf-metadata/");
    await page.getByTestId("file-input").setInputFiles({ name: "not.pdf", mimeType: "application/pdf", buffer: Buffer.from("hello world") });
    await expect(page.getByTestId("meta-error")).toBeVisible();
    await expect(page.getByTestId("meta-run")).toHaveCount(0);
  });
});
