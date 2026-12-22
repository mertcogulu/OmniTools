import { describe, expect, it } from "vitest";
import { convertHeader, editHeaders, mergeCsv, safeFilePart, splitCsv } from "@/tools/data/csv-merge";

const A = { name: "jan.csv", rows: [["Name", "City"], ["Ada", "London"], ["Alan", "Manchester"]] };
const B = { name: "feb.csv", rows: [[" city ", "name", "Score"], ["Paris", "Marie", "9"]] };

describe("merge", () => {
  it("matches columns by name and reports missing ones", () => {
    const r = mergeCsv([A, B], { header: true, by: "name", sourceColumn: null });
    expect(r.rows).toEqual([
      ["Name", "City", "Score"],
      ["Ada", "London", ""],
      ["Alan", "Manchester", ""],
      ["Marie", "Paris", "9"],
    ]);
    expect(r.perSource).toEqual([2, 1]);
    expect(r.missing).toEqual([{ source: "jan.csv", columns: ["Score"] }]);
  });

  it("merges by position, with a source column and without headers", () => {
    expect(mergeCsv([A, B], { header: true, by: "position", sourceColumn: "file" }).rows).toEqual([
      ["file", "Name", "City", ""],
      ["jan.csv", "Ada", "London", ""],
      ["jan.csv", "Alan", "Manchester", ""],
      ["feb.csv", "Paris", "Marie", "9"],
    ]);
    expect(mergeCsv([{ name: "x", rows: [["1"]] }, { name: "y", rows: [["2", "3"]] }, { name: "z", rows: [] }], { header: false, by: "name", sourceColumn: null }).rows).toEqual([
      ["1", ""],
      ["2", "3"],
    ]);
  });
});

describe("split", () => {
  const rows = [["id", "city"], ["1", "A"], ["2", "B"], ["3", "A"], ["4", " B "], ["5", ""]];
  it("splits by row count and part count, repeating the header", () => {
    const r = splitCsv(rows, true, { kind: "rows", size: 2 });
    expect(r.ok && r.parts.map((p) => [p.label, p.rows.length])).toEqual([
      ["1", 3],
      ["2", 3],
      ["3", 2],
    ]);
    const p = splitCsv(rows, true, { kind: "parts", count: 2 });
    expect(p.ok && p.parts.map((x) => x.rows.slice(1).map((y) => y[0]))).toEqual([
      ["1", "2", "3"],
      ["4", "5"],
    ]);
    const n = splitCsv(rows, false, { kind: "rows", size: 4 });
    expect(n.ok && n.parts[0].rows[0]).toEqual(["id", "city"]);
  });

  it("splits by column value in first-appearance order", () => {
    const r = splitCsv(rows, true, { kind: "column", column: 1 });
    expect(r.ok && r.parts.map((p) => [p.label, p.rows.length - 1])).toEqual([
      ["A", 2],
      ["B", 2],
      ["", 1],
    ]);
    const many = [["v"], ...Array.from({ length: 1001 }, (_, i) => [String(i)])];
    expect(splitCsv(many, true, { kind: "column", column: 0 })).toEqual({ ok: false, error: "too_many", count: 1001 });
    expect(safeFilePart(' a/b:c?. ', "x")).toBe("a_b_c_");
    expect(safeFilePart("", "empty")).toBe("empty");
  });
});

describe("headers", () => {
  it("converts case styles, with ASCII transliteration", () => {
    expect(convertHeader("Sipariş Tarihi", { case: "snake", ascii: true }, "tr")).toBe("siparis_tarihi");
    expect(convertHeader("Sipariş Tarihi", { case: "snake", ascii: false }, "tr")).toBe("sipariş_tarihi");
    expect(convertHeader("orderID2 total", { case: "camel", ascii: true })).toBe("orderId2Total");
    expect(convertHeader("first-name", { case: "pascal", ascii: true })).toBe("FirstName");
    expect(convertHeader("Дата заказа", { case: "kebab", ascii: true }, "ru")).toBe("data-zakaza");
    expect(convertHeader("  unit price ", { case: "title", ascii: false })).toBe("Unit Price");
    expect(convertHeader(" ılık ", { case: "upper", ascii: false }, "tr")).toBe("ILIK");
    expect(convertHeader(" Ab ", { case: "keep", ascii: false })).toBe("Ab");
  });

  it("applies renames and makes names unique and non-empty", () => {
    expect(editHeaders(["Name", "name", "", "E-mail"], { 3: "Email address" }, { case: "snake", ascii: true, unique: true })).toEqual(["name", "name_2", "column_3", "email_address"]);
    expect(editHeaders(["a", "A"], {}, { case: "camel", ascii: true, unique: true })).toEqual(["a", "a2"]);
    expect(editHeaders(["a", "a"], {}, { case: "keep", ascii: false, unique: false })).toEqual(["a", "a"]);
  });
});
