import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { readXlsx } from "@/tools/office/xlsx";
import { extractLayoutPage } from "@/tools/pdf/convert/layout-extract";
import { detectDecimal, extractTables, plainNumber, type TableOptions } from "@/tools/pdf/convert/tables";
import { tablesToXlsx } from "@/tools/pdf/convert/pdf-to-excel";

async function tables(bytes: Uint8Array, o: Partial<TableOptions> = {}) {
  const doc = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) pages.push((await extractLayoutPage(await doc.getPage(i), OPS)).layout);
  return extractTables(pages, { mode: "tables", dropRepeated: true, decimal: "auto", ...o });
}

/** Draws a row of cells: left-aligned at `x`, or right-aligned when the x is negative (its right edge). */
function row(page: PDFPage, font: PDFFont, top: number, cells: [number, string][], size = 10) {
  for (const [x, s] of cells) {
    const w = font.widthOfTextAtSize(s, size);
    page.drawText(s, { x: x < 0 ? -x - w : x, y: page.getHeight() - top, size, font });
  }
}

async function invoice() {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([595, 842]);
  page.drawText("Invoice 2024-117", { x: 60, y: 842 - 70, size: 20, font: bold });
  page.drawText("Thank you for your order. Payment is due within thirty days of the invoice date.", { x: 60, y: 842 - 100, size: 10, font: regular });
  row(page, bold, 140, [[60, "Item"], [250, "Description"], [-430, "Qty"], [-530, "Amount"]]);
  row(page, regular, 158, [[60, "A-100"], [250, "Garden hose"], [-430, "2"], [-530, "1,250.00"]]);
  row(page, regular, 176, [[60, "B-220"], [250, "Watering can with a long"], [-430, "1"], [-530, "(35.50)"]]);
  row(page, regular, 188, [[250, "brass spout"]]);
  row(page, regular, 206, [[60, "C-007"], [250, "Seeds"], [-430, "12"], [-530, "8.75"]]);
  row(page, bold, 230, [[250, "Total"], [-530, "1,223.25"]]);
  page.drawText("Questions? Write to the address on our website and quote the invoice number.", { x: 60, y: 842 - 280, size: 10, font: regular });
  return doc.save();
}

describe("PDF to Excel table finding", () => {
  it("finds one table, joins a wrapped cell and reads numbers", async () => {
    const r = await tables(await invoice());
    expect(r.tables).toHaveLength(1);
    expect(r.tables[0]!.rows).toEqual([
      ["Item", "Description", "Qty", "Amount"],
      ["A-100", "Garden hose", "2", "1250.00"],
      ["B-220", "Watering can with a long brass spout", "1", "-35.50"],
      ["C-007", "Seeds", "12", "8.75"],
      ["", "Total", "", "1223.25"],
    ]);
    expect(r.stats).toMatchObject({ pages: 1, tables: 1, rows: 5, decimal: "." });
  });

  it("puts every line on the sheet in 'all' mode", async () => {
    const r = await tables(await invoice(), { mode: "all" });
    expect(r.tables).toHaveLength(1);
    const rows = r.tables[0]!.rows;
    expect(rows[0]![0]).toBe("Invoice 2024-117");
    expect(rows.find((x) => x.includes("Garden hose"))).toEqual(["A-100", "Garden hose", "2", "1250.00"]);
    expect(rows[rows.length - 1]![0]).toMatch(/^Questions\?/);
  });

  it("reads decimal commas, keeps tables apart across pages and drops footers", async () => {
    const doc = await PDFDocument.create();
    const f = await doc.embedFont(StandardFonts.Helvetica);
    for (let p = 0; p < 2; p++) {
      const page = doc.addPage([595, 842]);
      row(page, f, 60, [[60, "Kontoauszug"]]);
      row(page, f, 100, [[60, "Datum"], [200, "Text"], [-500, "Betrag"]]);
      row(page, f, 118, [[60, `0${p + 1}.03.2024`], [200, "Miete"], [-500, "-1.200,00"]]);
      row(page, f, 136, [[60, `1${p + 1}.03.2024`], [200, "Gehalt"], [-500, "3.456,78"]]);
      row(page, f, 154, [[60, `2${p + 1}.03.2024`], [200, "Kaffee"], [-500, "4,50-"]]);
      row(page, f, 810, [[280, `Seite ${p + 1}`]]);
    }
    const r = await tables(await doc.save());
    expect(r.stats.decimal).toBe(",");
    expect(r.tables.map((t) => t.page)).toEqual([0, 1]);
    expect(r.tables[1]!.rows).toEqual([
      ["Datum", "Text", "Betrag"],
      ["02.03.2024", "Miete", "-1200.00"],
      ["12.03.2024", "Gehalt", "3456.78"],
      ["22.03.2024", "Kaffee", "-4.50"],
    ]);
    expect(r.stats.removedLines).toBe(4);
  });

  it("doesn't call two columns of running text a table", async () => {
    const doc = await PDFDocument.create();
    const f = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([595, 842]);
    const left = ["The first column of this article talks about the weather in", "spring, when the rain is frequent and the gardens begin to", "grow again after a long and rather cold winter season."];
    const right = ["The second column continues with notes on planting beans", "and peas, which like cool soil and should be sown early in", "the year, before the warm days of late spring arrive."];
    left.forEach((s, i) => row(page, f, 100 + i * 13, [[50, s]]));
    right.forEach((s, i) => row(page, f, 100 + i * 13, [[310, s]]));
    expect((await tables(await doc.save())).tables).toEqual([]);
  });

  it("splits cells padded with spaces inside one text piece", async () => {
    const doc = await PDFDocument.create();
    const f = await doc.embedFont(StandardFonts.Courier);
    const page = doc.addPage([595, 842]);
    ["NAME      CITY       SCORE", "Ada       London        98", "Linus     Helsinki      87"].forEach((s, i) => row(page, f, 100 + i * 14, [[60, s]]));
    const r = await tables(await doc.save());
    expect(r.tables[0]!.rows).toEqual([
      ["NAME", "CITY", "SCORE"],
      ["Ada", "London", "98"],
      ["Linus", "Helsinki", "87"],
    ]);
  });

  it("writes one sheet per table or one sheet in all, with numbers as numbers", async () => {
    const r = await tables(await invoice());
    const book = readXlsx(tablesToXlsx(r.tables, { sheets: "page", pageLabel: "Page {n}" }));
    expect(book.sheets.map((s) => s.name)).toEqual(["Page 1"]);
    expect(book.sheets[0]!.rows[1]).toEqual(["A-100", "Garden hose", "2", "1250"]);
    const one = readXlsx(tablesToXlsx([...r.tables, { page: 2, rows: [["x", "1"]] }], { sheets: "one", pageLabel: "Page {n}" }));
    expect(one.sheets).toHaveLength(1);
    expect(one.sheets[0]!.rows.slice(-2)).toEqual([["", "", "", ""], ["x", "1", "", ""]]);
  });
});

describe("numbers in PDF tables", () => {
  it("turns written numbers into plain ones and leaves other text", () => {
    expect(plainNumber("1,234.50", ".")).toBe("1234.50");
    expect(plainNumber("1.234,50", ",")).toBe("1234.50");
    expect(plainNumber("1 234 567", ".")).toBe("1234567");
    expect(plainNumber("1\u202f234,5", ",")).toBe("1234.5");
    expect(plainNumber("1'234.5", ".")).toBe("1234.5");
    expect(plainNumber("(12.00)", ".")).toBe("-12.00");
    expect(plainNumber("12-", ".")).toBe("-12");
    expect(plainNumber("\u22125", ".")).toBe("-5");
    expect(plainNumber("+7", ".")).toBe("7");
    expect(plainNumber("0", ".")).toBe("0");
    expect(plainNumber("0.5", ".")).toBe("0.5");
    for (const s of ["007", "12%", "$5", "1,23,456", "01.02.2024", "2024-03-01", "1.234", "abc", "1234567890123456"]) expect(plainNumber(s, s === "1.234" ? "," : "."), s).toBe(s === "1.234" ? "1234" : null);
  });

  it("picks the decimal mark most numbers use", () => {
    expect(detectDecimal(["1,234.00", "5.50", "Total"])).toBe(".");
    expect(detectDecimal(["1.234,00", "5,50", "(3,20)"])).toBe(",");
    expect(detectDecimal(["12", "Name"])).toBe(".");
  });
});
