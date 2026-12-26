import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { applyTint, ooxmlColor, styleKey, tidyStyle, tidyStyles } from "@/tools/office/cell-style";
import { readOds, writeOds } from "@/tools/office/ods";
import { readXlsx, writeXlsx, type Sheet } from "@/tools/office/xlsx";

const dec = new TextDecoder();

describe("cell styles", () => {
  it("tidies styles and grids, and keys equal styles alike", () => {
    expect(tidyStyle({ bold: true, color: undefined })).toEqual({ bold: true });
    expect(tidyStyle({})).toBeUndefined();
    expect(styleKey(undefined)).toBe("");
    expect(styleKey({ bold: true, fill: "FFFF00" })).toBe(styleKey({ fill: "FFFF00", bold: true }));
    expect(styleKey({ bold: true })).not.toBe(styleKey({ italic: true }));
    expect(tidyStyles([[undefined, { bold: true }, undefined], [], [undefined]])).toEqual([[undefined, { bold: true }]]);
    expect(tidyStyles([[undefined]])).toBeUndefined();
  });

  it("reads OOXML colours: ARGB, theme with tint, indexed and automatic", () => {
    const theme = ["000000", "FFFFFF", "44546A", "E7E6E6", "4472C4", "ED7D31"];
    expect(ooxmlColor({ rgb: "FFC00000" }, theme)).toBe("C00000");
    expect(ooxmlColor({ theme: "1" }, theme)).toBe("000000");
    expect(ooxmlColor({ theme: "0" }, theme)).toBe("FFFFFF");
    expect(ooxmlColor({ theme: "4" }, theme)).toBe("4472C4");
    // Excel's "Blue, Accent 1, Lighter 80%" and "White, Background 1, Darker 15%".
    expect(ooxmlColor({ theme: "4", tint: "0.79998168889431442" }, theme)).toBe("DAE3F3");
    expect(ooxmlColor({ theme: "0", tint: "-0.14999847407452621" }, theme)).toBe("D9D9D9");
    expect(ooxmlColor({ indexed: "10" }, theme)).toBe("FF0000");
    expect(ooxmlColor({ indexed: "64" }, theme)).toBeNull();
    expect(ooxmlColor({ auto: "1" }, theme)).toBeNull();
    expect(applyTint("808080", 0.5)).toBe("C0C0C0");
  });

  it("keeps formatting through XLSX, empty cells and date cells included", () => {
    const sheet: Sheet = {
      name: "S",
      rows: [
        ["Name", "When", ""],
        ["Tea", "2024-03-01", "4.5"],
      ],
      styles: [
        [{ bold: true, fill: "DDEBF7", align: "center" }, { bold: true, fill: "DDEBF7", align: "center" }, { fill: "FFFF00" }],
        [{ italic: true, underline: true, strike: true }, { color: "C00000" }, { align: "right", color: "1F4E79" }],
      ],
    };
    const bytes = writeXlsx([sheet], { numbers: true, header: false, dates: true });
    const styles = dec.decode(unzipSync(bytes)["xl/styles.xml"]!);
    expect(styles).toContain('<cellXfs count="10">');
    expect(styles).toContain('<alignment horizontal="center"/>');
    const back = readXlsx(bytes, { styles: true }).sheets[0]!;
    expect(back.rows).toEqual([
      ["Name", "When", ""],
      ["Tea", "2024-03-01", "4.5"],
    ]);
    expect(back.styles).toEqual(sheet.styles);
    // Without the option, nothing changes for other tools.
    expect(readXlsx(bytes).sheets[0]!.styles).toBeUndefined();
    // A workbook without formatting is written as before.
    const plain = dec.decode(unzipSync(writeXlsx([{ name: "S", rows: [["a"]] }], { numbers: true, header: true }))["xl/styles.xml"]!);
    expect(plain).toContain('<fonts count="2">');
    expect(plain).toContain('<cellXfs count="5">');
  });

  it("reads theme colours, formatted rows and columns from an Excel workbook", () => {
    const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    const file = zipSync({
      "[Content_Types].xml": strToU8("<Types/>"),
      "_rels/.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
      "xl/workbook.xml": strToU8(`<workbook ${NS}><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`),
      "xl/_rels/workbook.xml.rels": strToU8(
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/></Relationships>',
      ),
      "xl/theme/theme1.xml": strToU8(
        '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1></a:clrScheme></a:themeElements></a:theme>',
      ),
      "xl/styles.xml": strToU8(
        `<styleSheet ${NS}><fonts><font><sz val="11"/><color theme="1"/></font><font><b/><color theme="0"/></font><font><i/><color rgb="FFFF0000"/></font></fonts><fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor theme="4"/></patternFill></fill></fills><cellXfs><xf fontId="0" fillId="0"/><xf fontId="1" fillId="2"><alignment horizontal="centerContinuous"/></xf><xf fontId="2" fillId="0"/></cellXfs></styleSheet>`,
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        `<worksheet ${NS}><cols><col min="3" max="16384" style="2"/></cols><sheetData><row r="1"><c r="A1" s="1" t="inlineStr"><is><t>Head</t></is></c><c r="B1" s="1"/></row><row r="2" s="2" customFormat="1"><c r="A2" s="0"><v>1</v></c></row><row r="3"><c r="A3"><v>2</v></c><c r="C3"><v>3</v></c></row></sheetData></worksheet>`,
      ),
    });
    const sheet = readXlsx(file, { styles: true }).sheets[0]!;
    const head = { bold: true, color: "FFFFFF", fill: "4472C4", align: "center" };
    const red = { italic: true, color: "FF0000" };
    // Row 3 lists its cells without a format, and the formatted column's cell C3 has its own (none).
    expect(sheet.styles).toEqual([
      [head, head, red],
      [undefined, red, red],
    ]);
  });

  it("keeps formatting through ODS and reads LibreOffice's named styles and column defaults", () => {
    const sheet: Sheet = {
      name: "S",
      rows: [
        ["Name", "When"],
        ["Tea", "2024-03-01"],
      ],
      styles: [[{ bold: true, fill: "DDEBF7", align: "center" }, { bold: true }], [undefined, { color: "C00000", italic: true }], [{ fill: "FFFF00" }]],
    };
    const back = readOds(writeOds([sheet], { types: true, header: false }), { styles: true }).sheets[0]!;
    // Styles past the data (the third row) are left out when reading.
    expect(back.styles).toEqual([[{ bold: true, fill: "DDEBF7", align: "center" }, { bold: true }], [undefined, { color: "C00000", italic: true }]]);
    expect(readOds(writeOds([sheet], { types: true, header: false })).sheets[0]!.styles).toBeUndefined();

    const NS =
      'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"';
    const file = zipSync({
      mimetype: strToU8("application/vnd.oasis.opendocument.spreadsheet"),
      "styles.xml": strToU8(
        `<office:document-styles ${NS}><office:styles><style:style style:name="Default" style:family="table-cell"><style:paragraph-properties fo:text-align="start"/><style:table-cell-properties style:text-align-source="value-type"/></style:style><style:style style:name="Accent" style:family="table-cell" style:parent-style-name="Default"><style:text-properties fo:font-weight="bold" fo:color="#ffffff"/><style:table-cell-properties fo:background-color="#000000"/></style:style></office:styles></office:document-styles>`,
      ),
      "content.xml": strToU8(
        `<office:document-content ${NS}><office:automatic-styles><style:style style:name="ce1" style:family="table-cell" style:parent-style-name="Accent"><style:text-properties fo:font-weight="normal" fo:font-style="italic"/></style:style><style:style style:name="ce2" style:family="table-cell" style:parent-style-name="Default"><style:table-cell-properties style:text-align-source="fix" fo:background-color="transparent"/><style:paragraph-properties fo:text-align="end"/></style:style></office:automatic-styles><office:body><office:spreadsheet><table:table table:name="S"><table:table-column table:default-cell-style-name="Default"/><table:table-column table:number-columns-repeated="1023" table:default-cell-style-name="ce2"/><table:table-row><table:table-cell table:style-name="Accent" office:value-type="string"><text:p>A</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>B</text:p></table:table-cell><table:table-cell table:style-name="ce1" office:value-type="string"><text:p>C</text:p></table:table-cell><table:table-cell table:style-name="ce1"/></table:table-row><table:table-row table:number-rows-repeated="2"><table:table-cell office:value-type="float" office:value="1"><text:p>1</text:p></table:table-cell><table:table-cell table:style-name="Default" office:value-type="float" office:value="2"><text:p>2</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>`,
      ),
    });
    const read = readOds(file, { styles: true }).sheets[0]!;
    expect(read.rows).toEqual([
      ["A", "B", "C"],
      ["1", "2", ""],
      ["1", "2", ""],
    ]);
    // ce1 takes Accent's bold away; "Default" aligns by value type; the empty ce1 cell lies past the data.
    const right = { align: "right" };
    expect(read.styles).toEqual([
      [{ bold: true, color: "FFFFFF", fill: "000000" }, right, { italic: true, color: "FFFFFF", fill: "000000" }],
      [undefined, undefined, right],
      [undefined, undefined, right],
    ]);
  });
});
