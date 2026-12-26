import { describe, expect, it } from "vitest";
import type { PptxTable } from "@/tools/office/pptx-writer";
import { anchorOf, deleteColumn, deleteRow, fillCell, insertColumn, insertRow, mergeCells, splitCell, tableAt } from "@/tools/office/slides/table-edit";

const p = (text: string) => [{ runs: [{ text, size: 18 }] }];
/** The grid as text: "·" for a covered cell, ">n" for a column span, "vn" for a row span. */
const grid = (t: PptxTable) => t.rows.map((r) => r.cells.map((c) => (c.merged ? "·" : `${c.paragraphs[0]?.runs[0]?.text ?? "_"}${c.span ? `>${c.span}` : ""}${c.rowSpan ? `v${c.rowSpan}` : ""}`)).join(" "));

// A spans two columns of row 0; B spans rows 0 and 1 of column 2.
const T: PptxTable = {
  type: "table",
  x: 0,
  y: 0,
  w: 300,
  h: 300,
  columns: [100, 100, 100],
  rows: [
    { height: 100, cells: [{ paragraphs: p("A"), span: 2, fill: "FF0000" }, { paragraphs: [], merged: true }, { paragraphs: p("B"), rowSpan: 2 }] },
    { height: 100, cells: [{ paragraphs: p("C") }, { paragraphs: p("D"), fill: "00FF00", anchor: "ctr" }, { paragraphs: [], merged: true }] },
    { height: 100, cells: [{ paragraphs: p("E") }, { paragraphs: p("F") }, { paragraphs: p("G") }] },
  ],
};

describe("table edits", () => {
  it("makes an empty bordered table centred on a point", () => {
    const t = tableAt(1000, 2000, 2, 4, 800);
    expect([t.x, t.y, t.w, t.columns, t.rows.length, t.rows[0]!.cells.length, t.border]).toEqual([600, 2000 - t.h / 2, 800, [200, 200, 200, 200], 2, 4, { color: "000000", width: 12_700 }]);
    expect(grid(t)).toEqual(["_ _ _ _", "_ _ _ _"]);
  });

  it("finds the cell covering a grid position", () => {
    expect([anchorOf(T, 0, 1), anchorOf(T, 1, 2), anchorOf(T, 2, 2), anchorOf(T, 1, 1)]).toEqual([
      { row: 0, col: 0 },
      { row: 0, col: 2 },
      { row: 2, col: 2 },
      { row: 1, col: 1 },
    ]);
  });

  it("adds rows, growing cells that span across them and copying the row's look", () => {
    const mid = insertRow(T, 1);
    expect(grid(mid)).toEqual(["A>2 · Bv3", "_ _ ·", "C D ·", "E F G"]);
    expect(mid.rows[1]!.cells[0]).toEqual({ paragraphs: [], fill: "FF0000" });
    expect([mid.h, mid.rows[1]!.height]).toEqual([400, 100]);
    expect(grid(insertRow(T, 0))).toEqual(["_ _ _", "A>2 · Bv2", "C D ·", "E F G"]);
    expect(grid(insertRow(T, 3))).toEqual(["A>2 · Bv2", "C D ·", "E F G", "_ _ _"]);
    expect(insertRow(T, 2).rows[2]!.cells[1]).toEqual({ paragraphs: [], fill: "00FF00", anchor: "ctr" });
    // The original is unchanged.
    expect(grid(T)).toEqual(["A>2 · Bv2", "C D ·", "E F G"]);
  });

  it("removes rows, shrinking spans and moving a spanning cell's text down", () => {
    expect(grid(deleteRow(T, 0))).toEqual(["C D B", "E F G"]);
    expect(grid(deleteRow(T, 1))).toEqual(["A>2 · B", "E F G"]);
    expect(deleteRow(T, 2).h).toBe(200);
    const one = deleteRow(deleteRow(T, 0), 0);
    expect(deleteRow(one, 0)).toBe(one);
  });

  it("adds columns, growing cells that span across them, and widens the table", () => {
    const mid = insertColumn(T, 1);
    expect(grid(mid)).toEqual(["A>3 · · Bv2", "C _ D ·", "E _ F G"]);
    expect([mid.w, mid.columns]).toEqual([400, [100, 100, 100, 100]]);
    expect(grid(insertColumn(T, 0))).toEqual(["_ A>2 · Bv2", "_ C D ·", "_ E F G"]);
    expect(grid(insertColumn(T, 3))).toEqual(["A>2 · Bv2 _", "C D · _", "E F G _"]);
  });

  it("narrows the columns when a new one would take the table past the slide's edge", () => {
    const fit = insertColumn({ ...T, x: 50 }, 1, 400);
    expect([fit.w, fit.columns]).toEqual([350, [88, 88, 88, 86]]);
    // Room enough: the table just grows.
    expect(insertColumn({ ...T, x: 50 }, 1, 1000).w).toBe(400);
    // Already past the edge: it keeps its width.
    expect(insertColumn({ ...T, x: 200 }, 1, 400).w).toBe(300);
  });

  it("removes columns, shrinking spans and moving a spanning cell's text right", () => {
    expect(grid(deleteColumn(T, 0))).toEqual(["A Bv2", "D ·", "F G"]);
    expect(grid(deleteColumn(T, 1))).toEqual(["A Bv2", "C ·", "E G"]);
    expect(grid(deleteColumn(T, 2))).toEqual(["A>2 ·", "C D", "E F"]);
    expect([deleteColumn(T, 2).w, deleteColumn(T, 2).columns]).toEqual([200, [100, 100]]);
    const one = deleteColumn(deleteColumn(T, 0), 0);
    expect(deleteColumn(one, 0)).toBe(one);
  });

  it("round-trips rows and columns added then removed", () => {
    expect(deleteRow(insertRow(T, 1), 1)).toEqual(T);
    expect(deleteColumn(insertColumn(T, 1), 1)).toEqual(T);
  });

  it("merges a cell with the strip of whole cells beside or below it, keeping all their text", () => {
    const plain: PptxTable = {
      ...T,
      rows: [
        { height: 100, cells: [{ paragraphs: p("A") }, { paragraphs: p("B") }, { paragraphs: [], fill: "FF0000" }] },
        { height: 100, cells: [{ paragraphs: p("C") }, { paragraphs: [] }, { paragraphs: p("F") }] },
        { height: 100, cells: [{ paragraphs: p("E") }, { paragraphs: p("G") }, { paragraphs: p("H") }] },
      ],
    };
    const right = mergeCells(plain, 0, 0, "right");
    expect(grid(right)).toEqual(["A>2 · _", "C _ F", "E G H"]);
    expect(right.rows[0]!.cells[0]!.paragraphs.map((x) => x.runs[0]!.text)).toEqual(["A", "B"]);
    // Below a two-column cell, the two cells under it are absorbed together; empty cells add no text.
    const square = mergeCells(right, 0, 0, "down");
    expect(grid(square)).toEqual(["A>2v2 · _", "· · F", "E G H"]);
    expect(square.rows[0]!.cells[0]!.paragraphs.map((x) => x.runs[0]!.text)).toEqual(["A", "B", "C"]);
    expect(grid(mergeCells(square, 0, 0, "right"))).toEqual(["A>3v2 · ·", "· · ·", "E G H"]);
    // A strip that would cut a cell in two is refused, as are covered cells and the table's edge.
    expect(grid(mergeCells(T, 1, 0, "right"))).toEqual(["A>2 · Bv2", "C>2 · ·", "E F G"]);
    expect(mergeCells(T, 1, 1, "right")).toBe(T);
    expect(mergeCells(T, 0, 1, "down")).toBe(T);
    expect(mergeCells(T, 0, 2, "right")).toBe(T);
    expect(mergeCells(T, 2, 0, "down")).toBe(T);
    expect(grid(mergeCells(T, 2, 1, "right"))).toEqual(["A>2 · Bv2", "C D ·", "E F>2 ·"]);
  });

  it("splits a merged cell back, its text in the first cell and its look in all", () => {
    const split = splitCell(T, 0, 0);
    expect(grid(split)).toEqual(["A _ Bv2", "C D ·", "E F G"]);
    expect(split.rows[0]!.cells[1]).toEqual({ paragraphs: [], fill: "FF0000" });
    expect(grid(splitCell(T, 0, 2))).toEqual(["A>2 · B", "C D _", "E F G"]);
    expect(splitCell(T, 1, 0)).toBe(T);
    expect(splitCell(T, 1, 2)).toBe(T);
    // The text of merged cells stays together in the first cell.
    const back = splitCell(mergeCells(T, 2, 1, "right"), 2, 1);
    expect(grid(back)).toEqual(["A>2 · Bv2", "C D ·", "E F _"]);
    expect(back.rows[2]!.cells[1]!.paragraphs).toHaveLength(2);
  });

  it("sets and removes a cell's fill", () => {
    expect(fillCell(T, 1, 0, "00FF00").rows[1]!.cells[0]!.fill).toBe("00FF00");
    expect(fillCell(T, 0, 0, null).rows[0]!.cells[0]).not.toHaveProperty("fill");
    expect(fillCell(T, 0, 0, "FF0000")).toBe(T);
    expect(fillCell(T, 0, 1, "00FF00")).toBe(T);
  });
});
