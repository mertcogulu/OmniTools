import { describe, expect, it } from "vitest";
import { columnNames, dedupe, filterRows, fromTable, selectColumns, sortRows, toNumber, toTable, transpose } from "@/tools/data/csv-ops";

const rows = [
  ["name", "city", "score"],
  ["Ada", "London", "92"],
  ["bob", "Paris", "7"],
  ["Cem", "İzmir", "15,5"],
  ["ada", "london", ""],
  ["Ece", "Paris", "1,500"],
];
const t = toTable(rows, true);

describe("CSV table operations", () => {
  it("names columns from the header or by number", () => {
    expect(columnNames(rows, true, (n) => `Column ${n}`)).toEqual(["name", "city", "score"]);
    expect(columnNames([["a", "", "c"], ["1", "2", "3", "4"]], true, (n) => `Column ${n}`)).toEqual(["a", "Column 2", "c", "Column 4"]);
  });

  it("selects and reorders columns", () => {
    expect(selectColumns(rows.slice(0, 2), [2, 0, 5])).toEqual([
      ["score", "name", ""],
      ["92", "Ada", ""],
    ]);
  });

  it("reads numbers written in common ways", () => {
    expect(["1234.5", "1,234.5", "1.234,5", "1 234,5", "1.234.567", "1,500", "1,5", "1.500", "-3", "12%", "+2e3", "", "abc", "1,2,3"].map(toNumber)).toEqual([
      1234.5, 1234.5, 1234.5, 1234.5, 1234567, 1500, 1.5, 1.5, -3, 12, 2000, null, null, null,
    ]);
  });

  it("filters rows, keeping the header", () => {
    const f = (op: Parameters<typeof filterRows>[1]["op"], value: string, column = 1, caseSensitive = false) => filterRows(t, { column, op, value, caseSensitive });
    const r = f("equals", "paris");
    expect(r.ok && fromTable(r.table)).toEqual([rows[0], rows[2], rows[5]]);
    expect(r.ok && r.removed).toBe(3);
    const cs = f("contains", "lon", 1, true);
    expect(cs.ok && cs.table.body).toEqual([rows[4]]);
    const gt = f("gt", "10", 2);
    expect(gt.ok && gt.table.body.map((x) => x[0])).toEqual(["Ada", "Cem", "Ece"]);
    const empty = f("empty", "", 2);
    expect(empty.ok && empty.table.body.map((x) => x[0])).toEqual(["ada"]);
    const re = f("regex", "^[ab]", 0);
    expect(re.ok && re.table.body.map((x) => x[0])).toEqual(["Ada", "bob", "ada"]);
    expect(f("regex", "(", 0)).toEqual({ ok: false, error: "bad_regex" });
    expect(f("lt", "ten", 2)).toEqual({ ok: false, error: "not_number" });
  });

  it("removes duplicates by some or all columns", () => {
    const byName = dedupe(t, { columns: [0], keep: "first", ignoreCase: true, trim: true });
    expect(byName.table.body.map((x) => x[0])).toEqual(["Ada", "bob", "Cem", "Ece"]);
    expect(byName.removed).toBe(1);
    const last = dedupe(t, { columns: [1], keep: "last", ignoreCase: false, trim: true });
    expect(last.table.body.map((x) => x[0])).toEqual(["Ada", "Cem", "ada", "Ece"]);
    expect(dedupe(t, { columns: [], keep: "first", ignoreCase: false, trim: false }).removed).toBe(0);
  });

  it("sorts numbers, natural text and multiple keys, empties last", () => {
    const byScore = sortRows(t, [{ column: 2, order: "asc", type: "auto" }], "en");
    expect(byScore.body.map((x) => x[2])).toEqual(["7", "15,5", "92", "1,500", ""]);
    const desc = sortRows(t, [{ column: 2, order: "desc", type: "auto" }], "en");
    expect(desc.body.map((x) => x[2])).toEqual(["1,500", "92", "15,5", "7", ""]);
    const natural = sortRows(toTable([["item 10"], ["Item 2"], ["item 1"]], false), [{ column: 0, order: "asc", type: "auto" }], "en");
    expect(natural.body.flat()).toEqual(["item 1", "Item 2", "item 10"]);
    const multi = sortRows(t, [{ column: 1, order: "asc", type: "text" }, { column: 0, order: "desc", type: "text" }], "en");
    expect(multi.body.map((x) => x[0])).toEqual(["Cem", "Ada", "ada", "Ece", "bob"]);
    expect(multi.header).toEqual(rows[0]);
  });

  it("transposes, padding short rows", () => {
    expect(transpose([["a", "b", "c"], ["1"]])).toEqual([
      ["a", "1"],
      ["b", ""],
      ["c", ""],
    ]);
    expect(transpose([])).toEqual([]);
  });
});
