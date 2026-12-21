import { expect, test } from "@playwright/test";
import { assertNoFileUpload, downloadResult, fixture, loadIntoPageTool, readPdf, recordRequests } from "./helpers";

const TOOL = "/en/tools/rotate-pdf-pages/";

test.describe("Rotate PDF pages", () => {
  test("saves per-page rotation into a valid PDF and uploads nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await loadIntoPageTool(page, TOOL, "b-3-pages.pdf", 3);
    const save = page.getByRole("button", { name: "Save rotated PDF" });
    await expect(save).toBeDisabled();

    await page.getByRole("button", { name: "Rotate page 1 right" }).click();
    await page.getByRole("button", { name: "Rotate page 3 left" }).click();
    await page.getByRole("button", { name: "Rotate page 3 left" }).click();
    await save.click();
    await expect(page.getByRole("heading", { name: "Your rotated PDF is ready" })).toBeFocused();

    const { path, name } = await downloadResult(page, "rotated.pdf");
    expect(name).toBe("b-3-pages-rotated.pdf");
    const pdf = await readPdf(path);
    expect(pdf.rotations).toEqual([90, 0, 180]);
    expect(pdf.pageTexts).toEqual(["B-1", "B-2", "B-3"]);

    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("keeps working offline once the page has loaded", async ({ page, context }) => {
    await page.goto(TOOL);
    await page.waitForLoadState("networkidle");
    await context.setOffline(true);
    try {
      await page.getByTestId("file-input").setInputFiles(fixture("d-10-pages.pdf"));
      await expect(page.getByTestId("page")).toHaveCount(10);
      await page.getByRole("button", { name: "Rotate all right" }).click();
      await page.getByRole("button", { name: "Save rotated PDF" }).click();
      await expect(page.getByRole("heading", { name: "Your rotated PDF is ready" })).toBeVisible();
    } finally {
      await context.setOffline(false);
    }
  });

  test("is localized in Turkish and Russian", async ({ page }) => {
    await loadIntoPageTool(page, "/tr/tools/rotate-pdf-pages/", "b-3-pages.pdf", 3);
    await expect(page.getByRole("heading", { level: 1, name: "PDF Sayfalarını Döndür" })).toBeVisible();
    await expect(page.getByTestId("file-summary")).toContainText("3 sayfa");
    await expect(page.getByRole("button", { name: "1. sayfayı sağa döndür" })).toBeVisible();

    await loadIntoPageTool(page, "/ru/tools/rotate-pdf-pages/", "d-10-pages.pdf", 10);
    await expect(page.getByTestId("file-summary")).toContainText("10 страниц");
    await page.getByRole("button", { name: "Повернуть страницу 2 вправо" }).click();
    await page.getByRole("button", { name: "Сохранить повёрнутый PDF" }).click();
    await expect(page.getByRole("heading", { name: "Повёрнутый PDF готов" })).toBeVisible();
  });
});
