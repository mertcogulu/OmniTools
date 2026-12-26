import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { writeCfb } from "../../tools/office/cfb";
import { readXls, writeXls } from "../../tools/office/xls";
import { readXlsx, writeXlsx } from "../../tools/office/xlsx";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

const SALES = [
  ["Item", "Amount", "Due", "Paid"],
  ["\u00c7ay", "12.5", "2025-01-31", "TRUE"],
  ["\u041a\u043e\u0444\u0435", "-3", "2025-02-01 09:15:00", "FALSE"],
];

test.describe("XLS and XLSX", () => {
  test("XLS to XLSX keeps every sheet and typed values, uploading nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    const xls = Buffer.from(writeXls([{ name: "Sales", rows: SALES }, { name: "Notes", rows: [["ok"]] }], { types: true, header: false }));
    await page.goto("/en/tools/xls-to-xlsx/");
    await page.getByTestId("file-input").setInputFiles({ name: "old.xls", mimeType: "application/vnd.ms-excel", buffer: xls });
    await expect(page.getByTestId("ss-stats")).toHaveText("2 sheets \u00b7 13 filled cells");
    await expect(page.getByTestId("ss-size")).toHaveText("Sales: 3 rows \u00d7 4 columns");
    await expect(page.getByTestId("ss-preview")).toContainText("2025-02-01 09:15:00");
    const { path, name } = await downloadResult(page, "old.xlsx");
    expect(name).toBe("old.xlsx");
    const book = readXlsx(new Uint8Array(readFileSync(path)));
    expect(book.sheets.map((s) => s.name)).toEqual(["Sales", "Notes"]);
    expect(book.sheets[0]!.rows).toEqual(SALES);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("XLSX to XLS writes a workbook that reads back, and warns about the format's limits", async ({ page }) => {
    const xlsx = Buffer.from(writeXlsx([{ name: "Sales", rows: SALES }], { numbers: true, dates: true, booleans: true, header: false }));
    await page.goto("/en/tools/xlsx-to-xls/");
    await page.getByTestId("file-input").setInputFiles({ name: "new.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: xlsx });
    await page.getByTestId("ss-header").check();
    await expect(page.getByTestId("ss-notes")).toHaveCount(0);
    const { path, name } = await downloadResult(page, "new.xls");
    expect(name).toBe("new.xls");
    const back = readXls(new Uint8Array(readFileSync(path)));
    expect(back.sheets).toEqual([{ name: "Sales", rows: SALES }]);

    const wide = Buffer.from(writeXlsx([{ name: "Wide", rows: [Array.from({ length: 300 }, (_, i) => `c${i}`)] }], { numbers: true, header: false }));
    await page.getByTestId("file-input").setInputFiles({ name: "wide.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: wide });
    await expect(page.getByTestId("ss-notes")).toHaveText("Columns past 256 will be left out: up to 44 in a row.");
  });

  test("explains files it can't read", async ({ page }) => {
    await page.goto("/en/tools/xls-to-xlsx/");
    const xlsx = Buffer.from(writeXlsx([{ name: "S", rows: [["a"]] }], { numbers: true, header: false }));
    await page.getByTestId("file-input").setInputFiles({ name: "new.xls", mimeType: "application/vnd.ms-excel", buffer: xlsx });
    await expect(page.getByTestId("ss-error")).toHaveText("new.xls isn't an Excel 97\u20132003 (.xls) workbook.");
    // Password-protected Office files are compound files holding an encrypted package.
    const locked = Buffer.from(writeCfb([{ name: "EncryptionInfo", data: new Uint8Array(200) }, { name: "EncryptedPackage", data: new Uint8Array(5000) }]));
    await page.getByTestId("file-input").setInputFiles({ name: "locked.xls", mimeType: "application/vnd.ms-excel", buffer: locked });
    await expect(page.getByTestId("ss-error")).toHaveText("locked.xls is password-protected. Remove the password first.");
  });
});
