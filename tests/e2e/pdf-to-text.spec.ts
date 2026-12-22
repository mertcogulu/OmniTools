import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, downloadResult, loadIntoPageTool, recordRequests } from "./helpers";

const TOOL = "/en/tools/pdf-to-text/";

test.describe("PDF to text", () => {
  test("extracts text with page markers, previews and copies it, without uploading", async ({ page, context, baseURL }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const requests = recordRequests(page);
    await loadIntoPageTool(page, TOOL, "text-3-pages.pdf", 3);
    await page.getByRole("button", { name: /^Extract text/ }).click();

    await expect(page.getByRole("heading", { name: "Your text is ready" })).toBeFocused();
    const expected = "--- Page 1 ---\nHello from Tulyra\nSecond line of page one\n\n--- Page 2 ---\n\n--- Page 3 ---\nLast page\n";
    await expect(page.getByTestId("text-preview")).toHaveValue(expected);
    await page.getByRole("button", { name: "Copy text" }).click();
    await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(expected);

    const { path, name } = await downloadResult(page, "text.txt");
    expect(name).toBe("text-3-pages-text.txt");
    expect(await readFile(path, "utf8")).toBe(expected);

    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("extracts chosen pages without markers", async ({ page }) => {
    await loadIntoPageTool(page, TOOL, "d-10-pages.pdf", 10);
    await page.getByLabel("Pages", { exact: true }).fill("2, 9");
    await page.getByLabel(/Start each page with/).uncheck();
    await page.getByRole("button", { name: /^Extract text/ }).click();
    await expect(page.getByTestId("text-preview")).toHaveValue("D-2\n\nD-9\n");
  });

  test("reads Chinese text with CMaps served by this site only", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await loadIntoPageTool(page, TOOL, "chinese-cmap.pdf", 1);
    await page.getByRole("button", { name: /^Extract text/ }).click();
    await expect(page.getByTestId("text-preview")).toHaveValue("--- Page 1 ---\n你好世界\n");
    const origin = new URL(baseURL!).origin;
    expect(requests.some((r) => r.url().startsWith(`${origin}/vendor/pdfjs/cmaps/`))).toBe(true);
    assertNoFileUpload(requests, origin);
  });

  test("explains when a PDF has no text, such as a scan", async ({ page }) => {
    await loadIntoPageTool(page, TOOL, "image-only.pdf", 1);
    await page.getByRole("button", { name: /^Extract text/ }).click();
    await expect(page.getByRole("note")).toContainText("No text was found");
  });
});
