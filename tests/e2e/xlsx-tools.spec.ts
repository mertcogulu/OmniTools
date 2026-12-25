import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { strToU8, unzipSync, zipSync } from "fflate";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** A two-sheet workbook shaped like Excel's output. */
function workbook() {
  return Buffer.from(
    zipSync({
      "[Content_Types].xml": strToU8("<Types/>"),
      "_rels/.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
      "xl/workbook.xml": strToU8(`<workbook ${NS}><sheets><sheet name="Orders" sheetId="1" r:id="rId1"/><sheet name="Notes" sheetId="2" r:id="rId2"/></sheets></workbook>`),
      "xl/_rels/workbook.xml.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="x/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="x/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rId4" Type="x/styles" Target="styles.xml"/></Relationships>'),
      "xl/sharedStrings.xml": strToU8(`<sst ${NS}><si><t>Customer</t></si><si><t>Total</t></si><si><t>Date</t></si><si><t>Şükrü, Ltd.</t></si><si><t>Remember "milk"</t></si></sst>`),
      "xl/styles.xml": strToU8(`<styleSheet ${NS}><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`),
      "xl/worksheets/sheet1.xml": strToU8(
        `<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row><row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2"><f>10.1+0.2</f><v>10.299999999999999</v></c><c r="C2" s="1"><v>45658</v></c></row></sheetData></worksheet>`,
      ),
      "xl/worksheets/sheet2.xml": strToU8(`<worksheet ${NS}><sheetData><row r="2"><c r="B2" t="s"><v>4</v></c></row></sheetData></worksheet>`),
    }),
  );
}

test.describe("XLSX tools", () => {
  test("XLSX to CSV exports a sheet with dates, results and quoting", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/xlsx-to-csv/");
    await page.getByTestId("file-input").setInputFiles({ name: "orders.xlsx", mimeType: XLSX_MIME, buffer: workbook() });
    await expect(page.getByTestId("xl-sheet-select").locator("option")).toHaveText(["Orders (2 rows)", "Notes (2 rows)"]);
    await expect(page.getByTestId("xl-preview")).toContainText("Şükrü, Ltd.");
    const saved = await downloadResult(page, "orders-Orders.csv");
    expect(saved.name).toBe("orders-Orders.csv");
    expect(await readFile(saved.path, "utf8")).toBe('\ufeffCustomer,Total,Date\r\n"Şükrü, Ltd.",10.3,2025-01-01\r\n');
    await page.getByTestId("xl-bom").uncheck();
    await page.getByTestId("xl-serial").check();
    await page.getByTestId("xl-delimiter").selectOption(";");
    expect(await readFile((await downloadResult(page, "o.csv")).path, "utf8")).toBe("Customer;Total;Date\r\nŞükrü, Ltd.;10.3;45658\r\n");
    await page.getByTestId("xl-sheet-select").selectOption("1");
    expect(await readFile((await downloadResult(page, "n.csv")).path, "utf8")).toBe(';\r\n;"Remember ""milk"""\r\n');
    const zip = unzipSync(await readFile((await downloadResult(page, "all.zip", "xl-all")).path));
    expect(Object.keys(zip).sort()).toEqual(["Notes.csv", "Orders.csv"]);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("XLSX to CSV refuses other files", async ({ page }) => {
    await page.goto("/en/tools/xlsx-to-csv/");
    await page.getByTestId("file-input").setInputFiles({ name: "old.xlsx", mimeType: XLSX_MIME, buffer: Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(504)]) });
    await expect(page.getByTestId("xl-error")).toContainText("password-protected");
    await page.getByTestId("file-input").setInputFiles({ name: "x.xlsx", mimeType: XLSX_MIME, buffer: Buffer.from(zipSync({ "a.txt": strToU8("x") })) });
    await expect(page.getByTestId("xl-error")).toContainText("isn't an Excel workbook");
  });

  test("CSV to XLSX writes typed cells that read back exactly", async ({ page }) => {
    await page.goto("/en/tools/csv-to-xlsx/");
    await expect(page.getByTestId("download-link")).toBeDisabled();
    await page.getByTestId("text-input").fill('id;name;amount\n007;"Ayşe; Öz";12.50\n42;=SUM(A1);-3\n');
    await expect(page.getByTestId("xl-delimiter").locator("option").first()).toHaveText("Automatic: Semicolon (;)");
    await expect(page.getByTestId("xl-count")).toHaveText("3 rows × 3 columns");
    await expect(page.getByTestId("xl-preview")).toContainText("Ayşe; Öz");
    await page.getByTestId("xl-sheet").fill("Sales/2025");
    await page.getByTestId("xl-name").fill("sales");
    const saved = await downloadResult(page, "sales.xlsx");
    expect(saved.name).toBe("sales.xlsx");
    const files = unzipSync(await readFile(saved.path));
    const sheet = new TextDecoder().decode(files["xl/worksheets/sheet1.xml"]);
    expect(sheet).toContain('<c r="C2"><v>12.5</v></c>');
    expect(sheet).toContain('<c r="A3"><v>42</v></c>');
    expect(sheet).toMatch(/<c r="A2" t="s">/); // 007 stays text
    expect(sheet).toMatch(/<c r="B3" t="s">/); // formulas stay text
    expect(sheet).toContain('state="frozen"');
    expect(new TextDecoder().decode(files["xl/workbook.xml"])).toContain('<sheet name="Sales_2025"');
    // Decimal comma data.
    await page.getByTestId("text-input").fill("item;price\ntea;12,50\nbig;1.234,5\n");
    await page.getByTestId("xl-decimal-comma").check();
    const dc = new TextDecoder().decode(unzipSync(await readFile((await downloadResult(page, "dc.xlsx")).path))["xl/worksheets/sheet1.xml"]);
    expect(dc).toContain('<c r="B2"><v>12.5</v></c>');
    expect(dc).toMatch(/<c r="B3" t="s">/);
    await page.getByTestId("text-input").fill('id;name;amount\n007;"Ayşe; Öz";12.50\n42;=SUM(A1);-3\n');
    await page.getByTestId("xl-decimal-comma").uncheck();
    // Round trip through the XLSX to CSV tool.
    await page.goto("/en/tools/xlsx-to-csv/");
    await page.getByTestId("file-input").setInputFiles({ name: "sales.xlsx", mimeType: XLSX_MIME, buffer: await readFile(saved.path) });
    await page.getByTestId("xl-bom").uncheck();
    expect(await readFile((await downloadResult(page, "back.csv")).path, "utf8")).toBe('id,name,amount\r\n007,Ayşe; Öz,12.5\r\n42,=SUM(A1),-3\r\n');
  });
});
