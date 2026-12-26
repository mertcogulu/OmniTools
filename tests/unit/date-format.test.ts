import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { formatNumber, isDateCode, isPlainDateCode } from "@/tools/office/num-format";
import { readOds, writeOds } from "@/tools/office/ods";
import { readXlsx, writeXlsx, type Sheet } from "@/tools/office/xlsx";

const f = (v: number, code: string, locale?: string) => formatNumber(v, code, locale)?.text ?? null;
/** 1 March 2024 (a Friday), 14:30. */
const MAR1 = 45352;
const AT = MAR1 + 14.5 / 24;

describe("date and time formats", () => {
  it("shows years, months, days and weekdays", () => {
    expect(f(AT, "yyyy-mm-dd")).toBe("2024-03-01");
    expect(f(AT, "dd.mm.yyyy hh:mm")).toBe("01.03.2024 14:30");
    expect(f(AT, "m/d/yy")).toBe("3/1/24");
    expect(f(AT, "d mmmm yyyy")).toBe("1 March 2024");
    expect(f(AT, "ddd, mmm d")).toBe("Fri, Mar 1");
    expect(f(AT, "dddd")).toBe("Friday");
    expect(f(AT, "mmmmm")).toBe("M");
    expect(f(AT, 'd" de "mmmm')).toBe("1 de March");
    expect(f(AT, "[Red]yyyy")).toBe("2024");
    expect(formatNumber(AT, "[Red]yyyy")?.color).toBe("FF0000");
  });

  it("names months and days in the page's language, or the code's own", () => {
    expect(f(AT, "d mmmm yyyy, dddd", "tr")).toBe("1 Mart 2024, Cuma");
    expect(f(AT, "d mmmm yyyy", "ru")).toBe("1 март 2024");
    expect(f(AT, "[$-41F]d mmmm yyyy")).toBe("1 Mart 2024");
    expect(f(AT, "[$-409]mmmm", "tr")).toBe("March");
  });

  it("shows times, with AM/PM, seconds and their fractions, and elapsed time", () => {
    expect(f(AT, "h:mm AM/PM")).toBe("2:30 PM");
    expect(f(MAR1, "h:mm AM/PM")).toBe("12:00 AM");
    expect(f(0.5, "h:mm a/p")).toBe("12:00 p");
    expect(f(0.4375, "hh:mm")).toBe("10:30");
    // Rounded to the second, then cut: 10:30:59.6 is 10:31:00, and 10:30:45 shows 10:30.
    expect(f(0.4375 + 59.6 / 86400, "h:mm:ss")).toBe("10:31:00");
    expect(f(0.4375 + 45 / 86400, "h:mm")).toBe("10:30");
    expect(f(8.64 / 86400, "mm:ss.0")).toBe("00:08.6");
    expect(f(1.5, "[h]:mm:ss")).toBe("36:00:00");
    expect(f(1.5, "[mm]:ss")).toBe("2160:00");
    expect(f(0.75 + 1 / 86400, "[ss]")).toBe("64801");
    // m between hours and seconds is minutes; elsewhere a month.
    expect(f(AT, "yyyy-m-d h:m")).toBe("2024-3-1 14:30");
  });

  it("counts serials as Excel does, 29 February 1900 included", () => {
    expect(f(0, "yyyy-mm-dd")).toBe("1900-01-00");
    expect(f(1, "yyyy-mm-dd dddd")).toBe("1900-01-01 Sunday");
    expect(f(59, "yyyy-mm-dd")).toBe("1900-02-28");
    expect(f(60, "yyyy-mm-dd")).toBe("1900-02-29");
    expect(f(61, "yyyy-mm-dd dddd")).toBe("1900-03-01 Thursday");
    expect(f(2958465, "yyyy-mm-dd")).toBe("9999-12-31");
    expect(formatNumber(-1, "yyyy-mm-dd")).toBeNull();
    expect(formatNumber(2958466, "yyyy-mm-dd")).toBeNull();
  });

  it("tells date codes from number codes", () => {
    for (const code of ["yyyy-mm-dd", "h:mm", "[h]:mm:ss", "mmm", "dd/mm/yy;@", "[$-41F]d mmmm"]) expect(isDateCode(code)).toBe(true);
    for (const code of ["General", "0.00", "#,##0", "0.00E+00", '0.0,,"M"', '#,##0 "days"', "[$€-407] #,##0.00", "@"]) expect(isDateCode(code)).toBe(false);
    expect(isPlainDateCode("yyyy\\-mm\\-dd")).toBe(true);
    expect(isPlainDateCode("YYYY-MM-DD")).toBe(true);
    expect(isPlainDateCode("dd.mm.yyyy")).toBe(false);
  });
});

describe("date and time formats in files", () => {
  const sheet: Sheet = {
    name: "S",
    rows: [["2024-03-01", "2024-03-01 14:30:00", "36:00:00", "14:30:00", "45352", "2024-03-01"]],
    styles: [[{ numFmt: "d mmmm yyyy" }, { numFmt: "dd.mm.yyyy hh:mm", bold: true }, { numFmt: "[h]:mm" }, { numFmt: "h:mm AM/PM" }, { numFmt: "dd/mm/yyyy" }, { numFmt: "yyyy-mm-dd" }]],
  };

  it("keeps them in XLSX, built-in ones by their id", () => {
    const bytes = writeXlsx([sheet], { numbers: true, header: false, dates: true });
    const styles = new TextDecoder().decode(unzipSync(bytes)["xl/styles.xml"]!);
    expect(styles).toMatch(/<xf numFmtId="18" /);
    expect(styles).toContain('formatCode="d mmmm yyyy"');
    const back = readXlsx(bytes, { styles: true }).sheets[0]!;
    // A number with a date format is a date; year-month-day needs no format.
    expect(back.rows[0]).toEqual(["2024-03-01", "2024-03-01 14:30:00", "36:00:00", "14:30:00", "2024-03-01", "2024-03-01"]);
    expect(back.styles![0]!.map((st) => st?.numFmt)).toEqual(["d mmmm yyyy", "dd.mm.yyyy hh:mm", "[h]:mm", "h:mm AM/PM", "dd/mm/yyyy"]);
  });

  it("keeps them in ODS as date and time styles", () => {
    const bytes = writeOds([sheet], { types: true, header: false });
    const content = new TextDecoder().decode(unzipSync(bytes)["content.xml"]!);
    expect(content).toContain('<number:time-style style:name="NF3" number:truncate-on-overflow="false"><number:hours/><number:text>:</number:text><number:minutes number:style="long"/></number:time-style>');
    const back = readOds(bytes, { styles: true }).sheets[0]!;
    expect(back.rows[0]!.slice(0, 4)).toEqual(["2024-03-01", "2024-03-01 14:30:00", "36:00:00", "14:30:00"]);
    const codes = back.styles![0]!.map((st) => st?.numFmt);
    expect(codes).toEqual(["d mmmm yyyy", "dd.mm.yyyy hh:mm", "[h]:mm", "h:mm AM/PM", "dd/mm/yyyy"]);
    expect(back.styles![0]![1]!.bold).toBe(true);
  });

  it("reads LibreOffice's date styles", () => {
    const NS =
      'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0"';
    const file = zipSync({
      mimetype: strToU8("application/vnd.oasis.opendocument.spreadsheet"),
      "content.xml": strToU8(
        `<office:document-content ${NS}><office:automatic-styles><number:date-style style:name="N37" number:automatic-order="true"><number:day-of-week number:style="long"/><number:text>, </number:text><number:day/><number:text>. </number:text><number:month number:style="long" number:textual="true"/><number:text> </number:text><number:year number:style="long"/></number:date-style><number:date-style style:name="N38"><number:quarter/><number:text> </number:text><number:year/></number:date-style><style:style style:name="ce1" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="N37"/><style:style style:name="ce2" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="N38"/></office:automatic-styles><office:body><office:spreadsheet><table:table table:name="S"><table:table-row><table:table-cell table:style-name="ce1" office:value-type="date" office:date-value="2024-03-01"><text:p>Friday, 1. March 2024</text:p></table:table-cell><table:table-cell table:style-name="ce2" office:value-type="date" office:date-value="2024-03-01"><text:p>Q1 24</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>`,
      ),
    });
    const read = readOds(file, { styles: true }).sheets[0]!;
    expect(read.rows[0]).toEqual(["2024-03-01", "2024-03-01"]);
    // Quarters have no code: that cell shows year-month-day.
    expect(read.styles).toEqual([[{ numFmt: "dddd, d. mmmm yyyy" }]]);
    expect(f(MAR1, read.styles![0]![0]!.numFmt!)).toBe("Friday, 1. March 2024");
  });
});
