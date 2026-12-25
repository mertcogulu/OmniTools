import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { asNumber, columnIndex, columnName, isDateFormat, numberText, readXlsx, serialToIso, sheetName, writeXlsx } from "@/tools/office/xlsx";

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

/** A workbook shaped like Excel's own output. */
function excelLike(date1904 = false) {
  const sheet1 = `<worksheet ${NS}><dimension ref="A1:F6"/><sheetData>
<row r="1" spans="1:6"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c><c r="F1" t="s"><v>5</v></c></row>
<row r="2"><c r="A2" t="s"><v>6</v></c><c r="B2"><v>1234.5</v></c><c r="C2" s="1"><v>45352</v></c><c r="D2" t="b"><v>1</v></c><c r="E2"><f>B2*2</f><v>2469</v></c><c r="F2" s="2"><v>45352.604166666664</v></c></row>
<row r="3"><c r="A3" t="inlineStr"><is><t>Inline &amp; text</t></is></c><c r="B3"><v>0.30000000000000004</v></c><c r="C3" s="3"><v>0.5</v></c><c r="D3" t="e"><v>#N/A</v></c><c r="E3" t="str"><f>A3&amp;"!"</f><v>Inline &amp; text!</v></c><c r="F3" s="4"><v>0.25</v></c></row>
<row r="5"><c r="C5" t="s"><v>7</v></c><c r="B5"><v>1E-7</v></c></row>
<row r="6"><c r="A6" s="1"/></row>
</sheetData><mergeCells count="1"><mergeCell ref="A5:B5"/></mergeCells></worksheet>`;
  return zipSync({
    "[Content_Types].xml": strToU8("<Types/>"),
    "_rels/.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    "xl/workbook.xml": strToU8(`<workbook ${NS}><workbookPr${date1904 ? ' date1904="1"' : ""}/><sheets><sheet name="Satışlar" sheetId="1" r:id="rId1"/><sheet name="Chart" sheetId="2" r:id="rId9"/><sheet name="Empty" sheetId="3" r:id="rId2"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="x/worksheet" Target="/xl/worksheets/sheet2.xml"/><Relationship Id="rId3" Type="x/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rId4" Type="x/styles" Target="styles.xml"/></Relationships>'),
    "xl/sharedStrings.xml": strToU8(
      `<sst ${NS} count="8" uniqueCount="8"><si><t>Name</t></si><si><t>Amount</t></si><si><t>Date</t></si><si><t>Paid</t></si><si><t>Double</t></si><si><t>When</t></si><si><r><rPr><b/></rPr><t>Çiğdem</t></r><r><t xml:space="preserve"> Öz</t></r><rPh sb="0" eb="1"><t>ふりがな</t></rPh></si><si><t>Line 1
Line 2</t></si></sst>`,
    ),
    "xl/styles.xml": strToU8(
      `<styleSheet ${NS}><numFmts count="3"><numFmt numFmtId="164" formatCode="[$-409]d\\-mmm\\-yyyy;@"/><numFmt numFmtId="165" formatCode="&quot;Day&quot; 0.00"/><numFmt numFmtId="166" formatCode="[h]:mm:ss"/></numFmts><cellXfs count="5"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="22"/><xf numFmtId="165"/><xf numFmtId="166"/></cellXfs></styleSheet>`,
    ),
    "xl/worksheets/sheet1.xml": strToU8(sheet1),
    "xl/worksheets/sheet2.xml": strToU8(`<worksheet ${NS}><sheetData/></worksheet>`),
  });
}

describe("XLSX helpers", () => {
  it("converts column names and serial dates", () => {
    expect(["A1", "Z9", "AA1", "XFD3"].map(columnIndex)).toEqual([0, 25, 26, 16383]);
    expect([0, 25, 26, 701, 16383].map(columnName)).toEqual(["A", "Z", "AA", "ZZ", "XFD"]);
    expect(serialToIso(1, false)).toBe("1900-01-01");
    expect(serialToIso(59, false)).toBe("1900-02-28");
    expect(serialToIso(61, false)).toBe("1900-03-01");
    expect(serialToIso(45352, false)).toBe("2024-03-01");
    expect(serialToIso(45352.75, false)).toBe("2024-03-01 18:00:00");
    expect(serialToIso(0.5, false)).toBe("12:00:00");
    expect(serialToIso(1, true)).toBe("1904-01-02");
    expect(serialToIso(43890, true)).toBe("2024-03-01");
  });

  it("recognises date formats", () => {
    for (const f of ["yyyy-mm-dd", "d/m/yy h:mm", "[$-409]d\\-mmm\\-yyyy;@", "[h]:mm:ss", "mmm yyyy", "hh:mm AM/PM"]) expect(isDateFormat(f), f).toBe(true);
    for (const f of ["0.00", '"Day" 0.00', "#,##0;[Red]-#,##0", "0%", "General", "0.00E+00", '"m"0']) expect(isDateFormat(f), f).toBe(false);
  });

  it("formats numbers like Excel and detects numeric text", () => {
    expect(["0.30000000000000004", "1234.5", "1E-7", "12345678901234567890", "-0.1", "100"].map(numberText)).toEqual(["0.3", "1234.5", "1e-7", "12345678901234600000", "-0.1", "100"]);
    expect(["12", "-3.5", "1e3", "0", "007", "1,5", "12345678901234567", " 1", "1.", "+1", "∞"].map(asNumber)).toEqual([12, -3.5, 1000, 0, null, null, null, null, null, null, null]);
  });

  it("makes valid, unique sheet names", () => {
    const used = new Set<string>();
    expect([sheetName("a/b:c*?[d]", used), sheetName("Sales", used), sheetName("sales", used), sheetName("", used), sheetName("x".repeat(40), used), sheetName("x".repeat(40), used)]).toEqual([
      "a_b_c___d_",
      "Sales",
      "sales_2",
      "Sheet",
      "x".repeat(31),
      `${"x".repeat(29)}_2`,
    ]);
  });
});

describe("XLSX reader", () => {
  it("reads shared and rich strings, numbers, dates, booleans, errors and formula results", () => {
    const book = readXlsx(excelLike());
    expect(book.sheets.map((s) => s.name)).toEqual(["Satışlar", "Empty"]);
    expect(book.sheets[0]!.rows).toEqual([
      ["Name", "Amount", "Date", "Paid", "Double", "When"],
      ["Çiğdem Öz", "1234.5", "2024-03-01", "TRUE", "2469", "2024-03-01 14:30:00"],
      ["Inline & text", "0.3", "0.5", "#N/A", "Inline & text!", "06:00:00"],
      ["", "", "", "", "", ""],
      ["", "1e-7", "Line 1\nLine 2", "", "", ""],
    ]);
    expect(book.sheets[1]!.rows).toEqual([]);
    expect(readXlsx(excelLike(), { dates: "serial" }).sheets[0]!.rows[1]![2]).toBe("45352");
    expect(readXlsx(excelLike(true)).sheets[0]!.rows[1]![2]).toBe("2028-03-02");
  });

  it("refuses other files and password-protected workbooks", () => {
    expect(() => readXlsx(strToU8("a,b"))).toThrow(/wrong_format/);
    expect(() => readXlsx(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]))).toThrow(/encrypted/);
    expect(() => readXlsx(zipSync({ "a.txt": strToU8("x") }))).toThrow(/wrong_format/);
  });
});

describe("XLSX writer", () => {
  const sheets = [
    { name: "Data", rows: [["Name", "Qty", "Code", "Note"], ["Ayşe <&>", "12", "007", " padded "], ["Bob", "-3.5", "12345678901234567", "=1+1"], ["", "1e3", "", "a\u0001b"]] },
    { name: "Data", rows: [["x"]] },
  ];

  it("writes typed cells, a bold frozen header and reads back the same text", () => {
    const bytes = writeXlsx(sheets, { numbers: true, header: true });
    const files = unzipSync(bytes);
    const s1 = new TextDecoder().decode(files["xl/worksheets/sheet1.xml"]);
    expect(s1).toContain('<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>');
    expect(s1).toContain('<c r="A1" s="1" t="s"><v>0</v></c>');
    expect(s1).toContain('<c r="B2"><v>12</v></c>');
    expect(s1).toContain('<c r="C2" t="s">');
    expect(s1).toContain('<c r="B4"><v>1000</v></c>');
    expect(new TextDecoder().decode(files["xl/workbook.xml"])).toContain('<sheet name="Data" sheetId="1" r:id="rId1"/><sheet name="Data_2" sheetId="2" r:id="rId2"/>');
    expect(new TextDecoder().decode(files["xl/sharedStrings.xml"])).toContain('<si><t xml:space="preserve"> padded </t></si>');
    const back = readXlsx(bytes);
    expect(back.sheets[0]!.rows).toEqual([
      ["Name", "Qty", "Code", "Note"],
      ["Ayşe <&>", "12", "007", " padded "],
      ["Bob", "-3.5", "12345678901234567", "=1+1"],
      ["", "1000", "", "ab"],
    ]);
    expect(back.sheets[1]).toEqual({ name: "Data_2", rows: [["x"]] });
  });

  it("keeps everything as text when asked, and is reproducible", () => {
    const bytes = writeXlsx(sheets, { numbers: false, header: false });
    const s1 = new TextDecoder().decode(unzipSync(bytes)["xl/worksheets/sheet1.xml"]);
    expect(s1).toContain('<c r="B2" t="s">');
    expect(s1).not.toContain("pane");
    expect(readXlsx(bytes).sheets[0]!.rows[3]![1]).toBe("1e3");
    expect(writeXlsx(sheets, { numbers: false, header: false })).toEqual(bytes);
  });
});
