import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { growToMerges, mergeIndex, parseRangeRef, rangeRef, shiftMerges, tidyMerges, type MergedRange } from "@/tools/office/merges";
import { readOds, writeOds } from "@/tools/office/ods";
import { bookFromSheets, insertDelete, mergeCells, unmergeCells } from "@/tools/office/sheet/model";
import { readXlsx, writeXlsx, type Sheet } from "@/tools/office/xlsx";

const R = (ref: string) => parseRangeRef(ref)!;

describe("merged ranges", () => {
  it("reads and writes references", () => {
    expect(parseRangeRef("B2:D3")).toEqual({ top: 1, left: 1, bottom: 2, right: 3 });
    expect(parseRangeRef("$D$3:$B$2")).toEqual({ top: 1, left: 1, bottom: 2, right: 3 });
    expect(parseRangeRef("AA10:AB10")).toEqual({ top: 9, left: 26, bottom: 9, right: 27 });
    expect(parseRangeRef("A1:A1")).toBeNull();
    expect(parseRangeRef("A1")).toBeNull();
    expect(rangeRef({ top: 9, left: 26, bottom: 10, right: 701 })).toBe("AA10:ZZ11");
  });

  it("keeps ranges from files within the sheet, dropping overlaps", () => {
    expect(tidyMerges([R("A1:C1"), R("B1:B3"), R("D5:E6")], 1_000, 1_000)).toEqual([R("A1:C1"), R("D5:E6")]);
    expect(tidyMerges([R("A9:B12")], 10, 1_000)).toEqual([R("A9:B10")]);
    expect(tidyMerges([R("A11:B12")], 10, 1_000)).toBeUndefined();
  });

  it("finds a cell's range, and grows a box over the ranges it touches", () => {
    const merges = [R("B2:C3"), R("C5:D200"), R("A100:A101")];
    const at = mergeIndex(merges);
    expect(at(2, 2)).toEqual(R("B2:C3"));
    expect(at(150, 3)).toEqual(R("C5:D200"));
    expect(at(150, 4)).toBeUndefined();
    expect(at(0, 0)).toBeUndefined();
    // B3:C5 touches B2:C3 above and C5:D200 below; growing to D200 doesn't reach A100:A101.
    expect(growToMerges({ top: 2, left: 1, bottom: 4, right: 2 }, merges)).toEqual({ top: 1, left: 1, bottom: 199, right: 3 });
    // A box that grows into a range then touches the next one.
    expect(growToMerges({ top: 98, left: 0, bottom: 98, right: 1 }, [R("B99:B100"), R("A100:A101")])).toEqual({ top: 98, left: 0, bottom: 100, right: 1 });
    expect(growToMerges({ top: 0, left: 0, bottom: 0, right: 0 }, merges)).toEqual({ top: 0, left: 0, bottom: 0, right: 0 });
  });

  it("moves with inserted and deleted rows and columns, as Excel does", () => {
    const merges: MergedRange[] = [R("B2:C3"), R("A5:A7")];
    expect(shiftMerges(merges, "row", 0, 2)).toEqual([R("B4:C5"), R("A7:A9")]);
    // Inserted inside: the range grows.
    expect(shiftMerges(merges, "row", 2, 1)).toEqual([R("B2:C4"), R("A6:A8")]);
    expect(shiftMerges(merges, "col", 1, 1)).toEqual([R("C2:D3"), R("A5:A7")]);
    // Deleted: shrinks, goes when one cell is left, or goes with its lines.
    expect(shiftMerges(merges, "row", 5, -1)).toEqual([R("B2:C3"), R("A5:A6")]);
    expect(shiftMerges(merges, "row", 4, -2)).toEqual([R("B2:C3")]);
    expect(shiftMerges(merges, "col", 2, -1)).toEqual([R("B2:B3"), R("A5:A7")]);
    expect(shiftMerges(merges, "row", 0, -4)).toEqual([R("A1:A3")]);
    expect(shiftMerges([R("B2:C2")], "col", 2, -1)).toBeUndefined();
  });
});

describe("merging in the editor's model", () => {
  const book = () => bookFromSheets([{ name: "S", rows: [["a", "b", "c"], ["d", "e", "f"], ["g", "h", "i"]] }]);

  it("keeps the top-left value, centred, clears the rest, and takes in ranges it touches", () => {
    const merged = mergeCells(book(), 0, { top: 0, left: 0, bottom: 1, right: 1 });
    expect(merged.sheets[0]!.cells).toEqual([["a", "", "c"], ["", "", "f"], ["g", "h", "i"]]);
    expect(merged.sheets[0]!.merges).toEqual([R("A1:B2")]);
    expect(merged.sheets[0]!.styles).toEqual([[{ align: "center" }]]);
    const bigger = mergeCells(merged, 0, { top: 1, left: 1, bottom: 2, right: 2 });
    expect(bigger.sheets[0]!.merges).toEqual([R("A1:C3")]);
    expect(bigger.sheets[0]!.cells).toEqual([["a", "", ""], ["", "", ""], ["", "", ""]]);
    expect(mergeCells(book(), 0, { top: 1, left: 1, bottom: 1, right: 1 })).toEqual(book());
  });

  it("unmerges what a box touches, and moves ranges with inserted rows", () => {
    const merged = mergeCells(mergeCells(book(), 0, R("A1:B1")), 0, R("A3:C3"));
    const split = unmergeCells(merged, 0, { top: 0, left: 1, bottom: 0, right: 1 });
    expect(split.sheets[0]!.merges).toEqual([R("A3:C3")]);
    expect(unmergeCells(split, 0, R("A2:C2"))).toBe(split);
    expect(unmergeCells(split, 0, R("C3:C4")).sheets[0]!.merges).toBeUndefined();
    expect(insertDelete(merged, 0, "row", 0, 1).sheets[0]!.merges).toEqual([R("A2:B2"), R("A4:C4")]);
    expect(insertDelete(merged, 0, "col", 1, -1).sheets[0]!.merges).toEqual([R("A3:B3")]);
  });
});

describe("merged cells in files", () => {
  const sheet: Sheet = { name: "S", rows: [["Title", "", ""], ["a", "b", "c"], ["x", "", "y"]], merges: [R("A1:C1"), R("A3:B4")] };

  it("keeps them in XLSX", () => {
    const bytes = writeXlsx([sheet], { numbers: true, header: false });
    const xml = new TextDecoder().decode(unzipSync(bytes)["xl/worksheets/sheet1.xml"]!);
    expect(xml).toContain('</sheetData><mergeCells count="2"><mergeCell ref="A1:C1"/><mergeCell ref="A3:B4"/></mergeCells></worksheet>');
    expect(readXlsx(bytes, { merges: true }).sheets[0]!.merges).toEqual(sheet.merges);
    expect(readXlsx(bytes).sheets[0]!.merges).toBeUndefined();
  });

  it("keeps them in ODS as spanning and covered cells", () => {
    const bytes = writeOds([sheet], { types: true, header: false });
    const xml = new TextDecoder().decode(unzipSync(bytes)["content.xml"]!);
    expect(xml).toContain('<table:table-row><table:table-cell table:number-columns-spanned="3" table:number-rows-spanned="1" office:value-type="string"><text:p>Title</text:p></table:table-cell><table:covered-table-cell table:number-columns-repeated="2"/></table:table-row>');
    expect(xml).toContain('<table:table-row><table:covered-table-cell table:number-columns-repeated="2"/></table:table-row>');
    const back = readOds(bytes, { merges: true }).sheets[0]!;
    expect(back.merges).toEqual(sheet.merges);
    expect(back.rows).toEqual([["Title", "", ""], ["a", "b", "c"], ["x", "", "y"]]);
  });

  it("reads LibreOffice's merged cells, with repeated covered cells", () => {
    const NS =
      'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"';
    const file = zipSync({
      mimetype: strToU8("application/vnd.oasis.opendocument.spreadsheet"),
      "content.xml": strToU8(
        `<office:document-content ${NS}><office:body><office:spreadsheet><table:table table:name="S"><table:table-row><table:table-cell table:number-columns-repeated="2"/><table:table-cell table:number-columns-spanned="2" table:number-rows-spanned="2" office:value-type="string"><text:p>T</text:p></table:table-cell><table:covered-table-cell/><table:table-cell office:value-type="float" office:value="5"><text:p>5</text:p></table:table-cell></table:table-row><table:table-row><table:table-cell table:number-columns-repeated="2"/><table:covered-table-cell table:number-columns-repeated="2"/><table:table-cell office:value-type="float" office:value="6"><text:p>6</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>`,
      ),
    });
    const read = readOds(file, { merges: true }).sheets[0]!;
    expect(read.rows).toEqual([["", "", "T", "", "5"], ["", "", "", "", "6"]]);
    expect(read.merges).toEqual([R("C1:D2")]);
  });
});
