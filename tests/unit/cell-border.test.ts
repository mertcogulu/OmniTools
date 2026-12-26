import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { borderCss, borderValue, odfBorder, odfBorderValue, parseBorder, tidyBorder } from "@/tools/office/cell-border";
import { styleKey, tidyStyle } from "@/tools/office/cell-style";
import { readOds, writeOds } from "@/tools/office/ods";
import { readXlsx, writeXlsx, type Sheet } from "@/tools/office/xlsx";

describe("cell borders", () => {
  it("keeps a line style with an optional colour, black being automatic", () => {
    expect(parseBorder("medium 1F4E79")).toEqual({ style: "medium", color: "1F4E79" });
    expect(parseBorder("thin")).toEqual({ style: "thin" });
    expect(parseBorder("wavy")).toBeNull();
    expect(borderValue("thin", "000000")).toBe("thin");
    expect(borderValue("dashed", "FF0000")).toBe("dashed FF0000");
    expect(tidyBorder("thick zzz")).toBe("thick");
    expect(tidyBorder("none")).toBeUndefined();
    expect(tidyStyle({ borderTop: "thin", borderLeft: "bogus" })).toEqual({ borderTop: "thin" });
    expect(styleKey({ borderBottom: "double" })).not.toBe(styleKey({ borderTop: "double" }));
    expect(borderCss("mediumDashDot")).toEqual({ width: 2, css: "dashed" });
    expect(borderCss("double")).toEqual({ width: 3, css: "double" });
  });

  it("reads OpenDocument borders by width, style and colour, and writes them back", () => {
    expect(odfBorder("0.74pt solid #000000")).toBe("thin");
    expect(odfBorder("0.06pt solid #000000")).toBe("thin");
    expect(odfBorder("1.76pt solid #1f4e79")).toBe("medium 1F4E79");
    expect(odfBorder("0.88mm solid #ff0000")).toBe("thick FF0000");
    expect(odfBorder("#c00000 dashed 2pt")).toBe("mediumDashed C00000");
    expect(odfBorder("0.75pt dotted #000000")).toBe("dotted");
    expect(odfBorder("1.1pt double-thin #000000")).toBe("double");
    expect(odfBorder("0.75pt dash-dot-dot black")).toBe("dashDotDot");
    expect(odfBorder("thick solid")).toBe("thick");
    expect(odfBorder("none")).toBeNull();
    expect(odfBorder("")).toBeUndefined();
    expect(odfBorderValue("medium 1F4E79")).toBe("1.75pt solid #1f4e79");
    expect(odfBorderValue("dashDot")).toBe("0.75pt dashed #000000");
    for (const line of ["thin", "medium FF0000", "thick", "dashed", "mediumDashed", "dotted", "double 00B050"]) expect(odfBorder(odfBorderValue(line)!)).toBe(line);
  });
});

describe("cell borders in files", () => {
  const sheet: Sheet = {
    name: "S",
    rows: [["a", "b"], ["c", "d"]],
    styles: [
      [{ borderTop: "thin", borderLeft: "thin", borderBottom: "thin", borderRight: "thin" }, { borderBottom: "medium 1F4E79", bold: true }],
      [{ borderTop: "dashed FF0000", borderRight: "double" }],
    ],
  };

  it("keeps them in XLSX, one border per combination of edges", () => {
    const bytes = writeXlsx([sheet], { numbers: true, header: false });
    const styles = new TextDecoder().decode(unzipSync(bytes)["xl/styles.xml"]!);
    expect(styles).toContain('<borders count="4">');
    expect(styles).toContain('<border><left/><right/><top/><bottom style="medium"><color rgb="FF1F4E79"/></bottom><diagonal/></border>');
    expect(styles).toMatch(/borderId="2" xfId="0" applyFont="1" applyBorder="1"/);
    expect(readXlsx(bytes, { styles: true }).sheets[0]!.styles).toEqual(sheet.styles);
  });

  it("reads Excel's borders with theme and indexed colours, start and end edges", () => {
    const bytes = writeXlsx([{ name: "S", rows: [["x"]] }], { numbers: true, header: false });
    const files = unzipSync(bytes);
    const styles = new TextDecoder()
      .decode(files["xl/styles.xml"]!)
      .replace(
        /<borders count="1">.*<\/borders>/,
        '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><start style="thin"><color indexed="64"/></start><end style="hair"><color indexed="10"/></end><top style="thick"><color theme="1"/></top><bottom style="mediumDashDotDot"><color rgb="FF00B050"/></bottom><diagonal style="thin"/></border></borders>',
      )
      .replace('<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>', '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>');
    files["xl/styles.xml"] = strToU8(styles);
    const read = readXlsx(zipSync(files), { styles: true }).sheets[0]!;
    // Theme 1 is dk1, the text colour: here black, the automatic colour.
    expect(read.styles).toEqual([[{ borderLeft: "thin", borderRight: "hair FF0000", borderTop: "thick", borderBottom: "mediumDashDotDot 00B050" }]]);
  });

  it("keeps them in ODS, one fo:border when the four edges are the same", () => {
    const bytes = writeOds([sheet], { types: true, header: false });
    const content = new TextDecoder().decode(unzipSync(bytes)["content.xml"]!);
    expect(content).toContain('fo:border="0.75pt solid #000000"');
    expect(content).toContain('fo:border-bottom="1.75pt solid #1f4e79"');
    expect(readOds(bytes, { styles: true }).sheets[0]!.styles).toEqual(sheet.styles);
  });

  it("reads LibreOffice's borders, an edge's own over fo:border and none taking a line away", () => {
    const NS =
      'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"';
    const file = zipSync({
      mimetype: strToU8("application/vnd.oasis.opendocument.spreadsheet"),
      "content.xml": strToU8(
        `<office:document-content ${NS}><office:automatic-styles><style:style style:name="ce1" style:family="table-cell"><style:table-cell-properties fo:border="0.74pt solid #000000" fo:border-top="2.49pt solid #c00000"/></style:style><style:style style:name="ce2" style:family="table-cell" style:parent-style-name="ce1"><style:table-cell-properties fo:border-left="none"/></style:style></office:automatic-styles><office:body><office:spreadsheet><table:table table:name="S"><table:table-row><table:table-cell table:style-name="ce1" office:value-type="string"><text:p>a</text:p></table:table-cell><table:table-cell table:style-name="ce2" office:value-type="string"><text:p>b</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>`,
      ),
    });
    expect(readOds(file, { styles: true }).sheets[0]!.styles).toEqual([
      [
        { borderTop: "thick C00000", borderBottom: "thin", borderLeft: "thin", borderRight: "thin" },
        { borderTop: "thick C00000", borderBottom: "thin", borderRight: "thin" },
      ],
    ]);
  });
});
