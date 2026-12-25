import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { odfDuration, readOds, writeOds } from "@/tools/office/ods";
import { isoToSerial, isTimeOnlyFormat, readXlsx, serialToDuration, writeXlsx } from "@/tools/office/xlsx";

const NS =
  'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:calcext="urn:org:documentfoundation:names:experimental:calc:xmlns:calcext:1.0"';

/** Shaped like LibreOffice output: typed cells, formulas with cached values, huge repeated empty ranges. */
function libreOfficeOds() {
  const content = `<office:document-content ${NS}><office:body><office:spreadsheet>
<table:table table:name="Satışlar"><table:table-column table:number-columns-repeated="1024"/>
<table:table-header-rows><table:table-row><table:table-cell office:value-type="string"><text:p>Ürün</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>Adet</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>Tarih</text:p></table:table-cell><table:table-cell table:number-columns-repeated="1021"/></table:table-row></table:table-header-rows>
<table:table-row><table:table-cell office:value-type="string"><text:p>Elma<text:s text:c="2"/>kırmızı</text:p><text:p>
  ikinci   satır </text:p></table:table-cell><table:table-cell office:value-type="float" office:value="12.5"><text:p>12,50</text:p></table:table-cell><table:table-cell office:value-type="date" office:date-value="2024-03-01"><text:p>01.03.2024</text:p></table:table-cell><table:table-cell table:number-columns-repeated="1021"/></table:table-row>
<table:table-row table:number-rows-repeated="2"><table:table-cell office:value-type="percentage" office:value="0.25"><text:p>25%</text:p></table:table-cell><table:table-cell table:formula="of:=[.B2]*2" office:value-type="float" office:value="25" calcext:value-type="float"><text:p>25</text:p></table:table-cell><table:table-cell office:value-type="date" office:date-value="2024-03-01T14:30:00"><text:p>x</text:p></table:table-cell></table:table-row>
<table:table-row table:number-rows-repeated="3"><table:table-cell table:number-columns-repeated="1024"/></table:table-row>
<table:table-row><table:table-cell table:number-columns-repeated="2"/><table:table-cell office:value-type="time" office:time-value="PT26H05M09S"><text:p>26:05:09</text:p></table:table-cell><table:table-cell office:value-type="boolean" office:boolean-value="true"><text:p>DOĞRU</text:p></table:table-cell></table:table-row>
<table:table-row table:number-rows-repeated="1048570"><table:table-cell table:number-columns-repeated="1024"/></table:table-row>
</table:table>
<table:table table:name="Boş"><table:table-row><table:table-cell/></table:table-row></table:table>
<table:table table:name="Birleşik"><table:table-row><table:table-cell table:number-columns-spanned="2" office:value-type="string"><text:p>Başlık</text:p></table:table-cell><table:covered-table-cell/><table:table-cell office:value-type="currency" office:currency="TRY" office:value="1500"><text:p>₺1.500</text:p></table:table-cell></table:table-row></table:table>
</office:spreadsheet></office:body></office:document-content>`;
  return zipSync({ mimetype: [strToU8("application/vnd.oasis.opendocument.spreadsheet"), { level: 0 }], "content.xml": strToU8(content) });
}

describe("ODS reader", () => {
  it("reads typed values, repeats and merged cells without materialising empty ranges", () => {
    const book = readOds(libreOfficeOds());
    expect(book.sheets.map((s) => s.name)).toEqual(["Satışlar", "Boş", "Birleşik"]);
    expect(book.sheets[0]!.rows).toEqual([
      ["Ürün", "Adet", "Tarih", ""],
      ["Elma  kırmızı\nikinci satır", "12.5", "2024-03-01", ""],
      ["0.25", "25", "2024-03-01 14:30:00", ""],
      ["0.25", "25", "2024-03-01 14:30:00", ""],
      [],
      [],
      [],
      ["", "", "26:05:09", "TRUE"],
    ].map((r) => (r.length ? r : ["", "", "", ""])));
    expect(book.sheets[1]!.rows).toEqual([]);
    expect(book.sheets[2]!.rows).toEqual([["Başlık", "", "1500"]]);
    expect(odfDuration("PT0H5M0S")).toBe("00:05:00");
  });

  it("rejects text documents and encrypted files", () => {
    expect(() => readOds(zipSync({ mimetype: strToU8("application/vnd.oasis.opendocument.text"), "content.xml": strToU8("<x/>") }))).toThrow(/wrong_format/);
    expect(() => readOds(strToU8("nope"))).toThrow(/wrong_format/);
    expect(() => readOds(zipSync({ "META-INF/manifest.xml": strToU8("<manifest:encryption-data/>"), "content.xml": strToU8("x") }))).toThrow(/encrypted/);
  });
});

describe("ODS writer and XLSX conversion", () => {
  const sheets = [
    { name: "Data", rows: [["Name", "Qty", "When", "Ok"], ["Ayşe  Yılmaz", "007", "2024-02-29", "TRUE"], ["x", "-1.5e3", "2024-02-30", "FALSE"], ["", "42", "09:15:00", ""]] },
    { name: "Bad/Name?", rows: [["line1\nline2"]] },
  ];

  it("writes typed cells LibreOffice can read", () => {
    const bytes = writeOds(sheets, { types: true, header: true });
    const files = unzipSync(bytes);
    expect(Object.keys(files)[0]).toBe("mimetype");
    const content = strFromU8(files["content.xml"]!);
    expect(content).toContain('<table:table-cell table:style-name="ceH" office:value-type="string"><text:p>Qty</text:p></table:table-cell>');
    expect(content).toContain('office:value-type="string"><text:p>007</text:p>');
    expect(content).toContain('office:value-type="date" office:date-value="2024-02-29"');
    expect(content).toContain('office:value-type="string"><text:p>2024-02-30</text:p>');
    expect(content).toContain('office:value-type="float" office:value="-1500"');
    expect(content).toContain('office:value-type="time" office:time-value="PT09H15M00S"');
    expect(content).toContain('office:value-type="boolean" office:boolean-value="true"');
    expect(content).toContain('<text:p>Ayşe<text:s text:c="2"/>Yılmaz</text:p>');
    expect(content).toContain('table:name="Bad_Name_"');
    expect(content).toContain("<text:p>line1</text:p><text:p>line2</text:p>");
    const back = readOds(bytes);
    expect(back.sheets[0]!.rows).toEqual([
      ["Name", "Qty", "When", "Ok"],
      ["Ayşe  Yılmaz", "007", "2024-02-29", "TRUE"],
      ["x", "-1500", "2024-02-30", "FALSE"],
      ["", "42", "09:15:00", ""],
    ]);
  });

  it("converts ODS to XLSX and back with the same values and types", () => {
    const ods = readOds(libreOfficeOds());
    const xlsx = writeXlsx(ods.sheets, { numbers: true, header: true, dates: true, booleans: true });
    const sheet1 = strFromU8(unzipSync(xlsx)["xl/worksheets/sheet1.xml"]!);
    expect(sheet1).toContain('<c r="C2" s="2"><v>45352</v></c>');
    expect(sheet1).toContain('<c r="C3" s="3"><v>45352.6041666667</v></c>');
    expect(sheet1).toContain('<c r="C8" s="4"><v>1.0869097222</v>');
    expect(sheet1).toContain('<c r="D8" t="b"><v>1</v></c>');
    const back = readXlsx(xlsx);
    expect(back.sheets.map((s) => s.rows)).toEqual(ods.sheets.map((s) => s.rows));
    const again = readOds(writeOds(back.sheets, { types: true, header: true }));
    expect(again.sheets.map((s) => s.rows)).toEqual(ods.sheets.map((s) => s.rows));
  });

  it("reads time-only XLSX formats as durations", () => {
    expect(isTimeOnlyFormat("[hh]:mm:ss")).toBe(true);
    expect(isTimeOnlyFormat("h:mm AM/PM")).toBe(true);
    expect(isTimeOnlyFormat("mm:ss.0")).toBe(true);
    expect(isTimeOnlyFormat("yyyy-mm-dd hh:mm")).toBe(false);
    expect(isTimeOnlyFormat("mmm d")).toBe(false);
    expect(isTimeOnlyFormat("mm/yy")).toBe(false);
    expect(serialToDuration(1.5)).toBe("36:00:00");
  });

  it("maps ISO text to Excel serials", () => {
    expect(isoToSerial("1900-01-01")).toEqual({ serial: 1, style: 2 });
    expect(isoToSerial("1900-03-01")).toEqual({ serial: 61, style: 2 });
    expect(isoToSerial("2024-03-01 12:00")).toEqual({ serial: 45352.5, style: 3 });
    expect(isoToSerial("36:00:00")).toEqual({ serial: 1.5, style: 4 });
    expect(isoToSerial("2023-02-29")).toBeNull();
    expect(isoToSerial("1899-12-31")).toBeNull();
  });
});
