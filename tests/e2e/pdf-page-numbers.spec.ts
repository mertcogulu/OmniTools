import { expect, test } from "@playwright/test";
import { assertNoFileUpload, downloadResult, fixture, readPdf, recordRequests } from "./helpers";

const TOOL = "/en/tools/add-pdf-page-numbers/";

test.describe("Add PDF page numbers", () => {
  test("numbers from page 2 as “Page n of total”, shows a preview and uploads nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles(fixture("b-3-pages.pdf"));
    await expect(page.getByTestId("number-file")).toContainText("3 pages");
    await page.getByTestId("number-format").selectOption({ label: "Page 1 of 9" });
    await page.getByTestId("number-from").fill("2");
    await expect(page.getByTestId("number-example")).toHaveText("First number: Page 1 of 2");
    // The radio is visually hidden; people click its square.
    await page.getByRole("radio", { name: "Top right" }).locator("..").click();
    await expect(page.getByRole("radio", { name: "Top right" })).toBeChecked();
    await expect(page.getByTestId("number-position")).toHaveText("Top right");
    await page.getByTestId("number-run").click();
    await expect(page.getByRole("heading", { name: "Page numbers added" })).toBeFocused();
    await expect(page.getByTestId("result-summary")).toContainText("2 of 3 pages numbered");
    await expect(page.getByTestId("number-preview")).toBeVisible();

    const { path, name } = await downloadResult(page, "numbered.pdf");
    expect(name).toBe("b-3-pages-numbered.pdf");
    const pdf = await readPdf(path);
    expect(pdf.pageCount).toBe(3);
    expect(pdf.pageTexts[0]).toBe("B-1");
    expect(pdf.pageTexts[1]).toContain("B-2");
    expect(pdf.pageTexts[1]).toContain("Page 1 of 2");
    expect(pdf.pageTexts[2]).toContain("Page 2 of 2");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("custom text: needs {n}, and explains letters the standard font lacks, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/add-pdf-page-numbers/");
    await page.getByTestId("file-input").setInputFiles(fixture("b-3-pages.pdf"));
    await page.getByTestId("number-format").selectOption("custom");
    const tpl = page.getByTestId("number-template");
    await tpl.fill("Sayfa");
    await expect(page.getByTestId("number-template-error")).toHaveText("Sayfa numarasının geleceği yere {n} ekleyin.");
    await expect(page.getByTestId("number-run")).toBeDisabled();
    await tpl.fill("Sayfa {n} / {total} — İş");
    await expect(page.getByTestId("number-template-error")).toHaveText("Bu karakterler standart PDF yazı tipinde yok: İ ş");
    await tpl.fill("Sayfa {n} / {total}");
    await expect(page.getByTestId("number-example")).toHaveText("İlk numara: Sayfa 1 / 3");
    await page.getByTestId("number-run").click();
    await expect(page.getByRole("heading", { name: "Sayfa numaraları eklendi" })).toBeVisible();
    const { path } = await downloadResult(page, "tr.pdf");
    expect((await readPdf(path)).pageTexts[2]).toContain("Sayfa 3 / 3");
  });

  test("refuses a file that isn't a PDF", async ({ page }) => {
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles({ name: "x.pdf", mimeType: "application/pdf", buffer: Buffer.from("nope") });
    await expect(page.getByTestId("number-error")).toBeVisible();
  });
});
