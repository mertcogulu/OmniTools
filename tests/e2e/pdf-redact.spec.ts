import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { assertNoFileUpload, downloadResult, fixture, readPdf, recordRequests } from "./helpers";

const TOOL = "/en/tools/redact-pdf-securely/";

async function sample(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const lines = [["Patient: Jane", " Doe"], ["Nothing here"], ["Signed, JANE DOE"]];
  for (const parts of lines) {
    const page = doc.addPage([400, 300]);
    let x = 30;
    for (const part of parts) {
      page.drawText(part, { x, y: 200, size: 18, font });
      x += font.widthOfTextAtSize(part, 18);
    }
  }
  doc.setTitle("Jane Doe record");
  return Buffer.from(await doc.save());
}

test.describe("Redact PDF", () => {
  test("marks every match, takes drawn boxes and removes the text for good, uploading nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles({ name: "record.pdf", mimeType: "application/pdf", buffer: await sample() });
    await expect(page.getByTestId("redact-page")).toHaveText("Page 1 of 3");
    await page.getByTestId("redact-query").fill("jane doe");
    await page.getByTestId("redact-search").click();
    await expect(page.getByTestId("redact-search-note")).toContainText("Marked 2 matches on 2 pages");
    await expect(page.getByTestId("redact-pages-line")).toHaveText("Pages to redact: 1, 3");
    // "Jane" and " Doe" were drawn separately on page 1; the match spans both.
    expect(await page.getByTestId("redact-box").count()).toBeGreaterThan(0);

    // Draw a box on page 2, then remove it again.
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(page.getByTestId("redact-page")).toHaveText("Page 2 of 3");
    const surface = page.getByTestId("redact-surface");
    await surface.scrollIntoViewIfNeeded();
    const box = (await surface.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5, { steps: 5 });
    await page.mouse.up();
    await expect(page.getByTestId("redact-box")).toHaveCount(1);
    await expect(page.getByTestId("redact-pages-line")).toHaveText("Pages to redact: 1, 2, 3");
    await page.getByTestId("redact-remove").click();
    await expect(page.getByTestId("redact-box")).toHaveCount(0);
    await expect(page.getByTestId("redact-pages-line")).toHaveText("Pages to redact: 1, 3");

    await page.getByTestId("redact-run").click();
    await expect(page.getByRole("heading", { name: "Your PDF is redacted" })).toBeFocused();
    await expect(page.getByTestId("redact-summary")).toContainText("2 of 3 pages redacted");
    const { path, name } = await downloadResult(page, "redacted.pdf");
    expect(name).toBe("record-redacted.pdf");
    expect((await readPdf(path)).pageTexts).toEqual(["", "Nothing here", ""]);
    // Neither the redacted text nor the title survives anywhere in the file.
    const doc = await PDFDocument.load(readFileSync(path));
    expect(doc.getTitle()).toBeUndefined();
    expect(doc.getPage(0).getSize()).toEqual({ width: 400, height: 300 });
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("redacts a whole page, offers going back, and refuses locked files", async ({ page }) => {
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles(fixture("a-2-pages.pdf"));
    await page.getByTestId("redact-whole-page").click();
    await page.getByTestId("redact-quality-high").check();
    await page.getByTestId("redact-run").click();
    await expect(page.getByTestId("redact-summary")).toContainText("1 of 2 pages redacted");
    const { path } = await downloadResult(page, "r.pdf");
    expect((await readPdf(path)).pageTexts).toEqual(["", "A-2"]);
    await page.getByTestId("redact-back").click();
    await expect(page.getByTestId("redact-pages-line")).toHaveText("Pages to redact: 1");
    await page.getByTestId("file-input").setInputFiles(fixture("encrypted.pdf"));
    await expect(page.getByTestId("redact-error")).toBeVisible();
  });
});
