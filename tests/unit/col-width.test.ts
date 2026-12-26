import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { lengthToWidth, pxToWidth, roundWidth, tidyWidths, widthToLength, widthToPx } from "@/tools/office/col-width";
import { readOds, writeOds } from "@/tools/office/ods";
import { readXlsx, writeXlsx } from "@/tools/office/xlsx";

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const ODS_NS =
  'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"';

function xlsxWithCols(cols: string) {
  return zipSync({
    "[Content_Types].xml": strToU8("<Types/>"),
    "_rels/.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    "xl/workbook.xml": strToU8(`<workbook ${NS}><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    "xl/worksheets/sheet1.xml": strToU8(`<worksheet ${NS}><sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>a</t></is></c><c r="C1" t="inlineStr"><is><t>c</t></is></c></row></sheetData></worksheet>`),
  });
}

describe("column widths", () => {
  it("converts between Excel's unit, pixels and OpenDocument lengths", () => {
    expect(widthToPx(9.140625)).toBe(64);
    expect(pxToWidth(64)).toBe(9.140625);
    expect(roundWidth(300)).toBe(255);
    expect(roundWidth(-1)).toBe(0);
    expect(lengthToWidth("1in")).toBe(pxToWidth(96));
    expect(lengthToWidth("2.54cm")).toBe(pxToWidth(96));
    expect(lengthToWidth("72pt")).toBe(pxToWidth(96));
    expect(lengthToWidth("25.4mm")).toBe(pxToWidth(96));
    expect(lengthToWidth("1em")).toBeNull();
    expect(lengthToWidth(undefined)).toBeNull();
    expect(lengthToWidth(widthToLength(12))).toBeCloseTo(12, 1);
    expect(tidyWidths([0, undefined, 3, 0, 0])).toEqual([0, 0, 3]);
    expect(tidyWidths([0, 0])).toBeUndefined();
  });

  it("reads an XLSX sheet's column widths only when asked, cutting ranges to the edge a little past the data", () => {
    const file = xlsxWithCols('<cols><col min="1" max="1" width="20.5" customWidth="1"/><col min="3" max="16384" width="11.52"/><col min="2" max="2" width="0"/></cols>');
    expect(readXlsx(file).sheets[0]!.widths).toBeUndefined();
    const widths = readXlsx(file, { widths: true }).sheets[0]!.widths!;
    expect(widths.slice(0, 4)).toEqual([20.5, 0, 11.519531, 11.519531].map(roundWidth));
    expect(widths).toHaveLength(64);
    expect(readXlsx(xlsxWithCols(""), { widths: true }).sheets[0]!.widths).toBeUndefined();
  });

  it("writes set widths as they are and fits the other columns, in XLSX and ODS", () => {
    const sheet = { name: "S", rows: [["a", "a fairly long piece of text", "c"]], widths: [20, 0, 5.5] };
    const xlsx = readXlsx(writeXlsx([sheet], { numbers: true, header: false }), { widths: true }).sheets[0]!;
    expect(xlsx.widths).toEqual([20, 29, 5.5]);
    const ods = readOds(writeOds([sheet], { types: true, header: false }), { widths: true }).sheets[0]!;
    expect(ods.widths![0]).toBeCloseTo(20, 1);
    expect(ods.widths![2]).toBeCloseTo(5.5, 1);
    // Other tools' output is unchanged: no widths set, every column fitted.
    expect(readXlsx(writeXlsx([{ name: "S", rows: [["ab"]] }], { numbers: true, header: false }), { widths: true }).sheets[0]!.widths).toEqual([8]);
  });

  it("reads ODS column widths from their styles, through repeats and column groups", () => {
    const content = `<office:document-content ${ODS_NS}><office:automatic-styles>
<style:style style:name="co1" style:family="table-column"><style:table-column-properties style:column-width="1in"/></style:style>
<style:style style:name="co2" style:family="table-column"><style:table-column-properties style:column-width="2.54cm"/></style:style>
<style:style style:name="co3" style:family="table-column"><style:table-column-properties/></style:style>
</office:automatic-styles><office:body><office:spreadsheet><table:table table:name="T">
<table:table-header-columns><table:table-column table:style-name="co1"/></table:table-header-columns>
<table:table-column table:style-name="co3"/><table:table-column table:style-name="co2" table:number-columns-repeated="1020"/>
<table:table-row><table:table-cell office:value-type="string"><text:p>x</text:p></table:table-cell></table:table-row>
</table:table></office:spreadsheet></office:body></office:document-content>`;
    const file = zipSync({ mimetype: [strToU8("application/vnd.oasis.opendocument.spreadsheet"), { level: 0 }], "content.xml": strToU8(content) });
    expect(readOds(file).sheets[0]!.widths).toBeUndefined();
    const widths = readOds(file, { widths: true }).sheets[0]!.widths!;
    expect(widths.slice(0, 3)).toEqual([pxToWidth(96), 0, pxToWidth(96)]);
    expect(widths).toHaveLength(64);
  });
});
