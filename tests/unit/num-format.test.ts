import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { BUILTIN_FORMATS, changeDecimals, formatNumber } from "@/tools/office/num-format";
import { readOds, writeOds } from "@/tools/office/ods";
import { readXlsx, writeXlsx, type Sheet } from "@/tools/office/xlsx";

const f = (v: number, code: string) => formatNumber(v, code)?.text ?? null;

describe("number formats", () => {
  it("shows digits, decimals, thousands and scaling", () => {
    expect(f(4.5, "0.00")).toBe("4.50");
    expect(f(1.005, "0.00")).toBe("1.01");
    expect(f(-2.5, "0")).toBe("-3");
    expect(f(1234567.8, "#,##0")).toBe("1,234,568");
    expect(f(-1234.5, "#,##0.00")).toBe("-1,234.50");
    expect(f(0.4, "#,##0")).toBe("0");
    expect(f(0.4, "#,###")).toBe("");
    expect(f(7, "000")).toBe("007");
    expect(f(4.5, "#.##")).toBe("4.5");
    expect(f(4, "#.##")).toBe("4.");
    expect(f(4.5, "0.0?")).toBe("4.5 ");
    expect(f(1234567, '0.0,,"M"')).toBe("1.2M");
    expect(f(12345, "#,##0,")).toBe("12");
    expect(f(5551234, "000-0000")).toBe("555-1234");
    expect(f(-0.001, "0.00")).toBe("0.00");
  });

  it("shows percent, scientific notation, text, currency and colours", () => {
    expect(f(0.256, "0%")).toBe("26%");
    expect(f(0.256, "0.00%")).toBe("25.60%");
    expect(f(12345, "0.00E+00")).toBe("1.23E+04");
    expect(f(0.000123, "0.00E+00")).toBe("1.23E-04");
    expect(f(12345, "##0.0E+0")).toBe("12.3E+3");
    expect(f(0, "0.00E+00")).toBe("0.00E+00");
    expect(f(4.5, '"$"#,##0.00')).toBe("$4.50");
    expect(f(4.5, "[$€-407] #,##0.00")).toBe("€ 4.50");
    expect(f(4.5, '#,##0.00 "kg"')).toBe("4.50 kg");
    expect(f(4.5, "#,##0.00\\ \\€")).toBe("4.50 €");
    expect(formatNumber(-5, "#,##0;[Red]-#,##0")).toEqual({ text: "-5", color: "FF0000" });
    expect(formatNumber(5, "[Blue]0")).toEqual({ text: "5", color: "0000FF" });
  });

  it("uses the sections for negative numbers and zero, and Excel's built-in formats", () => {
    expect(f(-5, "#,##0_);(#,##0)")).toBe("(5)");
    expect(f(5, "#,##0_);(#,##0)")).toBe("5 ");
    expect(f(-1234.5, BUILTIN_FORMATS[8]!)).toBe("($1,234.50)");
    expect(f(4.5, BUILTIN_FORMATS[44]!)).toBe(" $4.50 ");
    expect(f(0, BUILTIN_FORMATS[44]!)).toBe(" $-   ");
    expect(f(-3, "0;;")).toBe("");
    expect(f(0, '0;-0;"zero"')).toBe("zero");
  });

  it("leaves General, text, fractions and conditions to the usual display", () => {
    expect(formatNumber(4.5, "General")).toBeNull();
    expect(formatNumber(4.5, "@")).toBeNull();
    expect(formatNumber(4.5, "# ?/?")).toBeNull();
    expect(formatNumber(150, '[>100]"big";"small"')).toBeNull();
    expect(formatNumber(1e22, "0")).toBeNull();
  });

  it("adds and removes decimal places", () => {
    expect(changeDecimals("General", 1)).toBe("0.0");
    expect(changeDecimals("0", 1)).toBe("0.0");
    expect(changeDecimals("#,##0.00", 1)).toBe("#,##0.000");
    expect(changeDecimals("#,##0.0", -1)).toBe("#,##0");
    expect(changeDecimals("0%", 1)).toBe("0.0%");
    expect(changeDecimals("0.00E+00", -1)).toBe("0.0E+00");
    expect(changeDecimals('"$"#,##0.00_);[Red]\\("$"#,##0.00\\)', -1)).toBe('"$"#,##0.0_);[Red]\\("$"#,##0.0\\)');
  });
});

describe("number formats in files", () => {
  const sheet: Sheet = {
    name: "S",
    rows: [["0.256", "1234.5", "-5", "12345", "2024-03-01", "15000"]],
    styles: [[{ numFmt: "0.00%" }, { numFmt: "#,##0.00", bold: true }, { numFmt: BUILTIN_FORMATS[8] }, { numFmt: "0.00E+00" }, { numFmt: "0.00" }, { numFmt: '#,##0,"K"' }]],
  };

  it("keeps them in XLSX, built-in ones by their id, a date given a number format too", () => {
    const bytes = writeXlsx([sheet], { numbers: true, header: false, dates: true });
    const styles = new TextDecoder().decode(unzipSync(bytes)["xl/styles.xml"]!);
    // Only the "K" format isn't one of Excel's own.
    expect(styles).toContain('<numFmts count="4">');
    expect(styles).toContain('<numFmt numFmtId="167" formatCode="#,##0,&quot;K&quot;"/>');
    expect(styles).toMatch(/<xf numFmtId="10" /);
    expect(styles).toMatch(/<xf numFmtId="11" /);
    expect(styles).toMatch(/<xf numFmtId="8" /);
    const back = readXlsx(bytes, { styles: true }).sheets[0]!;
    // A date shown as a number is a number, as in Excel.
    expect(back.rows[0]![4]).toBe("45352");
    expect(back.styles).toEqual([[{ numFmt: "0.00%" }, { numFmt: "#,##0.00", bold: true }, { numFmt: BUILTIN_FORMATS[8] }, { numFmt: "0.00E+00" }, { numFmt: "0.00" }, { numFmt: '#,##0,"K"' }]]);
  });

  it("keeps them in ODS as number styles, written and read back as equivalent codes", () => {
    const back = readOds(writeOds([sheet], { types: true, header: false }), { styles: true }).sheets[0]!;
    const codes = back.styles![0]!.map((st) => st?.numFmt);
    expect(codes).toEqual(["0.00%", "#,##0.00", '"$"#,##0.00" ";[Red]"($"#,##0.00")"', "0.00E+00", "0.00", '#,##0,"K"']);
    expect(back.styles![0]![1]!.bold).toBe(true);
    // Each shows its number as the original code does.
    sheet.styles![0]!.forEach((st, i) => {
      if (!codes[i]) return;
      const v = Number(sheet.rows[0]![i]);
      expect(formatNumber(v, codes[i]!)).toEqual(formatNumber(v, st!.numFmt!));
    });
  });

  it("reads LibreOffice's currency styles with a red negative section", () => {
    const NS =
      'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0"';
    const file = zipSync({
      mimetype: strToU8("application/vnd.oasis.opendocument.spreadsheet"),
      "content.xml": strToU8(
        `<office:document-content ${NS}><office:automatic-styles><number:currency-style style:name="N122P0" style:volatile="true"><number:number number:decimal-places="2" number:min-decimal-places="2" number:min-integer-digits="1" number:grouping="true"/><number:text> </number:text><number:currency-symbol>€</number:currency-symbol></number:currency-style><number:currency-style style:name="N122"><style:text-properties fo:color="#ff0000"/><number:text>-</number:text><number:number number:decimal-places="2" number:min-decimal-places="2" number:min-integer-digits="1" number:grouping="true"/><number:text> </number:text><number:currency-symbol>€</number:currency-symbol><style:map style:condition="value()&gt;=0" style:apply-style-name="N122P0"/></number:currency-style><number:number-style style:name="N0"><number:number number:min-integer-digits="1"/></number:number-style><style:style style:name="ce1" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="N122"/><style:style style:name="ce2" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="N0"/></office:automatic-styles><office:body><office:spreadsheet><table:table table:name="S"><table:table-row><table:table-cell table:style-name="ce1" office:value-type="currency" office:currency="EUR" office:value="-1234.5"><text:p>-1.234,50 €</text:p></table:table-cell><table:table-cell table:style-name="ce2" office:value-type="float" office:value="3"><text:p>3</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>`,
      ),
    });
    const read = readOds(file, { styles: true }).sheets[0]!;
    expect(read.styles).toEqual([[{ numFmt: '#,##0.00" ""€";[Red]"-"#,##0.00" ""€"' }]]);
    expect(formatNumber(-1234.5, read.styles![0]![0]!.numFmt!)).toEqual({ text: "-1,234.50 €", color: "FF0000" });
    expect(formatNumber(4, read.styles![0]![0]!.numFmt!)).toEqual({ text: "4.00 €" });
  });
});
