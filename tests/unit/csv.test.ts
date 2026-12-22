import { describe, expect, it } from "vitest";
import { csvToJson, detectDelimiter, escapeField, inferValue, jsonToRows, parseCsv, rectangular, uniqueHeaders, writeCsv } from "@/tools/data/csv";

// Expected rows match Python's csv module (blank lines aside, which Python returns as []).
describe("CSV parsing", () => {
  it("handles quotes, escaped quotes, delimiters and line breaks inside fields", () => {
    const t = 'name,age,note\r\n"Smith, J",42,"said ""hi""\nthen left"\n\nAda,,x\n';
    expect(parseCsv(t, ",")).toEqual({
      rows: [
        ["name", "age", "note"],
        ["Smith, J", "42", 'said "hi"\nthen left'],
        ["Ada", "", "x"],
      ],
      problems: [],
    });
  });

  it("accepts CR line endings, a BOM, a missing final newline and empty quoted rows", () => {
    expect(parseCsv("﻿a;b\rc;d", ";").rows).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
    expect(parseCsv('a\n""\nb', ",").rows).toEqual([["a"], [""], ["b"]]);
    expect(parseCsv("a,b,\n", ",").rows).toEqual([["a", "b", ""]]);
    expect(parseCsv("", ",").rows).toEqual([]);
  });

  it("reports stray and unclosed quotes with their line", () => {
    expect(parseCsv('a,b"c\nd,"e\nf', ",")).toEqual({
      rows: [
        ["a", 'b"c'],
        ["d", "e\nf"],
      ],
      problems: [
        { line: 1, kind: "stray_quote" },
        { line: 2, kind: "unclosed_quote" },
      ],
    });
  });

  it("detects the delimiter", () => {
    expect(detectDelimiter("a;b;c\n1;2;3\n4;5,5;6")).toBe(";");
    expect(detectDelimiter("a\tb\n1\t2")).toBe("\t");
    expect(detectDelimiter('name,city\n"Doe; Jane",Paris')).toBe(",");
    expect(detectDelimiter("x|y|z\n1|2|3")).toBe("|");
    expect(detectDelimiter("just text")).toBe(",");
  });
});

describe("CSV writing", () => {
  it("quotes only when needed, or always", () => {
    expect(writeCsv([["a", "b,c", 'say "x"', "two\nlines", " pad"]], { delimiter: "," })).toBe('a,"b,c","say ""x""","two\nlines"," pad"\n');
    expect(writeCsv([["a", "b"]], { delimiter: ";", quoteAll: true, lineEnding: "\r\n" })).toBe('"a";"b"\r\n');
    expect(writeCsv([["a;b", "c,d"]], { delimiter: "\t" })).toBe("a;b\tc,d\n");
  });

  it("can neutralize spreadsheet formulas", () => {
    expect(escapeField("=SUM(A1:A2)", { delimiter: ",", protectFormulas: true })).toBe("'=SUM(A1:A2)");
    expect(escapeField("-5", { delimiter: ",", protectFormulas: true })).toBe("'-5");
    expect(escapeField("=1", { delimiter: "," })).toBe("=1");
  });

  it("round-trips through parse and write", () => {
    const rows = [["id", "text"], ["1", 'a "quoted", multi\nline value'], ["2", ""]];
    for (const d of [",", ";", "\t", "|"] as const) expect(parseCsv(writeCsv(rows, { delimiter: d }), d).rows).toEqual(rows);
    expect(rectangular([["a", "b", "c"], ["1"]])).toEqual([["a", "b", "c"], ["1", "", ""]]);
  });
});

describe("CSV and JSON", () => {
  const rows = parseCsv("id,name,,name,active,big\n1,Ada,x,Lovelace,true,12345678901234567890\n2,Bob,,,false,0.5,extra", ",").rows;

  it("makes unique header names", () => {
    expect(uniqueHeaders(["id", "name", "", "name"])).toEqual(["id", "name", "column_3", "name_2"]);
  });

  it("converts rows to objects, with or without type inference", () => {
    expect(csvToJson(rows, { header: true, infer: true })).toEqual([
      { id: 1, name: "Ada", column_3: "x", name_2: "Lovelace", active: true, big: "12345678901234567890" },
      { id: 2, name: "Bob", column_3: null, name_2: null, active: false, big: 0.5, column_7: "extra" },
    ]);
    expect(csvToJson(rows.slice(0, 2), { header: true, infer: false })[0]).toMatchObject({ id: "1", active: "true" });
    expect(csvToJson([["a", "1"]], { header: false, infer: true })).toEqual([["a", 1]]);
  });

  it("infers only unambiguous values", () => {
    expect(["007", "1e3", "-0.25", "+1", "1.", "NaN", "True"].map(inferValue)).toEqual(["007", 1000, -0.25, "+1", "1.", "NaN", "True"]);
  });

  it("turns JSON arrays of objects into a table with all keys", () => {
    const r = jsonToRows('[{"a":1,"b":{"c":2,"d":[1,2]}},{"e":null,"a":"x"}]', true);
    expect(r).toEqual({ ok: true, rows: [["a", "b.c", "b.d", "e"], ["1", "2", "[1,2]", ""], ["x", "", "", ""]] });
    expect(jsonToRows('[{"b":{"c":2}}]', false)).toEqual({ ok: true, rows: [["b"], ['{"c":2}']] });
  });

  it("accepts arrays of arrays, a wrapped array, one object and plain values", () => {
    expect(jsonToRows("[[1,2],[3]]", true)).toEqual({ ok: true, rows: [["1", "2"], ["3"]] });
    expect(jsonToRows('{"data":[{"x":1}]}', true)).toEqual({ ok: true, rows: [["x"], ["1"]] });
    expect(jsonToRows('{"x":1,"y":2}', true)).toEqual({ ok: true, rows: [["x", "y"], ["1", "2"]] });
    expect(jsonToRows('["a",2,true]', true)).toEqual({ ok: true, rows: [["value"], ["a"], ["2"], ["true"]] });
  });

  it("explains what it cannot convert", () => {
    expect(jsonToRows("{oops", true)).toEqual({ ok: false, error: "not_json" });
    expect(jsonToRows("42", true)).toEqual({ ok: false, error: "not_table" });
    expect(jsonToRows("[]", true)).toEqual({ ok: false, error: "empty" });
    expect(jsonToRows('[{"a":1}, 2]', true)).toEqual({ ok: false, error: "not_table" });
  });
});
