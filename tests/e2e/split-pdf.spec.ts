import { readFile } from "node:fs/promises";
import { unzipSync } from "fflate";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, downloadResult, loadIntoPageTool, readPdf, readPdfBytes, recordRequests } from "./helpers";

const TOOL = "/en/tools/split-pdf/";

test.describe("Split PDF", () => {
  test("splits by custom ranges into a ZIP of valid PDFs and uploads nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await loadIntoPageTool(page, TOOL, "d-10-pages.pdf", 10);
    await expect(page.getByTestId("file-summary")).toContainText("10 pages");

    await page.getByLabel("Custom ranges").check();
    const ranges = page.getByLabel("Ranges", { exact: true });
    await ranges.fill("1-3, 12");
    await expect(page.getByText("“12” is outside this document's pages (1–10).")).toBeVisible();
    await expect(page.getByRole("button", { name: "Split PDF" })).toBeDisabled();

    await ranges.fill("1-3, 4-8, 10");
    await expect(page.getByTestId("parts-preview")).toContainText("Creates 3 files");
    await expect(page.locator('[data-page="9"]')).toContainText("Not included");
    await page.getByLabel("File name").fill("chapters");
    await page.getByRole("button", { name: "Split PDF" }).click();
    await expect(page.getByRole("heading", { name: "Your split files are ready" })).toBeFocused();
    await expect(page.getByTestId("result-summary")).toContainText("chapters.zip · 3 files · 9 pages");

    const { path, name } = await downloadResult(page, "split.zip");
    expect(name).toBe("chapters.zip");
    const entries = unzipSync(new Uint8Array(await readFile(path)));
    expect(Object.keys(entries)).toEqual(["chapters-pages-1-3.pdf", "chapters-pages-4-8.pdf", "chapters-page-10.pdf"]);
    expect((await readPdfBytes(entries["chapters-pages-1-3.pdf"])).pageTexts).toEqual(["D-1", "D-2", "D-3"]);
    expect((await readPdfBytes(entries["chapters-page-10.pdf"])).pageTexts).toEqual(["D-10"]);

    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("splits every N pages, and a single part downloads as a PDF", async ({ page }) => {
    await loadIntoPageTool(page, TOOL, "d-10-pages.pdf", 10);
    await page.getByLabel("A fixed number of pages per file").check();
    await page.getByLabel("Pages per file", { exact: true }).fill("4");
    await expect(page.getByTestId("parts-preview")).toContainText("Creates 3 files");
    await expect(page.locator('[data-page="9"]')).toContainText("File 3");

    await page.getByLabel("Pages per file", { exact: true }).fill("10");
    await expect(page.getByTestId("parts-preview")).toContainText("Creates 1 file");
    await page.getByRole("button", { name: "Split PDF" }).click();
    const { path, name } = await downloadResult(page, "single.pdf");
    expect(name).toBe("d-10-pages-split.pdf");
    expect((await readPdf(path)).pageCount).toBe(10);
  });

  test("renders page previews locally", async ({ page }) => {
    await loadIntoPageTool(page, TOOL, "d-10-pages.pdf", 10);
    const firstThumb = page.getByTestId("page").first().locator("img");
    await expect(firstThumb).toHaveAttribute("src", /^blob:/);
    await expect.poll(() => firstThumb.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  });
});
