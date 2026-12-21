import { PDFDocument, StandardFonts } from "pdf-lib";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, fixture, readPdf, recordRequests } from "./helpers";

const TOOL = "/en/tools/merge-pdf/";

test.describe("Merge PDF", () => {
  test("merges files in the chosen order, downloads a valid PDF, and uploads nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto(TOOL);
    await expect(page.getByRole("heading", { level: 1, name: "Merge PDF" })).toBeVisible();

    await page.getByTestId("file-input").setInputFiles([fixture("b-3-pages.pdf"), fixture("a-2-pages.pdf"), fixture("c-1-page.pdf")]);
    const list = page.getByTestId("file-list");
    await expect(list.locator("li").filter({ hasText: "b-3-pages.pdf" })).toContainText("3 pages");
    await expect(list.locator("li").filter({ hasText: "a-2-pages.pdf" })).toContainText("2 pages");
    await expect(list.locator("li").filter({ hasText: "c-1-page.pdf" })).toContainText(/\b1 page\b/);

    // Reorder with the accessible controls: A to the top → A, B, C.
    await page.getByRole("button", { name: "Move a-2-pages.pdf up" }).click();
    await expect(list.locator("li").first()).toContainText("a-2-pages.pdf");

    await page.getByLabel("File name").fill("my report");
    await page.getByRole("button", { name: "Merge PDFs" }).click();
    await expect(page.getByRole("heading", { name: "Your merged PDF is ready" })).toBeFocused();
    await expect(page.getByText(/· 6 pages ·/)).toBeVisible();

    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("download-link").click()]);
    expect(download.suggestedFilename()).toBe("my report.pdf");
    const path = test.info().outputPath("merged.pdf");
    await download.saveAs(path);

    const pdf = await readPdf(path);
    expect(pdf.pageCount).toBe(6);
    expect(pdf.pageTexts).toEqual(["A-1", "A-2", "B-1", "B-2", "B-3", "C-1"]);

    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("keeps working offline once the page has loaded", async ({ page, context }) => {
    await page.goto(TOOL);
    // The worker (with pdf-lib) is preloaded on mount; wait for the network to settle.
    await page.waitForLoadState("networkidle");
    await context.setOffline(true);
    try {
      await page.getByTestId("file-input").setInputFiles([fixture("a-2-pages.pdf"), fixture("c-1-page.pdf")]);
      await page.getByRole("button", { name: "Merge PDFs" }).click();
      await expect(page.getByRole("heading", { name: "Your merged PDF is ready" })).toBeVisible();
      await expect(page.getByText(/· 3 pages ·/)).toBeVisible();
    } finally {
      await context.setOffline(false);
    }
  });

  test("explains invalid files and blocks merging until they are removed", async ({ page }) => {
    await page.goto(TOOL);
    await page
      .getByTestId("file-input")
      .setInputFiles([fixture("a-2-pages.pdf"), fixture("encrypted.pdf"), fixture("image-named-as.pdf"), fixture("truncated.pdf"), fixture("empty.pdf")]);

    const list = page.getByTestId("file-list");
    await expect(list.locator("li").filter({ hasText: "encrypted.pdf" })).toContainText("password-protected");
    await expect(list.locator("li").filter({ hasText: "image-named-as.pdf" })).toContainText("isn't a PDF");
    await expect(list.locator("li").filter({ hasText: "truncated.pdf" })).toContainText(/damaged|no pages/);
    await expect(list.locator("li").filter({ hasText: "empty.pdf" })).toContainText("This file is empty");
    const mergeButton = page.getByRole("button", { name: "Merge PDFs" });
    await expect(mergeButton).toBeDisabled();
    await expect(page.getByText(/Remove the files marked/)).toBeVisible();

    for (const name of ["encrypted.pdf", "image-named-as.pdf", "truncated.pdf", "empty.pdf"]) {
      await page.getByRole("button", { name: `Remove ${name}` }).click();
    }
    await expect(mergeButton).toBeDisabled();
    await expect(page.getByText("Add at least 2 valid PDF files to merge.")).toBeVisible();

    await page.getByTestId("file-input").setInputFiles([fixture("c-1-page.pdf")]);
    await expect(mergeButton).toBeEnabled();
  });

  test("can be cancelled while merging", async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    // Build large in-memory PDFs so the merge takes long enough to cancel.
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 0; i < 3000; i++) doc.addPage([200, 200]).drawText(`P${i}`, { x: 10, y: 10, size: 10, font });
    const bytes = Buffer.from(await doc.save());

    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles(
      Array.from({ length: 6 }, (_, i) => ({ name: `big-${i}.pdf`, mimeType: "application/pdf", buffer: bytes })),
    );
    await expect(page.getByTestId("file-list").locator("li").first()).toContainText("3,000 pages", { timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Merge PDFs" })).toBeEnabled({ timeout: 30_000 });

    await page.getByRole("button", { name: "Merge PDFs" }).click();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText("Cancelled. Nothing was saved.")).toBeVisible();
    await expect(page.getByTestId("download-link")).toHaveCount(0);

    // The tool recovers: a fresh worker merges normally afterwards.
    await page.getByRole("button", { name: "Remove all" }).click();
    await page.getByTestId("file-input").setInputFiles([fixture("a-2-pages.pdf"), fixture("c-1-page.pdf")]);
    await page.getByRole("button", { name: "Merge PDFs" }).click();
    await expect(page.getByRole("heading", { name: "Your merged PDF is ready" })).toBeVisible();
    testInfo.annotations.push({ type: "note", description: "cancel verified with 18,000-page input" });
  });

  test("is localized in Turkish and Russian", async ({ page }) => {
    await page.goto("/tr/tools/merge-pdf/");
    await expect(page.locator("html")).toHaveAttribute("lang", "tr");
    await expect(page.getByRole("heading", { level: 1, name: "PDF Birleştir" })).toBeVisible();
    await page.getByTestId("file-input").setInputFiles([fixture("b-3-pages.pdf"), fixture("encrypted.pdf")]);
    await expect(page.getByTestId("file-list")).toContainText("parola korumalı");

    await page.goto("/ru/tools/merge-pdf/");
    await expect(page.locator("html")).toHaveAttribute("lang", "ru");
    await page.getByTestId("file-input").setInputFiles([fixture("b-3-pages.pdf"), fixture("a-2-pages.pdf")]);
    await expect(page.getByTestId("file-list").locator("li").first()).toContainText("3 страницы");
    await page.getByRole("button", { name: "Объединить PDF" }).click();
    await expect(page.getByText(/· 5 страниц ·/)).toBeVisible();
  });
});
