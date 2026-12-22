import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { assertNoFileUpload, downloadResult, fixture, recordRequests } from "./helpers";

const TOOL = "/en/tools/png-to-pdf/";

test.describe("PNG to PDF", () => {
  test("places PNGs on A4 pages, turning each page to suit its image", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles([fixture("graphic.png"), fixture("graphic-alpha.png")]);
    await expect(page.getByTestId("image-item")).toHaveCount(2);
    await expect(page.getByTestId("image-item").first()).toContainText("50 × 40 px");
    await page.getByLabel("Small (10 mm)").check();
    await page.getByLabel("File name").fill("diagrams");
    await page.getByRole("button", { name: "Create PDF" }).click();

    await expect(page.getByRole("heading", { name: "Your PDF is ready" })).toBeFocused();
    const { path, name } = await downloadResult(page, "diagrams.pdf");
    expect(name).toBe("diagrams.pdf");
    const doc = await PDFDocument.load(await readFile(path));
    expect(doc.getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())])).toEqual([
      [842, 595], // wide image → landscape A4
      [595, 842], // square image → portrait A4
    ]);

    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("rejects JPEGs by content, whatever their name", async ({ page }) => {
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles(fixture("photo-landscape.jpg"));
    await expect(page.getByTestId("image-item")).toContainText("isn't a PNG image");
  });
});
