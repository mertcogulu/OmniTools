import jsQR from "jsqr";
import { describe, expect, it } from "vitest";
import { formatJson, JsonSyntaxError, parseJson, type JsonErrorInfo } from "@/tools/dev/json-format";
import { colourProblem, contrastRatio, emailPayload, makeQr, phonePayload, toSvg, wifiPayload, type QrMatrix } from "@/tools/qr/qr";
import { textStats } from "@/tools/text/word-count";

describe("textStats", () => {
  it("counts words, sentences, paragraphs and lines", () => {
    const s = textStats("Hello world. How are you?\n\nSecond paragraph, with three-part words.\nLast line!");
    expect(s.words).toBe(13); // three-part = two words
    expect(s.sentences).toBe(4);
    expect(s.paragraphs).toBe(2);
    expect(s.lines).toBe(4);
  });

  it("counts characters as people see them", () => {
    const s = textStats("Café 👍🏽 ok");
    expect(s.characters).toBe(9); // é and the toned emoji are one character each
    expect(s.charactersNoSpaces).toBe(7);
  });

  it("finds words in languages without spaces and in Turkish", () => {
    expect(textStats("我喜欢读书", "zh").words).toBeGreaterThanOrEqual(3);
    expect(textStats("İstanbul'da güzel bir gün.", "tr").words).toBe(4);
  });

  it("is zero for empty text and estimates reading time", () => {
    expect(textStats("")).toMatchObject({ words: 0, characters: 0, sentences: 0, paragraphs: 0, lines: 0 });
    expect(textStats("word ".repeat(460)).readingMinutes).toBe(2);
  });
});

describe("JSON formatter", () => {
  const err = (text: string): JsonErrorInfo => {
    try {
      parseJson(text);
    } catch (e) {
      return (e as JsonSyntaxError).info;
    }
    throw new Error("expected a syntax error");
  };

  it("formats, minifies and sorts without changing any value", () => {
    const src = '{"b":12345678901234567890,"a":[1.50,"\\u00e9\\n",true,null,{}],"c":{"z":[],"y":-0.0e+10}}';
    const { root } = parseJson(src);
    expect(formatJson(root, { indent: null, sortKeys: false })).toBe(src);
    expect(formatJson(root, { indent: 2, sortKeys: true })).toBe(
      '{\n  "a": [\n    1.50,\n    "\\u00e9\\n",\n    true,\n    null,\n    {}\n  ],\n  "b": 12345678901234567890,\n  "c": {\n    "y": -0.0e+10,\n    "z": []\n  }\n}',
    );
    expect(formatJson(parseJson("[1,[2]]").root, { indent: "tab", sortKeys: false })).toBe("[\n\t1,\n\t[\n\t\t2\n\t]\n]");
  });

  it("keeps duplicate keys and reports them", () => {
    const r = parseJson('{"id":1,"id":2}');
    expect(r.duplicateKeys).toEqual(["id"]);
    expect(formatJson(r.root, { indent: null, sortKeys: false })).toBe('{"id":1,"id":2}');
  });

  it("points at the exact line and column of an error", () => {
    expect(err('{\n  "a": 1,\n}')).toMatchObject({ reason: "unexpected_character", line: 3, column: 1, found: "}" });
    expect(err('{"a": tru}')).toMatchObject({ reason: "unexpected_character", line: 1, column: 7 });
    expect(err('{"a": 01}')).toMatchObject({ reason: "bad_number" });
    expect(err('["tab\there"]')).toMatchObject({ reason: "bad_string" });
    expect(err('{"a": 1')).toMatchObject({ reason: "unexpected_end" });
    expect(err("{} {}")).toMatchObject({ reason: "trailing_content", column: 4 });
    expect(err("// comment\n{}")).toMatchObject({ reason: "unexpected_character", line: 1, column: 1 });
    expect(err("[".repeat(1002))).toMatchObject({ reason: "too_deep" });
  });

  it("accepts a byte-order mark and surrounding whitespace", () => {
    expect(formatJson(parseJson('﻿  {"a":1}\n').root, { indent: null, sortKeys: false })).toBe('{"a":1}');
  });
});

/** Decode with jsQR, an independent decoder, from a 4-px-per-module bitmap. */
function decode(m: QrMatrix): string | null {
  const scale = 4;
  const margin = 4;
  const w = (m.size + margin * 2) * scale;
  const rgba = new Uint8ClampedArray(w * w * 4).fill(255);
  for (let y = 0; y < w; y++)
    for (let x = 0; x < w; x++) {
      const r = Math.floor(y / scale) - margin;
      const c = Math.floor(x / scale) - margin;
      if (r >= 0 && c >= 0 && r < m.size && c < m.size && m.dark[r][c]) rgba.fill(0, (y * w + x) * 4, (y * w + x) * 4 + 3);
    }
  return jsQR(rgba, w, w)?.data ?? null;
}

describe("QR codes", () => {
  it("encodes text, including Turkish and emoji, as UTF-8 that scanners read back", () => {
    for (const text of ["https://example.com/path?q=1", "Merhaba dünya! Çğıöşü İĞ", "Привет 👋", "1234567890"]) {
      for (const ecc of ["L", "H"] as const) expect(decode(makeQr(text, ecc)), `${text} ${ecc}`).toBe(text);
    }
  });

  it("uses a bigger code for more data or more error correction", () => {
    expect(makeQr("hi", "L").size).toBe(21);
    expect(makeQr("x".repeat(100), "H").size).toBeGreaterThan(makeQr("x".repeat(100), "L").size);
  });

  it("refuses text that doesn't fit", () => {
    expect(() => makeQr("x".repeat(3000), "H")).toThrow(expect.objectContaining({ code: "qr_too_long" }));
  });

  it("builds Wi-Fi, e-mail and phone content", () => {
    expect(wifiPayload('My;Net"', "p@ss:w,rd\\", "WPA", false)).toBe(String.raw`WIFI:T:WPA;S:My\;Net\";P:p@ss\:w\,rd\\;;`);
    expect(wifiPayload("Cafe", "ignored", "nopass", true)).toBe("WIFI:T:nopass;S:Cafe;H:true;;");
    expect(emailPayload(" a@b.co ", "Hi there", "Line 1\nLine 2 & more")).toBe("mailto:a@b.co?subject=Hi%20there&body=Line%201%0ALine%202%20%26%20more");
    expect(emailPayload("a@b.co", "", "")).toBe("mailto:a@b.co");
    expect(phonePayload("+90 (532) 123-45-67")).toBe("tel:+905321234567");
    expect(decode(makeQr(wifiPayload("Ağ", "şifre", "WPA", false), "M"))).toBe("WIFI:T:WPA;S:Ağ;P:şifre;;");
  });

  it("draws an SVG of the right size with safe colours", () => {
    const svg = toSvg(makeQr("hi", "L"), { margin: 4, foreground: "#112233", background: 'red" onload="x' });
    expect(svg).toContain('viewBox="0 0 29 29"');
    expect(svg).toContain('fill="#112233"');
    expect(svg).not.toContain("onload");
  });

  it("warns about colours scanners struggle with", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21);
    expect(colourProblem("#000000", "#ffffff")).toBeNull();
    expect(colourProblem("#ffffff", "#000000")).toBe("inverted");
    expect(colourProblem("#777777", "#999999")).toBe("low_contrast");
  });
});

describe("decodeText", () => {
  it("reads UTF-8 and UTF-16 text and refuses binary files", async () => {
    const { decodeText } = await import("@/tools/text/read-text-file");
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode("Şişli")]))).toEqual({ ok: true, text: "Şişli" });
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x5e, 0x01, 0x69, 0x00]))).toEqual({ ok: true, text: "Şi" });
    expect(decodeText(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0x01]))).toEqual({ ok: false, reason: "not_text" });
  });
});

describe("jsonStats", () => {
  it("describes a document", async () => {
    const { jsonStats } = await import("@/tools/dev/json-format");
    expect(jsonStats(parseJson('{"a":[1,{"b":null}],"c":"x"}').root)).toEqual({ type: "object", values: 6, depth: 3 });
    expect(jsonStats(parseJson("[]").root)).toEqual({ type: "array", values: 1, depth: 1 });
    expect(jsonStats(parseJson("-1.5e3").root)).toEqual({ type: "number", values: 1, depth: 0 });
    expect(jsonStats(parseJson('"s"').root).type).toBe("string");
    const deep = "[".repeat(1000) + "]".repeat(1000);
    expect(jsonStats(parseJson(deep).root).depth).toBe(1000);
  });
});
