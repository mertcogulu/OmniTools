import { expect, test } from "@playwright/test";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { assertNoFileUpload, downloadResult, fixture, readPdf, recordRequests } from "./helpers";

const TOOL = "/en/tools/repair-pdf/";

/** Three labelled pages with a classic cross-reference table, as a latin1 string to damage. */
async function plainPdf(): Promise<string> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const n of [1, 2, 3]) doc.addPage([300, 200]).drawText(`Fix-${n}`, { x: 20, y: 100, size: 24, font });
  return Buffer.from(await doc.save({ useObjectStreams: false })).toString("latin1");
}

test.describe("Repair PDF", () => {
  test("recovers a cut-off download, says what was fixed and uploads nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    const pdf = await plainPdf();
    // Cut inside the last page's content stream (object 10), as an interrupted download would.
    const cut = pdf.indexOf("stream", pdf.indexOf("\n10 0 obj")) + 12;
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles({ name: "contract.pdf", mimeType: "application/pdf", buffer: Buffer.from(pdf.slice(0, cut), "latin1") });
    await expect(page.getByTestId("repair-file")).toContainText("contract.pdf");
    await page.getByTestId("repair-run").click();
    await expect(page.getByRole("heading", { name: "Your PDF was repaired" })).toBeFocused();
    const fixes = page.getByTestId("repair-fixes");
    await expect(fixes).toContainText("The file was cut off");
    await expect(fixes).toContainText("Rebuilt the cross-reference table");
    await expect(fixes).toContainText("Links to missing parts removed: 1");
    await expect(page.getByTestId("repair-loss")).toBeVisible();
    await expect(page.getByTestId("repair-summary")).toContainText("3 pages");
    const { path, name } = await downloadResult(page, "repaired.pdf");
    expect(name).toBe("contract-repaired.pdf");
    expect((await readPdf(path)).pageTexts).toEqual(["Fix-1", "Fix-2", ""]);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("reports a healthy PDF as undamaged and explains files it cannot repair", async ({ page }) => {
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles(fixture("a-2-pages.pdf"));
    await page.getByTestId("repair-run").click();
    await expect(page.getByRole("heading", { name: "No damage found" })).toBeFocused();
    await expect(page.getByTestId("repair-clean")).toBeVisible();
    await expect(page.getByTestId("repair-loss")).toHaveCount(0);
    await page.getByRole("button", { name: "Start over" }).click();
    await page.getByTestId("file-input").setInputFiles(fixture("truncated.pdf"));
    await page.getByTestId("repair-run").click();
    await expect(page.getByTestId("repair-error")).toContainText("too damaged to repair");
    await page.getByTestId("file-input").setInputFiles(fixture("encrypted.pdf"));
    await page.getByTestId("repair-run").click();
    await expect(page.getByTestId("repair-error")).toContainText("password");
  });
});
