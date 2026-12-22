import { describe, expect, it } from "vitest";
import { charStats, paragraphs, readingSeconds, sentences, smsInfo, splitDuration, summarize } from "@/tools/text/counters";
import { extractEmails, extractPhones, extractUrls } from "@/tools/text/extract";

const O = { unique: true, sort: false };

describe("character counts", () => {
  it("counts graphemes, code points, UTF-16 units and UTF-8 bytes", () => {
    const s = charStats("Aé 👍🏽\n1!");
    expect(s).toMatchObject({ graphemes: 7, noSpaces: 5, codePoints: 8, utf16: 10, letters: 2, digits: 1, spaces: 2, punctuation: 1, emoji: 1, lineBreaks: 1 });
    expect(s.utf8Bytes).toBe(1 + 2 + 1 + 8 + 1 + 1 + 1);
  });

  it("computes SMS segments for GSM-7 and UCS-2", () => {
    expect(smsInfo("")).toMatchObject({ segments: 0, remaining: 160 });
    expect(smsInfo("a".repeat(160))).toMatchObject({ encoding: "gsm7", segments: 1, remaining: 0 });
    expect(smsInfo("a".repeat(161))).toMatchObject({ segments: 2, perSegment: 153, remaining: 145 });
    expect(smsInfo("€".repeat(80))).toMatchObject({ encoding: "gsm7", units: 160, segments: 1 });
    const tr = smsInfo("Merhaba, nasılsın?");
    expect(tr).toMatchObject({ encoding: "ucs2", units: 18, segments: 1, remaining: 52, nonGsm: ["ı"] });
    expect(smsInfo("ş".repeat(71))).toMatchObject({ segments: 2, perSegment: 67 });
    expect(smsInfo("👍").units).toBe(2);
  });
});

describe("sentences and paragraphs", () => {
  const text = "Dr. Smith arrived. He was late, i.e. J. Doe was!\nShopping list\n\nSecond paragraph has one sentence here.";
  it("splits sentences, also at line breaks", () => {
    expect(sentences(text).map((s) => s.text)).toEqual(["Dr. Smith arrived.", "He was late, i.e. J. Doe was!", "Shopping list", "Second paragraph has one sentence here."]);
  });
  it("splits paragraphs and summarises lengths", () => {
    const p = paragraphs(text);
    expect(p.map((x) => [x.words, x.sentences])).toEqual([
      [12, 3],
      [6, 1],
    ]);
    expect(summarize(p, 7)).toEqual({ count: 2, totalWords: 18, average: 9, median: 9, longest: 12, over: [0] });
    expect(summarize([], 5)).toMatchObject({ count: 0, average: 0, median: 0, longest: 0 });
  });
});

describe("reading time", () => {
  it("rounds up to whole seconds", () => {
    expect(readingSeconds(0, 230)).toBe(0);
    expect(readingSeconds(230, 230)).toBe(60);
    expect(readingSeconds(231, 230)).toBe(61);
    expect(readingSeconds(10, 0)).toBe(0);
    expect(splitDuration(3909)).toEqual({ h: 1, m: 5, s: 9 });
  });
});

describe("extractors", () => {
  it("finds emails in prose and de-duplicates by address", () => {
    const t = "Write to Ayşe.Yılmaz@Örnek.com.tr, or <sales@example.com>. CC: SALES@EXAMPLE.COM; mailto:info@x.io. Not: a@b, x@@y.com, bad..dots@ex.com, user@host.c, me@site.com.au.";
    expect(extractEmails(t, { ...O, lowercase: false }).map((h) => h.email)).toEqual(["Ayşe.Yılmaz@örnek.com.tr", "sales@example.com", "info@x.io", "me@site.com.au"]);
    expect(extractEmails(t, { unique: false, sort: true, lowercase: true }).map((h) => h.email)).toContain("sales@example.com");
    expect(extractEmails("a@b.co a@b.co", { unique: false, sort: false, lowercase: false })).toHaveLength(2);
  });

  it("finds URLs and trims surrounding punctuation", () => {
    const t = "See https://example.com/a?b=1&c=2. Also (www.test.org/page), https://en.wikipedia.org/wiki/Foo_(bar) and “https://x.dev/”! user@mail.com http://localhost:3000/x http://nodot/";
    expect(extractUrls(t, { ...O, hostsOnly: false }).map((h) => h.url)).toEqual([
      "https://example.com/a?b=1&c=2",
      "www.test.org/page",
      "https://en.wikipedia.org/wiki/Foo_(bar)",
      "https://x.dev/",
      "http://localhost:3000/x",
    ]);
    expect(extractUrls("https://a.com/1 https://a.com/2 https://b.com", { unique: true, sort: true, hostsOnly: true }).map((h) => h.url)).toEqual(["a.com", "b.com"]);
  });

  it("finds phone candidates and skips dates, IPs and decimals", () => {
    const t = "Call +90 532 123 45 67 or (0212) 555-1234, 0090 532 123 45 67 again. Date 2026-12-23, 23.12.2026, IP 192.168.1.10, price 1234.56, code 12345, US 555.123.4567";
    const hits = extractPhones(t, O);
    expect(hits.map((h) => h.normalized)).toEqual(["+905321234567", "02125551234", "5551234567"]);
    expect(hits[0]).toMatchObject({ international: true, digits: 12 });
  });
});

describe("SMS character list", () => {
  it("doesn't list invisible joiners and variation selectors", () => {
    expect(smsInfo("ok 🌤️").nonGsm).toEqual(["🌤"]);
    expect(smsInfo("é").encoding).toBe("ucs2");
  });
});
