import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { assertNoFileUpload, downloadResult, fixture, readPdf, recordRequests } from "./helpers";

test.describe("Duplicate and insert blank PDF pages", () => {
  test("duplicates chosen pages right after themselves, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/duplicate-pdf-pages/");
    await page.getByTestId("file-input").setInputFiles(fixture("b-3-pages.pdf"));
    await expect(page.getByTestId("insert-file")).toContainText("3 pages");
    await page.getByTestId("duplicate-copies").selectOption("2");
    await page.getByTestId("insert-some-pages").check();
    await page.getByTestId("insert-pages").fill("1, 3");
    await page.getByTestId("insert-run").click();
    await expect(page.getByRole("heading", { name: "Pages added" })).toBeFocused();
    await expect(page.getByTestId("result-summary")).toContainText("4 pages added, 7 in all");
    await expect(page.getByTestId("insert-preview")).toHaveAttribute("alt", "Page 2 of the new PDF");
    const { path, name } = await downloadResult(page, "dup.pdf");
    expect(name).toBe("b-3-pages-duplicated.pdf");
    expect((await readPdf(path)).pageTexts).toEqual(["B-1", "B-1", "B-1", "B-2", "B-3", "B-3", "B-3"]);
    const src = readFileSync(fixture("b-3-pages.pdf"));
    // Copies share content: the file grows by a few small page dictionaries only.
    expect(readFileSync(path).length - src.length).toBeLessThan(1500);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("puts copies at the end and explains that form fields stay on the original page", async ({ page }) => {
    await page.goto("/en/tools/duplicate-pdf-pages/");
    await page.getByTestId("file-input").setInputFiles(fixture("form-1-page.pdf"));
    await page.getByLabel("At the end of the document (1, 2, … 1, 2)").check();
    await page.getByTestId("insert-run").click();
    await expect(page.getByTestId("result-notes")).toContainText("Form fields on 1 page(s) stay on the original page only");
    const { path } = await downloadResult(page, "form.pdf");
    const doc = await PDFDocument.load(readFileSync(path));
    expect(doc.getPageCount()).toBe(2);
    expect(doc.getForm().getFields().length).toBeGreaterThan(0);
  });

  test("inserts blank pages after every page, sized like their neighbours, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/insert-blank-pdf-pages/");
    await page.getByTestId("file-input").setInputFiles(fixture("b-3-pages.pdf"));
    await page.getByTestId("insert-run").click();
    await expect(page.getByTestId("result-summary")).toContainText("3 sayfa eklendi, toplam 6");
    const { path, name } = await downloadResult(page, "blank.pdf");
    expect(name).toBe("b-3-pages-bos-sayfali.pdf");
    const doc = await PDFDocument.load(readFileSync(path));
    const sizes = doc.getPages().map((p) => Math.round(p.getWidth()));
    expect(sizes[1]).toBe(sizes[0]);
    expect(sizes[3]).toBe(sizes[2]);
    expect((await readPdf(path)).pageTexts).toEqual(["B-1", "", "B-2", "", "B-3", ""]);
  });

  test("inserts A4 blanks before a page, and checks the page list", async ({ page }) => {
    await page.goto("/en/tools/insert-blank-pdf-pages/");
    await page.getByTestId("file-input").setInputFiles(fixture("b-3-pages.pdf"));
    await page.getByTestId("blank-count").selectOption("2");
    await page.getByLabel("Before each chosen page").check();
    await page.getByLabel("A4 portrait").check();
    await page.getByTestId("insert-some-pages").check();
    await page.getByTestId("insert-pages").fill("4");
    await expect(page.getByTestId("insert-pages-error")).toContainText("outside this document's pages (1–3)");
    await expect(page.getByTestId("insert-run")).toBeDisabled();
    await page.getByTestId("insert-pages").fill("2");
    await page.getByTestId("insert-run").click();
    const { path } = await downloadResult(page, "a4.pdf");
    const doc = await PDFDocument.load(readFileSync(path));
    expect(doc.getPages().map((p) => Math.round(p.getWidth()))[1]).toBe(595);
    expect((await readPdf(path)).pageTexts).toEqual(["B-1", "", "", "B-2", "B-3"]);
  });
});
