import { describe, expect, it } from "vitest";
import { readXlsx, writeXlsx } from "../../tools/office/xlsx";
import {
  addSheet,
  bookFromSheets,
  Calculator,
  deleteSheet,
  insertDelete,
  literalCell,
  pasteEdits,
  renameSheet,
  setCells,
  setStyles,
  setWidths,
  sheetSize,
  valueSheets,
  xlsxSheets,
  type EditBook,
} from "../../tools/office/sheet/model";

const sample = (): EditBook => ({
  sheets: [
    {
      name: "Sales",
      cells: [
        ["Item", "Qty", "Price", "Total"],
        ["Tea", "2", "3.5", "=B2*C2"],
        ["Coffee", "1", "4", "=B3*C3"],
        ["", "", "Sum", "=SUM(D2:D3)"],
      ],
    },
    { name: "Notes", cells: [["=Sales!D4*2"]] },
  ],
});

describe("spreadsheet model", () => {
  it("reads typed values the way the XLSX writer stores them", () => {
    expect(literalCell("12.5")).toBe(12.5);
    expect(literalCell("007")).toBe("007");
    expect(literalCell("2024-03-01")).toBe(45352);
    expect(literalCell("TRUE")).toBe(true);
    expect(literalCell("'123")).toBe("123");
    expect(literalCell("")).toBeNull();
  });

  it("calculates formulas across sheets and recalculates after edits", () => {
    const original = sample();
    const before = new Calculator(original);
    expect(before.display(0, 3, 3)).toBe("11");
    expect(before.display(1, 0, 0)).toBe("22");
    const book = setCells(original, 0, [{ row: 1, col: 1, raw: "4" }]);
    const calc = new Calculator(book);
    expect(calc.display(0, 3, 3)).toBe("18");
    expect(calc.display(1, 0, 0)).toBe("36");
    // The old version is untouched, and rows that didn't change are shared (cheap undo).
    expect(original.sheets[0]!.cells[1]![1]).toBe("2");
    expect(book.sheets[0]!.cells[0]).toBe(original.sheets[0]!.cells[0]);
    expect(book.sheets[1]).toBe(original.sheets[1]);
    expect(sheetSize(book.sheets[0]!)).toEqual({ rows: 4, cols: 4 });
  });

  it("keeps formulas pointing at the same cells when rows and columns move", () => {
    let book = insertDelete(sample(), 0, "row", 1, 1);
    expect(book.sheets[0]!.cells[2]![3]).toBe("=B3*C3");
    expect(book.sheets[0]!.cells[4]![3]).toBe("=SUM(D3:D4)");
    expect(book.sheets[1]!.cells[0]![0]).toBe("=Sales!D5*2");
    expect(new Calculator(book).display(1, 0, 0)).toBe("22");
    book = insertDelete(book, 0, "col", 1, -1);
    expect(book.sheets[0]!.cells[4]).toEqual(["", "Sum", "=SUM(C3:C4)"]);
    expect(book.sheets[0]!.cells[2]![2]).toBe("=#REF!*B3");
  });

  it("renames, adds and deletes sheets with their references", () => {
    let book = renameSheet(sample(), 0, "Q1 sales");
    expect(book.sheets[0]!.name).toBe("Q1 sales");
    expect(book.sheets[1]!.cells[0]![0]).toBe("='Q1 sales'!D4*2");
    expect(renameSheet(book, 1, "q1 SALES").sheets[1]!.name).toBe("q1 SALES_2");
    const added = addSheet(book, "Sheet");
    expect(added.book.sheets[2]!.name).toBe("Sheet3");
    book = deleteSheet(added.book, 0);
    expect(book.sheets.map((s) => s.name)).toEqual(["Notes", "Sheet3"]);
    expect(book.sheets[0]!.cells[0]![0]).toBe("=#REF!*2");
    expect(new Calculator(book).display(0, 0, 0)).toBe("#REF!");
  });

  it("moves relative references when pasting, but not after cutting", () => {
    expect(pasteEdits([["=A1+$B$1", "x"]], 0, 2, 5, 3, true)).toEqual([
      { row: 5, col: 3, raw: "=B6+$B$1" },
      { row: 5, col: 4, raw: "x" },
    ]);
    expect(pasteEdits([["=A1"]], 0, 0, 3, 3, false)).toEqual([{ row: 3, col: 3, raw: "=A1" }]);
  });

  it("reports circular references, syntax mistakes and long chains", () => {
    const loop: EditBook = { sheets: [{ name: "S", cells: [["=B1", "=A1", "=1+", "=A1+1"]] }] };
    const calc = new Calculator(loop);
    expect(calc.display(0, 0, 0)).toBe("#CIRC!");
    expect(calc.note(0, 0, 1)).toBe("circular");
    expect(calc.display(0, 0, 2)).toBe("#ERROR!");
    expect(calc.note(0, 0, 2)).toBe("syntax");
    const chain: EditBook = { sheets: [{ name: "S", cells: Array.from({ length: 5000 }, (_, r) => [r ? `=A${r}+1` : "1"]) }] };
    expect(new Calculator(chain).display(0, 4999, 0)).toBe("5000");
    const up: EditBook = { sheets: [{ name: "S", cells: Array.from({ length: 5000 }, (_, r) => [r < 4999 ? `=A${r + 2}+1` : "1"]) }] };
    expect(new Calculator(up).display(0, 0, 0)).toBe("5000");
  });

  it("round-trips formulas and their values through XLSX, keeping shared formulas and forced text", () => {
    const book = setCells(sample(), 0, [{ row: 5, col: 0, raw: "'0042" }]);
    const calc = new Calculator(book);
    const { sheets, cell } = xlsxSheets(book, calc);
    const bytes = writeXlsx(sheets, { numbers: true, dates: true, booleans: true, header: false, cell });
    const read = readXlsx(bytes, { formulas: true });
    expect(read.sheets[0]!.rows[3]).toEqual(["", "", "Sum", "11"]);
    expect(read.sheets[0]!.formulas![3]![3]).toBe("=SUM(D2:D3)");
    expect(read.sheets[0]!.rows[5]![0]).toBe("0042");
    expect(read.sheets[1]!.formulas![0]![0]).toBe("=Sales!D4*2");
    const back = bookFromSheets(read.sheets);
    expect(back.sheets[0]!.cells[1]![3]).toBe("=B2*C2");
    expect(new Calculator(back).display(1, 0, 0)).toBe("22");
    expect(valueSheets(book, calc)[0]!.rows[3]).toEqual(["", "", "Sum", "11"]);
  });

  it("expands shared formulas when reading XLSX and keeps values for unknown functions", async () => {
    const { zipSync, strToU8 } = await import("fflate");
    const sheet = `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
      <row r="1"><c r="A1"><v>1</v></c><c r="B1"><f t="shared" ref="B1:B3" si="0">A1*2</f><v>2</v></c><c r="C1" t="str"><f>XLOOKUP(1,A1:A3,A1:A3)</f><v>found</v></c></row>
      <row r="2"><c r="A2"><v>2</v></c><c r="B2"><f t="shared" si="0"/><v>4</v></c><c r="C2" t="s"><v>0</v></c></row>
      <row r="3"><c r="A3"><v>3</v></c><c r="B3"><f t="shared" si="0"/><v>6</v></c></row></sheetData></worksheet>`;
    const files = {
      "[Content_Types].xml": strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
      "_rels/.rels": strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
      "xl/workbook.xml": strToU8('<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      "xl/_rels/workbook.xml.rels": strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>'),
      "xl/sharedStrings.xml": strToU8('<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>=not a formula</t></si></sst>'),
      "xl/worksheets/sheet1.xml": strToU8(sheet),
    };
    const read = readXlsx(zipSync(files), { formulas: true });
    expect(read.sheets[0]!.formulas!.map((r) => r[1])).toEqual(["=A1*2", "=A2*2", "=A3*2"]);
    const book = bookFromSheets(read.sheets);
    expect(book.sheets[0]!.cells[1]![2]).toBe("'=not a formula");
    const calc = new Calculator(book);
    expect(calc.display(0, 0, 2)).toBe("found");
    expect(calc.note(0, 0, 2)).toEqual({ unknown: ["XLOOKUP"] });
    expect(calc.display(0, 1, 2)).toBe("=not a formula");
    expect(calc.display(0, 2, 1)).toBe("6");
    // Without the option the reader returns values only, as before.
    expect(readXlsx(zipSync(files)).sheets[0]!.formulas).toBeUndefined();
  });

  it("keeps column widths: set, moved with inserted and deleted columns, and saved", () => {
    let book: EditBook = { sheets: [{ name: "S", cells: [["a", "b", "c"]] }] };
    book = setWidths(book, 0, 1, 2, 20);
    expect(book.sheets[0]!.widths).toEqual([0, 20, 20]);
    expect(setWidths(book, 0, 1, 2, 20)).toBe(book);
    // A column inserted before them has the default width; deleting one moves the rest back.
    book = insertDelete(book, 0, "col", 0, 1);
    expect(book.sheets[0]!.widths).toEqual([0, 0, 20, 20]);
    book = insertDelete(book, 0, "col", 2, -1);
    expect(book.sheets[0]!.widths).toEqual([0, 0, 20]);
    expect(insertDelete(book, 0, "row", 0, 1).sheets[0]!.widths).toEqual([0, 0, 20]);
    // Back to the default: no widths are kept at all.
    expect(setWidths(book, 0, 0, 5, 0).sheets[0]).not.toHaveProperty("widths");
    const calc = new Calculator(book);
    expect(xlsxSheets(book, calc).sheets[0]!.widths).toEqual([0, 0, 20]);
    expect(valueSheets(book, calc)[0]!.widths).toEqual([0, 0, 20]);
    const back = readXlsx(writeXlsx(xlsxSheets(book, calc).sheets, { numbers: true, header: false }), { widths: true, formulas: true });
    expect(bookFromSheets(back.sheets).sheets[0]!.widths?.[2]).toBe(20);
  });

  it("formats cells, keeps the formatting with its cells when rows and columns move, and saves it", () => {
    let book: EditBook = { sheets: [{ name: "S", cells: [["Item", "Qty"], ["Tea", "2"]] }] };
    const bold = (s: object | undefined) => ({ ...s, bold: true as const });
    book = setStyles(book, 0, 0, 0, 0, 1, bold);
    expect(book.sheets[0]!.styles).toEqual([[{ bold: true }, { bold: true }]]);
    expect(setStyles(book, 0, 0, 0, 0, 1, bold)).toBe(book);
    book = setStyles(book, 0, 1, 1, 1, 1, () => ({ fill: "FFFF00", align: "center" }));
    // A row inserted above and a column inserted before move the formatting with its cells.
    book = insertDelete(book, 0, "row", 0, 1);
    book = insertDelete(book, 0, "col", 0, 1);
    expect(book.sheets[0]!.styles).toEqual([[], [undefined, { bold: true }, { bold: true }], [undefined, undefined, { fill: "FFFF00", align: "center" }]]);
    book = insertDelete(book, 0, "row", 0, -1);
    book = insertDelete(book, 0, "col", 1, -1);
    expect(book.sheets[0]!.styles).toEqual([[undefined, { bold: true }], [undefined, { fill: "FFFF00", align: "center" }]]);
    const calc = new Calculator(book);
    const back = readXlsx(writeXlsx(xlsxSheets(book, calc).sheets, { numbers: true, header: false }), { styles: true });
    expect(bookFromSheets(back.sheets).sheets[0]!.styles).toEqual(book.sheets[0]!.styles);
    expect(valueSheets(book, calc)[0]!.styles).toEqual(book.sheets[0]!.styles);
    // Clearing all formatting leaves none at all.
    expect(setStyles(book, 0, 0, 0, 5, 5, () => undefined).sheets[0]).not.toHaveProperty("styles");
  });
});
