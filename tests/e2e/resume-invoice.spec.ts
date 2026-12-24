import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { parseInvoiceJson } from "../../tools/finance/invoice";
import { parseResumeJson } from "../../tools/student/resume";
import { assertNoFileUpload, downloadResult, fixture, printToPdf, recordRequests } from "./helpers";

test.describe("Resume and invoice builders", () => {
  test("prints a resume in each template and keeps a draft, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/resume-template-builder/");
    await page.getByTestId("rs-name").fill("Ada Yılmaz");
    await page.getByTestId("rs-title-0-0").fill("Staff engineer");
    await page.getByTestId("rs-photo").setInputFiles(fixture("photo-landscape.jpg"));
    await expect(page.getByTestId("sheet-preview").locator("img")).toHaveCount(1);
    let out = await printToPdf(page);
    expect(out.sizes[0]).toEqual([612, 792]);
    expect(out.texts.join(" ")).toContain("Ada Yılmaz");
    expect(out.texts.join(" ")).toContain("Staff engineer");
    expect(out.texts.join(" ")).toMatch(/experience/i);
    expect(out.texts.join(" ")).not.toContain("All tools");
    for (const t of ["modern", "compact"]) {
      await page.getByTestId("rs-template").selectOption(t);
      out = await printToPdf(page);
      expect(out.texts.join(" ")).toContain("Northwind Apps");
    }
    const draft = await downloadResult(page, "Ada Yılmaz.json");
    const saved = parseResumeJson(readFileSync(draft.path, "utf8"));
    expect(saved?.name).toBe("Ada Yılmaz");
    await page.getByTestId("rs-clear").click();
    await expect(page.getByTestId("rs-name")).toHaveValue("");
    await page.getByTestId("rs-open").setInputFiles(draft.path);
    await expect(page.getByTestId("rs-name")).toHaveValue("Ada Yılmaz");
    await page.getByTestId("rs-open").setInputFiles(fixture("folder/a.txt"));
    await expect(page.getByTestId("rs-error")).toBeVisible();
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("adds sections and entries; long resumes run onto more pages", async ({ page }) => {
    await page.goto("/tr/tools/resume-template-builder/");
    await page.getByTestId("rs-add-list").click();
    await page.getByTestId("rs-heading-4").fill("Sertifikalar");
    await page.getByTestId("rs-items-4").fill("AWS, Scrum");
    for (let i = 0; i < 8; i++) await page.getByTestId("rs-add-entry-0").click();
    for (let j = 2; j < 10; j++) {
      await page.getByTestId(`rs-title-0-${j}`).fill(`Pozisyon ${j}`);
      await page.getByTestId(`rs-details-0-${j}`).fill("Birinci madde\nİkinci madde\nÜçüncü madde\nDördüncü madde");
    }
    const out = await printToPdf(page);
    expect(out.sizes.length).toBeGreaterThan(1);
    expect(out.sizes[0]).toEqual([595, 842]);
    const all = out.texts.join(" ");
    expect(all).toContain("Deniz Aydın");
    expect(all).toContain("Pozisyon 9");
    expect(all).toContain("AWS · Scrum");
  });

  test("calculates and prints an invoice with discount and tax", async ({ page }) => {
    await page.goto("/tr/tools/invoice-template-builder/");
    await expect(page.getByTestId("iv-total")).toHaveText("₺900,00");
    await page.getByTestId("iv-discount").fill("10");
    await expect(page.getByTestId("iv-total")).toHaveText("₺810,00");
    await page.getByTestId("iv-add").click();
    await page.getByTestId("iv-desc-2").fill("Hatalı kalem");
    await page.getByTestId("iv-qty-2").fill("abc");
    await expect(page.getByTestId("iv-amount-2")).toHaveText("Miktarı kontrol edin");
    await page.getByTestId("iv-qty-2").fill("2,5");
    await page.getByTestId("iv-price-2").fill("10");
    await page.getByTestId("iv-tax-2").fill("10");
    await expect(page.getByTestId("iv-amount-2")).toHaveText("₺22,50");
    // 675 + 135 (20%) + 22,50 + 2,25 (10%) = 834,75
    await expect(page.getByTestId("iv-total")).toHaveText("₺834,75");
    await page.getByTestId("iv-issue").fill("2026-12-25");
    await page.getByTestId("iv-logo").setInputFiles(fixture("photo-landscape.jpg"));
    const { sizes, texts } = await printToPdf(page);
    expect(sizes[0]).toEqual([595, 842]);
    const all = texts.join(" ");
    expect(all).toContain("FATURA");
    expect(all).toContain("2026-001");
    expect(all).toContain("25 Aralık 2026");
    expect(all).toContain("Hatalı kalem");
    expect(all).toContain("KDV 20%");
    expect(all).toContain("₺834,75");
    const draft = await downloadResult(page, "fatura-2026-001.json");
    expect(parseInvoiceJson(readFileSync(draft.path, "utf8"))?.discount).toBe("10");
  });

  test("uses the currency's minor unit", async ({ page }) => {
    await page.goto("/en/tools/invoice-template-builder/");
    await page.getByTestId("iv-currency").selectOption("JPY");
    await page.getByTestId("iv-price-0").fill("45.6");
    await page.getByTestId("iv-tax-0").fill("");
    await page.getByTestId("iv-tax-1").fill("");
    await expect(page.getByTestId("iv-amount-0")).toHaveText("¥456");
    await expect(page.getByTestId("iv-total")).toHaveText("¥756");
  });
});
