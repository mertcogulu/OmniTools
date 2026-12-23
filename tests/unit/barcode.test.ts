import { describe, expect, it } from "vitest";
import {
  BarcodeError,
  CODE128_PATTERNS,
  barcodeSvg,
  code128Values,
  encodeCode128,
  encodeEan13,
  encodeUpcA,
  gs1CheckDigit,
  layoutBarcode,
  type Barcode,
} from "@/tools/qr/barcode";

/** Digit widths (space, bar, space, bar) of the left odd-parity set, as printed in the GS1 specification. */
const SET_A_WIDTHS = ["3211", "2221", "2122", "1411", "1132", "1231", "1114", "1312", "1213", "3112"];
const FIRST_DIGIT = ["AAAAAA", "AABABB", "AABBAB", "AABBBA", "ABAABB", "ABBAAB", "ABBBAA", "ABABAB", "ABABBA", "ABBABA"];

const bits = (b: Barcode) => b.runs.map((r) => (r.bar ? "1" : "0").repeat(r.width)).join("");
const widths = (s: string) => s.match(/0+|1+/g)!.map((r) => r.length).join("");

/** Decode EAN-13 bits with width tables only, independently of the encoder's bit patterns. */
function decodeEan13(b: string): string {
  expect(b.length).toBe(95);
  expect(b.slice(0, 3)).toBe("101");
  expect(b.slice(45, 50)).toBe("01010");
  expect(b.slice(92)).toBe("101");
  let parity = "";
  let out = "";
  for (let i = 0; i < 6; i++) {
    const w = widths(b.slice(3 + i * 7, 10 + i * 7));
    const a = SET_A_WIDTHS.indexOf(w);
    const bset = SET_A_WIDTHS.indexOf(w.split("").reverse().join(""));
    expect(a >= 0 || bset >= 0, `left digit ${i}`).toBe(true);
    parity += a >= 0 ? "A" : "B";
    out += a >= 0 ? a : bset;
  }
  for (let i = 0; i < 6; i++) {
    const chunk = b.slice(50 + i * 7, 57 + i * 7);
    expect(chunk[0]).toBe("1");
    out += SET_A_WIDTHS.indexOf(widths(chunk));
  }
  return FIRST_DIGIT.indexOf(parity) + out;
}

describe("EAN-13 and UPC-A", () => {
  it("computes GS1 check digits", () => {
    expect(gs1CheckDigit("400638133393")).toBe(1);
    expect(gs1CheckDigit("590123412345")).toBe(7);
    expect(gs1CheckDigit("03600029145")).toBe(2);
    expect(gs1CheckDigit("00000000000")).toBe(0);
  });

  it("encodes symbols a width-table decoder reads back", () => {
    for (const code of ["4006381333931", "5901234123457", "8690000000005", "0123456789012"]) {
      const b = encodeEan13(code);
      expect(decodeEan13(bits(b))).toBe(code);
      expect(b.value).toBe(code);
    }
    const upc = encodeUpcA("03600029145");
    expect(upc.value).toBe("036000291452");
    expect(decodeEan13(bits(upc))).toBe("0036000291452");
  });

  it("adds a missing check digit and refuses a wrong one, letters and wrong lengths", () => {
    expect(encodeEan13("590 1234 12345").value).toBe("5901234123457");
    const err = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return e as BarcodeError;
      }
      throw new Error("no error");
    };
    expect(err(() => encodeEan13("5901234123458"))).toMatchObject({ code: "bad_check_digit", detail: { expected: "7", found: "8" } });
    expect(err(() => encodeEan13("59012341234A"))).toMatchObject({ code: "digits_only" });
    expect(err(() => encodeEan13("123"))).toMatchObject({ code: "wrong_length", detail: { lengths: "12", more: "13" } });
    expect(err(() => encodeUpcA(""))).toMatchObject({ code: "empty" });
  });

  it("marks guard bars long, and UPC-A's outer digits too", () => {
    const longBits = (b: Barcode) => b.runs.filter((r) => r.bar && r.long).reduce((a, r) => a + r.width, 0);
    expect(longBits(encodeEan13("4006381333931"))).toBe(6);
    expect(longBits(encodeUpcA("036000291452"))).toBeGreaterThan(6);
  });
});

describe("Code 128", () => {
  it("has a well-formed symbol table", () => {
    expect(CODE128_PATTERNS).toHaveLength(107);
    expect(new Set(CODE128_PATTERNS).size).toBe(107);
    for (const p of CODE128_PATTERNS.slice(0, 106)) {
      expect(p).toHaveLength(6);
      expect([...p].reduce((a, c) => a + Number(c), 0)).toBe(11);
      // Bars (odd positions) always add up to an even number of modules.
      expect((Number(p[0]) + Number(p[2]) + Number(p[4])) % 2).toBe(0);
    }
    expect([...CODE128_PATTERNS[106]!].reduce((a, c) => a + Number(c), 0)).toBe(13);
  });

  it("uses set B for text, with the mod-103 check", () => {
    const text = "Wikipedia";
    const expected = [104, ...[...text].map((c) => c.charCodeAt(0) - 32)];
    const sum = expected.reduce((a, v, i) => a + v * Math.max(i, 1), 0);
    expect(code128Values(text)).toEqual([...expected, sum % 103]);
  });

  it("packs digit runs into set C and switches sets where it is shorter", () => {
    expect(code128Values("123456").slice(0, -1)).toEqual([105, 12, 34, 56]);
    expect(code128Values("12").slice(0, -1)).toEqual([105, 12]);
    expect(code128Values("123").slice(0, -1)).toEqual([104, 17, 18, 19]);
    // An odd run at the end: one digit in B, then C.
    expect(code128Values("AB12345").slice(0, -1)).toEqual([104, 33, 34, 17, 99, 23, 45]);
    // Short runs in the middle stay in B.
    expect(code128Values("A1234B").slice(0, -1)).toEqual([104, 33, 17, 18, 19, 20, 34]);
    // Leading digits in C, then B for the letters.
    expect(code128Values("1234AB").slice(0, -1)).toEqual([105, 12, 34, 100, 33, 34]);
    // Control characters need set A.
    expect(code128Values("A\tB").slice(0, -1)).toEqual([103, 33, 73, 34]);
    expect(code128Values("a\t").slice(0, -1)).toEqual([104, 65, 101, 73]);
  });

  it("produces bars that decode back through the table", () => {
    const b = encodeCode128("Tulyra-2026/12");
    const w = widths(bits(b));
    const values: number[] = [];
    for (let i = 0; i + 6 <= w.length - 7; i += 6) values.push(CODE128_PATTERNS.indexOf(w.slice(i, i + 6)));
    expect(w.slice(-7)).toBe("2331112");
    expect(values).toEqual(code128Values("Tulyra-2026/12"));
    expect(b.modules).toBe(values.length * 11 + 13);
  });

  it("refuses characters outside ASCII and overly long input", () => {
    expect(() => code128Values("café")).toThrow(expect.objectContaining({ code: "unsupported_character" }));
    expect(() => code128Values("x".repeat(81))).toThrow(expect.objectContaining({ code: "too_long" }));
  });
});

describe("drawing", () => {
  it("lays out quiet zones, bars and text in whole pixels", () => {
    const b = encodeEan13("4006381333931");
    const l = layoutBarcode(b, { moduleWidth: 2, height: 100, showText: true, foreground: "#000", background: "#fff" });
    expect(l.width).toBe((11 + 95 + 7) * 2);
    expect(l.bars[0]!.x).toBe(22);
    expect(l.texts.map((t) => t.text)).toEqual(["4", "006381", "333931"]);
    const svg = barcodeSvg(encodeCode128("<a&b>"), { moduleWidth: 1, height: 50, showText: true, foreground: "#000", background: "#fff" });
    expect(svg).toContain("&lt;a&amp;b&gt;");
    expect(svg).not.toContain("<a&b>");
  });
});
