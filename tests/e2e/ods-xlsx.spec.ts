import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"';
const S = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

function ods() {
  const cell = (attrs: string, text: string) => `<table:table-cell ${attrs}><text:p>${text}</text:p></table:table-cell>`;
  const content = `<office:document-content ${NS}><office:body><office:spreadsheet>
<table:table table:name="Budget"><table:table-row>${cell('office:value-type="string"', "Item")}${cell('office:value-type="string"', "Cost")}${cell('office:value-type="string"', "Due")}</table:table-row>
<table:table-row>${cell('office:value-type="string"', "Rent")}${cell('office:value-type="float" office:value="1200.5"', "1.200,50")}${cell('office:value-type="date" office:date-value="2025-01-31"', "31.01.2025")}</table:table-row>
<table:table-row table:number-rows-repeated="1048574"><table:table-cell table:number-columns-repeated="1024"/></table:table-row></table:table>
<table:table table:name="Notes"><table:table-row>${cell('office:value-type="boolean" office:boolean-value="false"', "FALSE")}</table:table-row></table:table>
</office:spreadsheet></office:body></office:document-content>`;
  return Buffer.from(zipSync({ mimetype: [strToU8("application/vnd.oasis.opendocument.spreadsheet"), { level: 0 }], "content.xml": strToU8(content) }));
}

function xlsx() {
  const rel = (id: string, type: string, target: string) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
  return Buffer.from(
    zipSync({
      "_rels/.rels": strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel("rId1", "officeDocument", "xl/workbook.xml")}</Relationships>`),
      "xl/workbook.xml": strToU8(`<workbook ${S}><sheets><sheet name="Q1" sheetId="1" r:id="rId1"/></sheets></workbook>`),
      "xl/_rels/workbook.xml.rels": strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel("rId1", "worksheet", "worksheets/sheet1.xml")}${rel("rId2", "styles", "styles.xml")}</Relationships>`),
      "xl/styles.xml": strToU8(`<styleSheet ${S}><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`),
      "xl/worksheets/sheet1.xml": strToU8(`<worksheet ${S}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Day</t></is></c><c r="B1" t="inlineStr"><is><t>Sales</t></is></c></row><row r="2"><c r="A2" s="1"><v>45658</v></c><c r="B2"><v>99.95</v></c></row></sheetData></worksheet>`),
    }),
  );
}

test.describe("XLSX and ODS conversion", () => {
  test("ODS to XLSX keeps every sheet and typed values", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/ods-to-xlsx/");
    await page.getByTestId("file-input").setInputFiles({ name: "budget.ods", mimeType: "application/vnd.oasis.opendocument.spreadsheet", buffer: ods() });
    await expect(page.getByTestId("ss-stats")).toHaveText("2 sheets · 7 filled cells");
    await expect(page.getByTestId("ss-size")).toHaveText("Budget: 2 rows × 3 columns");
    await expect(page.getByTestId("ss-preview")).toContainText("2025-01-31");
    await page.getByTestId("ss-sheet").selectOption("1");
    await expect(page.getByTestId("ss-size")).toHaveText("Notes: 1 rows × 1 columns");
    const saved = await downloadResult(page, "budget.xlsx");
    expect(saved.name).toBe("budget.xlsx");
    const files = unzipSync(new Uint8Array(await readFile(saved.path)));
    expect(strFromU8(files["xl/workbook.xml"]!)).toContain('<sheet name="Budget" sheetId="1" r:id="rId1"/><sheet name="Notes" sheetId="2" r:id="rId2"/>');
    const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]!);
    expect(sheet).toContain('<c r="B2"><v>1200.5</v></c>');
    expect(sheet).toContain('<c r="C2" s="2"><v>45688</v></c>');
    expect(strFromU8(files["xl/worksheets/sheet2.xml"]!)).toContain('<c r="A1" t="b"><v>0</v></c>');
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("XLSX to ODS writes typed cells, or text when asked", async ({ page }) => {
    await page.goto("/en/tools/xlsx-to-ods/");
    await page.getByTestId("file-input").setInputFiles({ name: "q1.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: xlsx() });
    await expect(page.getByTestId("ss-stats")).toHaveText("1 sheets · 4 filled cells");
    await page.getByTestId("ss-header").check();
    let saved = await downloadResult(page, "q1.ods");
    expect(saved.name).toBe("q1.ods");
    let files = unzipSync(new Uint8Array(await readFile(saved.path)));
    expect(Object.keys(files)[0]).toBe("mimetype");
    let content = strFromU8(files["content.xml"]!);
    expect(content).toContain('table:name="Q1"');
    expect(content).toContain('<table:table-cell table:style-name="ceH" office:value-type="string"><text:p>Day</text:p></table:table-cell>');
    expect(content).toContain('office:value-type="date" office:date-value="2025-01-01"');
    expect(content).toContain('office:value-type="float" office:value="99.95"');
    await page.getByTestId("ss-types").uncheck();
    saved = await downloadResult(page, "q1.ods");
    files = unzipSync(new Uint8Array(await readFile(saved.path)));
    content = strFromU8(files["content.xml"]!);
    expect(content).toContain('office:value-type="string"><text:p>99.95</text:p>');
    expect(content).not.toContain('office:value-type="float"');
  });

  test("explains files it can't read", async ({ page }) => {
    await page.goto("/en/tools/ods-to-xlsx/");
    await page.getByTestId("file-input").setInputFiles({ name: "q1.ods", mimeType: "application/zip", buffer: xlsx() });
    await expect(page.getByTestId("ss-error")).toHaveText("q1.ods isn't an ODS file.");
    await page.goto("/en/tools/xlsx-to-ods/");
    await page.getByTestId("file-input").setInputFiles({ name: "old.xls", mimeType: "application/vnd.ms-excel", buffer: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]) });
    await expect(page.getByTestId("ss-error")).toHaveText("old.xls is password-protected or an old binary Excel 97–2003 (.xls) file. Convert an .xls file with XLS to XLSX first.");
  });
});
