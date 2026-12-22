import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { assertNoFileUpload, downloadResult, fixture, readPdf, recordRequests } from "./helpers";

const TOOL = "/en/tools/jpg-to-pdf/";

test.describe("JPG to PDF", () => {
  test("turns ordered photos into one PDF, upright, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto(TOOL);
    await page
      .getByTestId("file-input")
      .setInputFiles([fixture("photo-landscape.jpg"), fixture("photo-portrait.jpg"), fixture("photo-exif-rotated.jpg")]);
    const items = page.getByTestId("image-item");
    await expect(items).toHaveCount(3);
    // The EXIF-rotated photo is reported with its upright size.
    await expect(items.nth(2)).toContainText("48 × 64 px");
    await expect(page.getByLabel("File name")).toHaveValue("photo-landscape");

    // Move the first photo to the end, and use each image's own size as the page size.
    await page.getByRole("button", { name: "Move photo-landscape.jpg down" }).click();
    await page.getByRole("button", { name: "Move photo-landscape.jpg down" }).click();
    await page.getByLabel("Same as the image").check();
    await page.getByRole("button", { name: "Create PDF" }).click();

    await expect(page.getByRole("heading", { name: "Your PDF is ready" })).toBeFocused();
    await expect(page.getByTestId("result-summary")).toContainText("3 pages");
    const { path, name } = await downloadResult(page, "photos.pdf");
    expect(name).toBe("photo-landscape.pdf");
    expect((await readPdf(path)).pageCount).toBe(3);
    const doc = await PDFDocument.load(await readFile(path));
    expect(doc.getPages().map((p) => [p.getWidth(), p.getHeight()])).toEqual([
      [36, 48], // portrait
      [36, 48], // EXIF-rotated, now upright
      [48, 36], // landscape, moved last
    ]);

    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("explains images it can't use", async ({ page }) => {
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles([fixture("graphic.png"), fixture("pdf-named-as.jpg"), fixture("corrupt.jpg")]);
    const items = page.getByTestId("image-item");
    await expect(items.nth(0)).toContainText("isn't a JPG image");
    await expect(items.nth(1)).toContainText("isn't a JPG image");
    await expect(items.nth(2)).toContainText("damaged");
    await expect(page.getByRole("button", { name: "Create PDF" })).toBeDisabled();
    await page.getByRole("button", { name: "Remove all" }).click();
    await page.getByTestId("file-input").setInputFiles(fixture("photo-portrait.jpg"));
    await expect(page.getByRole("button", { name: "Create PDF" })).toBeEnabled();
  });

  test("home page drop offers JPG to PDF for photos", async ({ page }) => {
    await page.goto("/en/");
    await page.getByTestId("file-input").setInputFiles([fixture("photo-landscape.jpg")]);
    await page.getByRole("button", { name: /JPG to PDF/ }).click();
    await expect(page).toHaveURL(/\/en\/tools\/jpg-to-pdf\/$/);
    await expect(page.getByTestId("image-item")).toHaveCount(1);
  });
});
