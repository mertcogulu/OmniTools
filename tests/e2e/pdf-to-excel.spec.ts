import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import { readXlsx } from "../../tools/office/xlsx";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

function row(page: PDFPage, font: PDFFont, top: number, cells: [number, string][], size = 10) {
  for (const [x, s] of cells) {
    const w = font.widthOfTextAtSize(s, size);
    page.drawText(s, { x: x < 0 ? -x - w : x, y: page.getHeight() - top, size, font });
  }
}

/** A two-page statement with decimal commas, a title, a paragraph and a running footer. */
async function statement(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica);
  const b = await doc.embedFont(StandardFonts.HelveticaBold);
  for (let p = 0; p < 2; p++) {
    const page = doc.addPage([595, 842]);
    row(page, b, 100, [[60, `Statement part ${p + 1}`]], 16);
    row(page, f, 125, [[60, "All amounts are shown in euros and include value added tax where it applies."]]);
    row(page, b, 160, [[60, "Date"], [180, "Description"], [-520, "Amount"]]);
    row(page, f, 178, [[60, `0${p + 1}.03.2024`], [180, "Rent"], [-520, "-1.200,00"]]);
    row(page, f, 196, [[60, `1${p + 1}.03.2024`], [180, "Salary"], [-520, "3.456,78"]]);
    row(page, f, 214, [[60, `2${p + 1}.03.2024`], [180, "Coffee"], [-520, "4,50"]]);
    row(page, f, 810, [[270, `Page ${p + 1} of 2`]], 8);
  }
  return Buffer.from(await doc.save());
}

test.describe("PDF to Excel", () => {
  test("finds the tables, reads decimal commas as numbers and uploads nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/pdf-to-excel/");
    await page.getByTestId("file-input").setInputFiles({ name: "statement.pdf", mimeType: "application/pdf", buffer: await statement() });
    await page.getByTestId("pdfxls-run").click();
    await expect(page.getByRole("heading", { name: "Your Excel workbook is ready" })).toBeFocused();
    await expect(page.getByTestId("pdfxls-stats")).toHaveText("Pages: 2 \u00b7 tables: 2 \u00b7 rows: 8 \u00b7 numbers: 6 \u00b7 decimal mark: Comma (1.234,56)");
    await expect(page.getByTestId("pdfxls-preview")).toContainText("First table (page 1)");
    await expect(page.getByTestId("pdfxls-preview").locator("tr").nth(1)).toHaveText("01.03.2024Rent-1200.00");
    await expect(page.getByTestId("pdfxls-notes")).toContainText("Repeated header, footer and page-number lines left out: 2.");
    const { path, name } = await downloadResult(page, "statement.xlsx");
    expect(name).toBe("statement.xlsx");
    const book = readXlsx(new Uint8Array(readFileSync(path)));
    expect(book.sheets.map((s) => s.name)).toEqual(["Page 1"]);
    expect(book.sheets[0]!.rows).toEqual([
      ["Date", "Description", "Amount"],
      ["01.03.2024", "Rent", "-1200"],
      ["11.03.2024", "Salary", "3456.78"],
      ["21.03.2024", "Coffee", "4.5"],
      ["", "", ""],
      ["Date", "Description", "Amount"],
      ["02.03.2024", "Rent", "-1200"],
      ["12.03.2024", "Salary", "3456.78"],
      ["22.03.2024", "Coffee", "4.5"],
    ]);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("all text on a sheet per page; a page of prose has no tables", async ({ page }) => {
    await page.goto("/en/tools/pdf-to-excel/");
    await page.getByTestId("file-input").setInputFiles({ name: "statement.pdf", mimeType: "application/pdf", buffer: await statement() });
    await page.getByTestId("pdfxls-mode-all").check();
    await page.getByTestId("pdfxls-sheets-page").check();
    await page.getByTestId("pdfxls-decimal").selectOption(".");
    await page.getByTestId("pdfxls-run").click();
    const book = readXlsx(new Uint8Array(readFileSync((await downloadResult(page, "s.xlsx")).path)));
    expect(book.sheets.map((s) => s.name)).toEqual(["Page 1", "Page 2"]);
    expect(book.sheets[1]!.rows[0]![0]).toBe("Statement part 2");
    // With a dot as the decimal mark, "4,50" isn't a number and stays as written.
    expect(book.sheets[1]!.rows.find((r) => r[1] === "Coffee")).toEqual(["22.03.2024", "Coffee", "4,50"]);

    const prose = await PDFDocument.create();
    const f = await prose.embedFont(StandardFonts.Helvetica);
    prose.addPage([595, 842]).drawText("Just a sentence of running text, with nothing laid out in columns.", { x: 60, y: 700, size: 11, font: f });
    await page.getByRole("button", { name: "Start over" }).click();
    await page.getByTestId("file-input").setInputFiles({ name: "prose.pdf", mimeType: "application/pdf", buffer: Buffer.from(await prose.save()) });
    await page.getByTestId("pdfxls-mode-tables").check();
    await page.getByTestId("pdfxls-run").click();
    await expect(page.getByTestId("pdfxls-error")).toContainText("No tables were found");
    // The options stay so "All text" can be chosen right away.
    await page.getByTestId("pdfxls-mode-all").check();
    await page.getByTestId("pdfxls-run").click();
    await expect(page.getByTestId("pdfxls-stats")).toContainText("tables: 0 \u00b7 rows: 1");
  });
});
