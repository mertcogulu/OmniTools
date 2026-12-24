import { describe, expect, it } from "vitest";
import { csvToHtml, decodeEntities, flattenJson, missingReport, parseHtmlTables, profileColumn, profileTable, unflattenJson } from "@/tools/data/inspect";

describe("missing values", () => {
  it("counts empty cells and markers per column", () => {
    const r = missingReport(["a", "b", ""], [["1", "", "x"], ["N/A", "2"], ["3", "null", " "]], true);
    expect(r.rows).toBe(3);
    expect(r.columns.map((c) => [c.name, c.empty, c.markers])).toEqual([["a", 0, 1], ["b", 1, 1], ["column_3", 2, 0]]);
    expect(r.incompleteRows).toEqual([1, 2, 3]);
    expect(r.totalMissing).toBe(5);
    expect(missingReport(["a"], [["NA"]], false).totalMissing).toBe(0);
  });
});

describe("profiles", () => {
  it("infers types and statistics", () => {
    const n = profileColumn("n", ["3", "1", "2", "", "10"]);
    expect(n).toMatchObject({ type: "integer", filled: 4, empty: 1, distinct: 4 });
    expect(n.numeric).toEqual({ min: 1, max: 10, mean: 4, median: 2.5, sum: 16 });
    expect(profileColumn("f", ["1.5", "2"]).type).toBe("number");
    expect(profileColumn("b", ["yes", "No"]).type).toBe("boolean");
    expect(profileColumn("d", ["2024-02-29", "2023-01-05"]).dates).toEqual({ min: "2023-01-05", max: "2024-02-29" });
    expect(profileColumn("d", ["2023-02-30"]).type).toBe("text");
    const t = profileColumn("t", ["b", "a", "b", "ccc"]);
    expect(t).toMatchObject({ type: "text", minLength: 1, maxLength: 3 });
    expect(t.top).toEqual([["b", 2], ["a", 1], ["ccc", 1]]);
    expect(profileColumn("e", ["", " "]).type).toBe("empty");
    expect(profileTable(["x"], [["1", "y"]]).map((p) => p.name)).toEqual(["x", "column_2"]);
  });
});

describe("CSV to HTML", () => {
  it("escapes cells and pads short rows", () => {
    const html = csvToHtml([["a", "b"], ["<x>", "&"], ["1"]], { header: true, caption: "T", className: "data", styled: false, document: false });
    expect(html).toBe(
      '<table class="data">\n  <caption>T</caption>\n  <thead>\n    <tr><th scope="col">a</th><th scope="col">b</th></tr>\n  </thead>\n  <tbody>\n    <tr><td>&lt;x&gt;</td><td>&amp;</td></tr>\n    <tr><td>1</td><td></td></tr>\n  </tbody>\n</table>',
    );
    const doc = csvToHtml([["a"]], { header: false, caption: "", className: "", styled: true, document: true });
    expect(doc).toMatch(/^<!DOCTYPE html>/);
    expect(doc).toContain("<style>");
    expect(doc).toContain("<tbody>\n    <tr><td>a</td></tr>");
  });
});

describe("HTML to CSV", () => {
  it("reads tables with spans, entities and nested markup", () => {
    const t = parseHtmlTables(`<p>x</p><table><caption>Prices &amp; more</caption>
      <tr><th colspan="2">Fruit</th><th>Price</th></tr>
      <tr><td rowspan=2>Apple</td><td>Red</td><td><b>1</b>.20 &euro;</td></tr>
      <tr><td>Green<br>sour</td><td>1&#46;10</td></tr></table><!-- <table><tr><td>no</td></tr></table> -->
      <table><tr><td>A<table><tr><td>inner</td></tr></table></td><td>B</td></tr></table>`);
    expect(t).toHaveLength(3);
    expect(t[0]).toEqual({ caption: "Prices & more", rows: [["Fruit", "", "Price"], ["Apple", "Red", "1.20 €"], ["", "Green sour", "1.10"]] });
    expect(t[1]!.rows).toEqual([["A", "B"]]);
    expect(t[2]!.rows).toEqual([["inner"]]);
    expect(decodeEntities("&lt;&#x41;&unknown;")).toBe("<A&unknown;");
    expect(parseHtmlTables("<div>no tables</div>")).toEqual([]);
  });
});

describe("JSON flattening", () => {
  const value = { a: { b: 1, c: [1, { d: true }] }, e: [], f: {}, g: null };
  it("flattens with dots or brackets", () => {
    expect(flattenJson(value, { separator: ".", arrays: "dot" })).toEqual({ "a.b": 1, "a.c.0": 1, "a.c.1.d": true, e: [], f: {}, g: null });
    expect(flattenJson(value, { separator: ".", arrays: "bracket" })).toEqual({ "a.b": 1, "a.c[0]": 1, "a.c[1].d": true, e: [], f: {}, g: null });
    expect(flattenJson([{ x: 1 }], { separator: "_", arrays: "dot" })).toEqual({ "0_x": 1 });
  });
  it("round-trips and detects clashes", () => {
    for (const arrays of ["dot", "bracket"] as const) {
      const o = { separator: ".", arrays };
      expect(unflattenJson(flattenJson(value, o), o)).toEqual({ ok: true, value });
    }
    expect(unflattenJson({ "a.b": 1, "a.b.c": 2 }, { separator: ".", arrays: "dot" })).toEqual({ ok: false, error: "clash" });
  });
  it("never reaches an object prototype", () => {
    const o = { separator: ".", arrays: "dot" as const };
    for (const k of ["__proto__.polluted", "a.constructor.prototype.polluted", "constructor.x"]) expect(unflattenJson({ [k]: 1 }, o)).toEqual({ ok: false, error: "unsafe_key" });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    // An inherited name that is not dangerous is an ordinary key.
    expect(unflattenJson({ "toString.x": 1 }, o)).toEqual({ ok: true, value: { toString: { x: 1 } } });
    const flat = flattenJson(JSON.parse('{"__proto__": {"x": 1}}') as never, o);
    expect(Object.keys(flat)).toEqual(["__proto__.x"]);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });
});
