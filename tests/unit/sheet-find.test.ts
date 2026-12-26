import { describe, expect, it } from "vitest";
import { findMatches, replaceIn, stepMatch } from "@/tools/office/sheet/find";

const cells = [
  ["Apple pie", "apple", "=SUM(A1:A3)"],
  ["", "Pineapple", "3.5"],
  ["APPLE", "", "a.b"],
];
const loose = { matchCase: false, wholeCell: false };

describe("find and replace in sheets", () => {
  it("finds cells row by row, in formulas too, with or without case and whole-cell matching", () => {
    expect(findMatches(cells, "apple", loose)).toEqual([{ row: 0, col: 0 }, { row: 0, col: 1 }, { row: 1, col: 1 }, { row: 2, col: 0 }]);
    expect(findMatches(cells, "apple", { matchCase: true, wholeCell: false })).toEqual([{ row: 0, col: 1 }, { row: 1, col: 1 }]);
    expect(findMatches(cells, "apple", { matchCase: false, wholeCell: true })).toEqual([{ row: 0, col: 1 }, { row: 2, col: 0 }]);
    expect(findMatches(cells, "sum(", loose)).toEqual([{ row: 0, col: 2 }]);
    // Special characters are plain text.
    expect(findMatches(cells, ".", loose)).toEqual([{ row: 1, col: 2 }, { row: 2, col: 2 }]);
    expect(findMatches(cells, "", loose)).toEqual([]);
  });

  it("steps to the next or previous match, wrapping around", () => {
    const m = findMatches(cells, "apple", loose);
    expect(stepMatch(m, { row: 0, col: 0 }, false)).toEqual({ row: 0, col: 1 });
    expect(stepMatch(m, { row: 1, col: 0 }, false)).toEqual({ row: 1, col: 1 });
    expect(stepMatch(m, { row: 2, col: 0 }, false)).toEqual({ row: 0, col: 0 });
    expect(stepMatch(m, { row: 0, col: 0 }, true)).toEqual({ row: 2, col: 0 });
    expect(stepMatch(m, { row: 1, col: 2 }, true)).toEqual({ row: 1, col: 1 });
    expect(stepMatch([], { row: 0, col: 0 }, false)).toBeNull();
  });

  it("replaces every occurrence in a cell, keeping the replacement literal", () => {
    expect(replaceIn("Apple and apple", "apple", "pear", loose)).toBe("pear and pear");
    expect(replaceIn("Apple and apple", "apple", "pear", { matchCase: true, wholeCell: false })).toBe("Apple and pear");
    expect(replaceIn("apple", "apple", "$&$1", loose)).toBe("$&$1");
    expect(replaceIn("Pineapple", "apple", "x", { matchCase: false, wholeCell: true })).toBe("Pineapple");
    expect(replaceIn("=SUM(A1:A3)", "A3", "A9", loose)).toBe("=SUM(A1:A9)");
  });
});
