import { describe, expect, it } from "vitest";
import { compile, runRegex } from "@/tools/regex/regex";

describe("regex tester engine", () => {
  it("finds all matches with groups and named groups", () => {
    const r = runRegex("(?<y>\\d{4})-(\\d{2})", "g", "2026-12 and 1999-01", null);
    expect(r.matches.map((m) => [m.index, m.text])).toEqual([
      [0, "2026-12"],
      [12, "1999-01"],
    ]);
    expect(r.matches[1].groups).toEqual(["1999", "01"]);
    expect(r.matches[0].named).toEqual({ y: "2026" });
    expect(r.groupNames).toEqual(["y"]);
    expect(r.groupCount).toBe(2);
  });

  it("returns only the first match without g, and handles optional groups", () => {
    const r = runRegex("a(b)?", "", "ac ab", null);
    expect(r.matches).toHaveLength(1);
    expect(r.matches[0].groups).toEqual([undefined]);
  });

  it("steps over empty matches, by code point in unicode mode", () => {
    expect(runRegex("x*", "g", "abc", null).matches).toHaveLength(4);
    expect(runRegex("", "gu", "😀a", null).matches.map((m) => m.index)).toEqual([0, 2, 3]);
  });

  it("caps the number of matches", () => {
    const r = runRegex(".", "g", "abcdef", null, 3);
    expect(r.matches).toHaveLength(3);
    expect(r.truncated).toBe(true);
  });

  it("replaces with $ references exactly like String.replace", () => {
    expect(runRegex("(\\w+)@(\\w+)", "g", "me@home you@work", "$2:$1").replaced).toBe("home:me work:you");
    expect(runRegex("(?<w>o)", "g", "foo", "[$<w>]").replaced).toBe("f[o][o]");
  });

  it("reports syntax errors", () => {
    expect(compile("(", "").ok).toBe(false);
    expect(compile("a", "gg").ok).toBe(false);
    expect(() => runRegex("[", "", "x", null)).toThrow(SyntaxError);
  });
});
