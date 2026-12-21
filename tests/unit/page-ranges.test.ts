import { describe, expect, it } from "vitest";
import { formatPageRanges, parsePageRanges, partLabel, rangesToPages, rangesToParts, splitEvery } from "@/tools/pdf/page-ops/ranges";

describe("parsePageRanges", () => {
  it("parses single pages, ranges and open ends (1-based in, 0-based out)", () => {
    expect(parsePageRanges("1-3, 5, 8-", 10)).toEqual({ ok: true, ranges: [[0, 2], [4, 4], [7, 9]] });
    expect(parsePageRanges("-2", 10)).toEqual({ ok: true, ranges: [[0, 1]] });
    expect(parsePageRanges(" 4 – 6 ; 9 ", 10)).toEqual({ ok: true, ranges: [[3, 5], [8, 8]] });
  });

  it("keeps the typed order (needed for split ranges)", () => {
    expect(parsePageRanges("7-8, 1-2", 10)).toEqual({ ok: true, ranges: [[6, 7], [0, 1]] });
  });

  it("rejects empty, malformed, out-of-range and reversed input", () => {
    expect(parsePageRanges("  , ", 10)).toEqual({ ok: false, error: "empty" });
    expect(parsePageRanges("1-3, abc", 10)).toEqual({ ok: false, error: "syntax", token: "abc" });
    expect(parsePageRanges("-", 10)).toEqual({ ok: false, error: "syntax", token: "-" });
    expect(parsePageRanges("1.5", 10)).toMatchObject({ ok: false, error: "syntax" });
    expect(parsePageRanges("0", 10)).toEqual({ ok: false, error: "out_of_range", token: "0" });
    expect(parsePageRanges("9-11", 10)).toEqual({ ok: false, error: "out_of_range", token: "9-11" });
    expect(parsePageRanges("5-2", 10)).toEqual({ ok: false, error: "reversed", token: "5-2" });
  });
});

describe("range helpers", () => {
  it("flattens ranges to unique pages in document order", () => {
    expect(rangesToPages([[4, 5], [0, 1], [1, 2]])).toEqual([0, 1, 2, 4, 5]);
  });

  it("formats page sets compactly and round-trips through the parser", () => {
    expect(formatPageRanges([4, 0, 1, 2, 9])).toBe("1-3, 5, 10");
    expect(formatPageRanges([])).toBe("");
    const parsed = parsePageRanges(formatPageRanges([0, 1, 2, 4, 9]), 10);
    expect(parsed.ok && rangesToPages(parsed.ranges)).toEqual([0, 1, 2, 4, 9]);
  });

  it("plans fixed-size chunks with a shorter last chunk", () => {
    expect(splitEvery(7, 3)).toEqual([[0, 2], [3, 5], [6, 6]]);
    expect(splitEvery(3, 1)).toEqual([[0, 0], [1, 1], [2, 2]]);
    expect(splitEvery(3, 10)).toEqual([[0, 2]]);
    expect(splitEvery(4, 0)).toHaveLength(4); // clamped to 1
  });

  it("expands ranges into parts and labels them for file names", () => {
    expect(rangesToParts([[0, 2], [4, 4]])).toEqual([[0, 1, 2], [4]]);
    expect(partLabel([4])).toBe("page-5");
    expect(partLabel([0, 1, 2])).toBe("pages-1-3");
    expect(partLabel([0, 1, 4])).toBe("pages-1-2_5");
  });
});
