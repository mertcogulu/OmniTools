import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { assertNoFileUpload, downloadResult, fixture, readPdf, recordRequests } from "./helpers";

const sizesOf = async (path: string) => (await PDFDocument.load(readFileSync(path))).getPages().map((p) => {
  const c = p.getCropBox();
  return [Math.round(c.width), Math.round(c.height)];
});

test.describe("Crop and resize PDF pages", () => {
  test("crops with a live preview, on chosen pages, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/crop-pdf-pages/");
    await page.getByTestId("file-input").setInputFiles(fixture("b-3-pages.pdf"));
    await expect(page.getByTestId("crop-preview")).toBeVisible();
    const before = await sizesOf(fixture("b-3-pages.pdf"));
    await page.getByTestId("crop-top").fill("5");
    await expect(page.getByTestId("crop-left")).toHaveValue("5");
    await expect(page.getByTestId("crop-size")).toContainText("→");
    await page.getByTestId("crop-top").fill("900");
    await expect(page.getByTestId("crop-error")).toContainText("smaller than 10 mm");
    await expect(page.getByTestId("geometry-run")).toBeDisabled();
    await page.getByTestId("crop-top").fill("5");
    await page.getByTestId("geometry-some-pages").check();
    await page.getByTestId("geometry-pages").fill("2");
    await page.getByTestId("geometry-run").click();
    await expect(page.getByRole("heading", { name: "Pages cropped" })).toBeFocused();
    await expect(page.getByTestId("result-summary")).toContainText("1 of 3 pages cropped");
    const { path, name } = await downloadResult(page, "crop.pdf");
    expect(name).toBe("b-3-pages-cropped.pdf");
    const after = await sizesOf(path);
    const cut = Math.round((10 * 72) / 25.4);
    expect(after[0]).toEqual(before[0]);
    expect(after[1]).toEqual([before[1]![0]! - cut, before[1]![1]! - cut]);
    expect((await readPdf(path)).pageTexts).toEqual(["B-1", "B-2", "B-3"]);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("crops each side on its own, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/crop-pdf-pages/");
    await page.getByTestId("file-input").setInputFiles(fixture("b-3-pages.pdf"));
    await page.getByLabel("Tüm kenarlarda aynı").uncheck();
    await page.getByTestId("crop-top").fill("0");
    await page.getByTestId("crop-bottom").fill("0");
    await page.getByTestId("crop-left").fill("0");
    await page.getByTestId("crop-right").fill("20");
    await page.getByTestId("geometry-run").click();
    await expect(page.getByTestId("result-summary")).toContainText("3 sayfanın 3 tanesi kırpıldı");
    const { path } = await downloadResult(page, "tr.pdf");
    const before = await sizesOf(fixture("b-3-pages.pdf"));
    const after = await sizesOf(path);
    after.forEach((s, i) => expect(s).toEqual([before[i]![0]! - Math.round((20 * 72) / 25.4), before[i]![1]]));
  });

  test("resizes to A4 keeping orientation, then to a custom portrait size", async ({ page }) => {
    await page.goto("/en/tools/resize-pdf-pages/");
    await page.getByTestId("file-input").setInputFiles(fixture("b-3-pages.pdf"));
    // The fixture's pages are landscape, so "keep each page's own" gives landscape A4.
    await expect(page.getByTestId("resize-plan")).toContainText("→ 297 × 210 mm");
    await page.getByTestId("geometry-run").click();
    await expect(page.getByTestId("result-summary")).toContainText("3 of 3 pages resized");
    const { path, name } = await downloadResult(page, "a4.pdf");
    expect(name).toBe("b-3-pages-resized.pdf");
    for (const s of await sizesOf(path)) expect(s).toEqual([842, 595]);
    expect((await readPdf(path)).pageTexts).toEqual(["B-1", "B-2", "B-3"]);

    await page.getByRole("button", { name: "Change settings" }).click();
    await page.getByTestId("resize-paper").selectOption("custom");
    await page.getByTestId("resize-w").fill("5");
    await expect(page.getByTestId("resize-error")).toContainText("between 20 and 5000 mm");
    await page.getByTestId("resize-w").fill("100");
    await page.getByTestId("resize-h").fill("50");
    // Forced portrait: the 100 × 50 mm size is used upright, 50 × 100 mm.
    await page.getByLabel("Portrait").check();
    await page.getByTestId("geometry-run").click();
    const { path: p2 } = await downloadResult(page, "custom.pdf");
    for (const s of await sizesOf(p2)) expect(s).toEqual([142, 283]);
  });
});
