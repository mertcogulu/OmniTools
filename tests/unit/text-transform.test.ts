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

describe("cleaning tools", () => {
  it("turns HTML into readable text without running or loading anything", () => {
    const html = `<!doctype html><html><head><title>x</title><style>p{color:red}</style></head><body>
      <h1>Caf&eacute; &amp; Bar</h1><!-- hidden --><p>Hello<br>world &#8212; &#x1F600; &nbsp;ok</p>
      <script>alert(1)</script><ul><li>One</li><li>Two &lt;3</li></ul><img src="https://example.com/x.png" onerror="x()"></body></html>`;
    // &eacute; is not in the common list, so it stays as written.
    expect(t(html, "strip-html")).toBe("Caf&eacute; & Bar\n\nHello\nworld — 😀 \u00a0ok\n\nOne\nTwo <3");
    expect(t("<b>bold</b> &amp;", "strip-html", { decodeEntities: false })).toBe("bold &amp;");
    expect(t("<p>a</p><p>b</p>", "strip-html", { htmlBreaks: false })).toBe("ab");
    expect(t("<div>a</div><div>b</div>line<br>next<br><br>para<table><tr><td>1</td><td>2</td></tr></table>end", "strip-html")).toBe(
      "a\nb\nline\nnext\n\npara\n1\n2\n\nend",
    );
    expect(t("5 < 6 and 7 > 3", "strip-html")).toBe("5 < 6 and 7 > 3");
    expect(t("unclosed <script>alert(1)", "strip-html")).toBe("unclosed");
  });

  it("strips accents from Latin and Greek, not from Cyrillic letters", () => {
    expect(t("Şırnak'ta güzel bir gün, Çağrı! Ä Ö Ü ß ø Łódź", "strip-accents")).toBe("Sirnak'ta guzel bir gun, Cagri! A O U ss o Lodz");
    expect(t("ıß", "strip-accents", { specialLetters: false })).toBe("ıß");
    expect(t("Ελληνικά ἀρχή", "strip-accents")).toBe("Ελληνικα αρχη");
    expect(t("Йошкар-Ола, ёлка", "strip-accents")).toBe("Йошкар-Ола, ёлка");
    expect(t("👍🏽 e\u0301", "strip-accents")).toBe("👍🏽 e");
  });

  it("normalizes Unicode forms", () => {
    const composed = "\u00e9";
    const decomposed = "e\u0301";
    expect(t(decomposed, "unicode-normalize", { normalForm: "NFC" })).toBe(composed);
    expect(t(composed, "unicode-normalize", { normalForm: "NFD" })).toBe(decomposed);
    expect(t("ﬁ ① Ｈ", "unicode-normalize", { normalForm: "NFKC" })).toBe("fi 1 H");
  });

  it("numbers lines", () => {
    expect(t("a\nb\n\nc\n", "number-lines")).toBe("1. a\n2. b\n3. \n4. c\n");
    expect(t("a\n\nb", "number-lines", { numberSkipEmpty: true, numberSeparator: ") " })).toBe("1) a\n\n2) b");
    const ten = Array.from({ length: 10 }, (_, i) => `x${i}`).join("\n");
    expect(t(ten, "number-lines", { numberPad: true, numberSeparator: "\t" }).split("\n")[0]).toBe("01\tx0");
    expect(t("a\nb", "number-lines", { numberStart: 99, numberPad: true })).toBe("099. a\n100. b");
  });

  it("finds and replaces plain text safely", () => {
    const r = transformText("Cat cat CAT concat", "find-replace", { find: "cat", replace: "dog" });
    expect(r.text).toBe("dog dog dog condog");
    expect(r.replacements).toBe(4);
    expect(t("Cat cat CAT concat", "find-replace", { find: "cat", replace: "dog", matchCase: true })).toBe("Cat dog CAT condog");
    expect(t("cat concat çatı cat_x", "find-replace", { find: "cat", replace: "dog", wholeWord: true })).toBe("dog concat çatı cat_x");
    expect(t("ağaç ağaçlar", "find-replace", { find: "ağaç", replace: "tree", wholeWord: true })).toBe("tree ağaçlar");
    // Special characters are literal, in the search and in the replacement.
    expect(t("a.b a+b (x)", "find-replace", { find: "a.b", replace: "$&$1" })).toBe("$&$1 a+b (x)");
    expect(t("(x)", "find-replace", { find: "(x)", replace: "y" })).toBe("y");
    expect(transformText("abc", "find-replace", { find: "" })).toMatchObject({ text: "abc", replacements: 0 });
    const t0 = performance.now();
    t("a".repeat(100_000), "find-replace", { find: "aaaaaaaaaaaaaaaaaaaaaaaaaab", replace: "x" });
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});

describe("encoders and decoders", () => {
  const r = (text: string, mode: Parameters<typeof transformText>[1], o: Parameters<typeof transformText>[2] = {}) => transformText(text, mode, o);

  it("encodes and decodes Base64 as UTF-8", () => {
    expect(t("Merhaba dünya 👋", "base64-encode")).toBe("TWVyaGFiYSBkw7xueWEg8J+Riw==");
    expect(t("Merhaba dünya 👋", "base64-encode", { base64UrlSafe: true })).toBe("TWVyaGFiYSBkw7xueWEg8J-Riw");
    expect(t("TWVyaGFiYSBkw7xueWEg8J+Riw==", "base64-decode")).toBe("Merhaba dünya 👋");
    expect(t("TWVyaGFiYSBkw7xueWEg8J-Riw", "base64-decode")).toBe("Merhaba dünya 👋");
    expect(t("  TWVy\n aGFi YQ== ", "base64-decode")).toBe("Merhaba");
    expect(t("data:text/plain;base64,aGk=", "base64-decode")).toBe("hi");
    expect(r("not base64!", "base64-decode")).toMatchObject({ text: "", error: "bad_base64" });
    expect(r("QUJDR", "base64-decode")).toMatchObject({ error: "bad_base64" });
    expect(r("/w==", "base64-decode")).toMatchObject({ error: "not_utf8" });
    const big = "ş".repeat(300_000);
    expect(t(t(big, "base64-encode"), "base64-decode")).toBe(big);
  });

  it("encodes and decodes URLs", () => {
    expect(t("a b&c=ş/?", "url-encode")).toBe("a%20b%26c%3D%C5%9F%2F%3F");
    expect(t("a b&c", "url-encode", { urlForm: true })).toBe("a+b%26c");
    expect(t("https://example.com/ş yol?q=a b&x=1", "url-encode", { urlWhole: true })).toBe("https://example.com/%C5%9F%20yol?q=a%20b&x=1");
    expect(t("a+b%20c%C5%9F", "url-decode")).toBe("a b cş");
    expect(t("a+b", "url-decode", { urlPlusIsSpace: false })).toBe("a+b");
    expect(r("100%", "url-decode")).toMatchObject({ text: "", error: "bad_percent" });
    expect(r("%C5", "url-decode")).toMatchObject({ error: "bad_percent" });
    expect(r("\ud800", "url-encode")).toMatchObject({ error: "bad_text" });
  });

  it("encodes and decodes HTML entities", () => {
    expect(t(`<a href="x">Tom & 'Jerry'</a>`, "html-encode")).toBe("&lt;a href=&quot;x&quot;&gt;Tom &amp; &#39;Jerry&#39;&lt;/a&gt;");
    expect(t("Çay ☕ é", "html-encode", { htmlEncodeAll: true })).toBe("&#xC7;ay &#x2615; &#xE9;");
    expect(t("&lt;b&gt; &amp;amp; &#x1F600; &copy;", "html-decode")).toBe("<b> &amp; 😀 ©");
    expect(t("&hearts;", "html-decode", { htmlDecoder: (s) => s.replace("&hearts;", "♥") })).toBe("♥");
  });
});
