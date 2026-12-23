import { expect, test } from "@playwright/test";
import { assertNoFileUpload, downloadResult, fixture, readPdf, recordRequests } from "./helpers";

const TOOL = "/en/tools/add-pdf-text-watermark/";

test.describe("Add PDF text watermark", () => {
  test("puts a diagonal watermark on chosen pages, shows a preview and uploads nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles(fixture("b-3-pages.pdf"));
    await expect(page.getByTestId("watermark-file")).toContainText("3 pages");
    await expect(page.getByTestId("watermark-run")).toBeDisabled();
    await page.getByRole("button", { name: "CONFIDENTIAL" }).click();
    await expect(page.getByTestId("watermark-text")).toHaveValue("CONFIDENTIAL");
    await page.getByTestId("watermark-some-pages").check();
    await page.getByTestId("watermark-pages").fill("2-9");
    await expect(page.getByTestId("watermark-pages-error")).toContainText("outside this document's pages (1–3)");
    await expect(page.getByTestId("watermark-run")).toBeDisabled();
    await page.getByTestId("watermark-pages").fill("2-3");
    await page.getByTestId("watermark-run").click();
    await expect(page.getByRole("heading", { name: "Watermark added" })).toBeFocused();
    await expect(page.getByTestId("result-summary")).toContainText("2 of 3 pages watermarked");
    await expect(page.getByTestId("watermark-preview")).toHaveAttribute("alt", "Page 2 of the new PDF");

    const { path, name } = await downloadResult(page, "wm.pdf");
    expect(name).toBe("b-3-pages-watermarked.pdf");
    const pdf = await readPdf(path);
    expect(pdf.pageCount).toBe(3);
    expect(pdf.pageTexts[0]).toBe("B-1");
    expect(pdf.pageTexts[1]).toContain("CONFIDENTIAL");
    expect(pdf.pageTexts[2]).toContain("CONFIDENTIAL");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("tiles a two-line mark, and explains letters the standard fonts lack, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/add-pdf-text-watermark/");
    await page.getByTestId("file-input").setInputFiles(fixture("b-3-pages.pdf"));
    const text = page.getByTestId("watermark-text");
    await text.fill("GİZLİ");
    await expect(page.getByTestId("watermark-text-error")).toHaveText("Bu karakterler standart PDF yazı tiplerinde yok: İ");
    await expect(page.getByTestId("watermark-run")).toBeDisabled();
    await text.fill("TASLAK\nÖRNEK");
    await page.getByLabel("Sayfa boyunca tekrarlı").check();
    await page.getByTestId("watermark-angle").selectOption({ label: "Yatay" });
    await page.getByTestId("watermark-size").selectOption("24");
    await page.getByTestId("watermark-run").click();
    await expect(page.getByTestId("result-summary")).toContainText("3 sayfanın 3 tanesine filigran eklendi");
    const { path, name } = await downloadResult(page, "tr.pdf");
    expect(name).toBe("b-3-pages-filigranli.pdf");
    const texts = (await readPdf(path)).pageTexts;
    for (const t of texts) {
      expect(t.split("TASLAK").length - 1).toBeGreaterThan(4);
      expect(t).toContain("ÖRNEK");
    }
  });

  test("refuses a file that isn't a PDF", async ({ page }) => {
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles({ name: "x.pdf", mimeType: "application/pdf", buffer: Buffer.from("nope") });
    await expect(page.getByTestId("watermark-error")).toBeVisible();
  });
});
