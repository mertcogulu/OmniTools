import { describe, expect, it } from "vitest";
import { cryptoRandom, splitLines, transformText } from "@/tools/text/transform";

const t = (text: string, mode: Parameters<typeof transformText>[1], o: Parameters<typeof transformText>[2] = {}) => transformText(text, mode, o).text;

describe("case conversion", () => {
  it("follows Turkish letter rules when asked", () => {
    expect(t("istanbul ılık", "upper", { locale: "tr" })).toBe("İSTANBUL ILIK");
    expect(t("İSTANBUL ILIK", "lower", { locale: "tr" })).toBe("istanbul ılık");
    expect(t("istanbul", "upper", { locale: "en" })).toBe("ISTANBUL");
    expect(t("straße", "upper")).toBe("STRASSE");
  });

  it("title-cases every word, keeping capitals and apostrophes", () => {
    expect(t("the QUICK brown fox's three-part PDF guide", "title")).toBe("The QUICK Brown Fox's Three-Part PDF Guide");
    expect(t("the QUICK brown", "title", { keepCapitals: false })).toBe("The Quick Brown");
    expect(t("izmir'de güzel bir gün", "title", { locale: "tr" })).toBe("İzmir'de Güzel Bir Gün");
  });

  it("sentence-cases each sentence", () => {
    expect(t("HELLO THERE. how ARE you? i use PDF tools!\nnew LINE", "sentence", { keepCapitals: false })).toBe(
      "Hello there. How are you? I use pdf tools!\nNew line",
    );
    expect(t("we love NASA. it is great.", "sentence")).toBe("We love NASA. It is great.");
    // Shouting text: capitals are not "acronyms" when most words are in capitals.
    expect(t("THIS IS LOUD. why? BECAUSE.", "sentence")).toBe("This is loud. Why? Because.");
    expect(t("THE QUICK BROWN FOX", "title")).toBe("The Quick Brown Fox");
    expect(t("  «quoted» start", "sentence")).toBe("  «Quoted» start");
    expect(t("first PARA\n\nsecond para\nwrapped line", "sentence", { keepCapitals: false })).toBe("First para\n\nSecond para\nwrapped line");
    const big = "word. ".repeat(200_000);
    const t0 = performance.now();
    expect(t(big, "sentence").startsWith("Word. Word.")).toBe(true);
    expect(performance.now() - t0).toBeLessThan(5000);
  });
});

describe("line tools", () => {
  it("keeps Windows line endings and the final line break", () => {
    expect(splitLines("a\r\nb\r\n")).toEqual({ lines: ["a", "b"], eol: "\r\n", trailing: true });
    expect(t("b\r\na\r\n", "sort")).toBe("a\r\nb\r\n");
    expect(splitLines("")).toEqual({ lines: [], eol: "\n", trailing: false });
  });

  it("removes duplicate lines, keeping the first and all blank lines", () => {
    const r = transformText("apple\nApple\n apple \n\nbanana\n\napple", "dedupe");
    expect(r.text).toBe("apple\nApple\n\nbanana\n");
    expect(r).toMatchObject({ linesBefore: 7, linesAfter: 5 });
    expect(t("apple\nApple\nAPPLE", "dedupe", { ignoreCase: true })).toBe("apple");
    expect(t("a\n a", "dedupe", { trimCompare: false })).toBe("a\n a");
    expect(t("ilk\nİLK", "dedupe", { ignoreCase: true, locale: "tr" })).toBe("ilk");
  });

  it("sorts by language rules, numbers by value, blank lines last", () => {
    expect(t("zebra\nÇiçek\ncadı\n\nŞeker\nsu", "sort", { locale: "tr" })).toBe("cadı\nÇiçek\nsu\nŞeker\nzebra\n");
    expect(t("item 10\nitem 2\nitem 1", "sort")).toBe("item 1\nitem 2\nitem 10");
    expect(t("item 10\nitem 2", "sort", { numeric: false })).toBe("item 10\nitem 2");
    expect(t("a\nc\nb", "sort", { descending: true })).toBe("c\nb\na");
    expect(t("b\nB\na\nA", "sort", { ignoreCase: true })).toBe("a\nA\nb\nB");
  });

  it("reverses, shuffles and removes empty lines", () => {
    expect(t("1\n2\n3\n", "reverse")).toBe("3\n2\n1\n");
    expect(t("1\n2\n3\n4", "shuffle", { random: () => 0 })).toBe("2\n3\n4\n1");
    const shuffled = t("a\nb\nc\nd\ne", "shuffle").split("\n");
    expect(shuffled.sort()).toEqual(["a", "b", "c", "d", "e"]);
    expect(t("a\n\n  \nb\n", "remove-empty")).toBe("a\nb\n");
    expect(t("a\n\n  \nb", "remove-empty", { whitespaceIsEmpty: false })).toBe("a\n  \nb");
  });

  it("normalizes whitespace without breaking emoji", () => {
    const input = "\n\n  Hello   world\t!  \n\n\n​Next line﻿\n👨‍👩‍👧 family\n\n";
    expect(t(input, "normalize")).toBe("Hello world !\n\nNext line\n👨‍👩‍👧 family\n");
    expect(t("a\n\n\n\nb", "normalize", { maxBlankLines: 0 })).toBe("a\nb");
  });

  it("draws unbiased random numbers in range", () => {
    const counts = [0, 0, 0];
    for (let i = 0; i < 3000; i++) counts[cryptoRandom(3)]++;
    for (const c of counts) expect(c).toBeGreaterThan(850);
  });
});
