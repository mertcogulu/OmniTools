import qrcode from "qrcode-generator";
import { describe, expect, it } from "vitest";
import { classify, icsDate } from "@/tools/qr/qr-content";
import { alignmentPositions, decodeGrid, decodeQr, ecBlocks, FORMAT_WORDS, parseSegments, rsCorrect, toLuma, totalCodewords, VERSION_WORDS, type EcLevel } from "@/tools/qr/qr-decode";
import { emailPayload, eventPayload, makeQr, phonePayload, smsPayload, vcardPayload, wifiPayload } from "@/tools/qr/qr";
import { photograph, rgba, type Shot } from "../helpers/qr-images";

const LEVELS: EcLevel[] = ["L", "M", "Q", "H"];

/** A code from the generator library at a fixed version and level. */
function library(version: number, level: EcLevel, add: (q: ReturnType<typeof qrcode>) => void) {
  const q = qrcode(version as Parameters<typeof qrcode>[0], level);
  add(q);
  q.make();
  const size = q.getModuleCount();
  return { size, dark: (x: number, y: number) => q.isDark(y, x) };
}

/** RS error correction codewords, for building test blocks. */
function rsEncode(data: number[], ec: number): number[] {
  const exp: number[] = [];
  const log: number[] = [];
  for (let i = 0, x = 1; i < 255; i++, x = x & 0x80 ? ((x << 1) ^ 0x11d) & 0xff : x << 1) {
    exp[i] = x;
    log[x] = i;
  }
  const mul = (a: number, b: number) => (a && b ? exp[(log[a]! + log[b]!) % 255]! : 0);
  let gen = [1];
  for (let i = 0; i < ec; i++) {
    const next = new Array<number>(gen.length + 1).fill(0);
    gen.forEach((g, j) => {
      next[j]! ^= g;
      next[j + 1]! ^= mul(g, exp[i]!);
    });
    gen = next;
  }
  const rem = [...data, ...new Array<number>(ec).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const c = rem[i]!;
    if (c) gen.forEach((g, j) => (rem[i + j]! ^= mul(g, c)));
  }
  return rem.slice(data.length);
}

const read = (size: number, dark: (x: number, y: number) => boolean, shot: Shot = {}) => {
  const p = photograph(size, dark, shot);
  return decodeQr(toLuma(rgba(p), p.width, p.height));
};

describe("QR structure", () => {
  it("has block tables that fill every version exactly, at every level", () => {
    for (let v = 1; v <= 40; v++)
      for (const level of LEVELS) {
        const { ec, groups } = ecBlocks(v, level);
        expect(groups.reduce((n, d) => n + d + ec, 0), `version ${v} ${level}`).toBe(totalCodewords(v));
      }
    expect([1, 2, 7, 10, 40].map(totalCodewords)).toEqual([26, 44, 196, 346, 3706]);
  });

  it("places alignment patterns and computes format and version words as the standard lists them", () => {
    expect(alignmentPositions(1)).toEqual([]);
    expect(alignmentPositions(2)).toEqual([6, 18]);
    expect(alignmentPositions(7)).toEqual([6, 22, 38]);
    expect(alignmentPositions(32)).toEqual([6, 34, 60, 86, 112, 138]);
    expect(alignmentPositions(40)).toEqual([6, 30, 58, 86, 114, 142, 170]);
    // Level L (bits 01), mask 0; level H (10), mask 7.
    expect(FORMAT_WORDS[0b01000]).toBe(0b111011111000100);
    expect(FORMAT_WORDS[0b10111]).toBe(0b000100000111011);
    expect(VERSION_WORDS[0]).toBe(0x07c94);
    expect(VERSION_WORDS[33]).toBe(0x28c69);
  });

  it("corrects up to half the error-correction codewords of a block, and says when it can't", () => {
    const data = Array.from({ length: 30 }, (_, i) => (i * 37 + 11) & 0xff);
    const ec = 16;
    const block = Uint8Array.from([...data, ...rsEncode(data, ec)]);
    expect(rsCorrect(block.slice(), ec)).toBe(0);
    const bad = block.slice();
    for (const [i, v] of [
      [0, 0xff],
      [5, 1],
      [17, 0x80],
      [29, 3],
      [33, 0x55],
      [40, 9],
      [44, 200],
      [45, 77],
    ] as const)
      bad[i]! ^= v;
    expect(rsCorrect(bad, ec)).toBe(8);
    expect(bad).toEqual(block);
    const worse = block.slice();
    for (let i = 0; i < 12; i++) worse[i * 3]! ^= 0x5a;
    expect(rsCorrect(worse, ec)).toBe(-1);
  });
});

describe("QR decoding", () => {
  it("reads every version at every level, filled to capacity", () => {
    for (let v = 1; v <= 40; v++)
      for (const level of LEVELS) {
        const { groups } = ecBlocks(v, level);
        const capacity = Math.floor((groups.reduce((n, d) => n + d, 0) * 8 - 4 - (v <= 9 ? 8 : 16)) / 8);
        const text = Array.from({ length: capacity }, (_, i) => String.fromCharCode(33 + ((i * 7 + v) % 90))).join("");
        const { size, dark } = library(v, level, (q) => q.addData(text, "Byte"));
        const got = decodeGrid(dark, size);
        expect(got?.text, `version ${v} ${level}`).toBe(text);
        expect(got?.version).toBe(v);
        expect(got?.ecLevel).toBe(level);
      }
  });

  it("reads numeric, alphanumeric and byte segments together", () => {
    const { size, dark } = library(5, "M", (q) => {
      q.addData("0123456789012", "Numeric");
      q.addData("HELLO WORLD $%*+-./:", "Alphanumeric");
      q.addData("and bytes", "Byte");
    });
    expect(decodeGrid(dark, size)?.text).toBe("0123456789012HELLO WORLD $%*+-./:and bytes");
  });

  it("parses kanji, ECI-switched bytes and structured append", () => {
    const bits: number[] = [];
    const put = (v: number, n: number) => {
      for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1);
    };
    put(3, 4);
    put(0x21, 8);
    put(0x5a, 8);
    put(8, 4);
    put(2, 8);
    put(3487, 13);
    put(6826, 13);
    put(7, 4);
    put(7, 8);
    put(4, 4);
    put(2, 8);
    put(0xb6, 8);
    put(0xd0, 8);
    put(0, 4);
    while (bits.length % 8) bits.push(0);
    const bytes = Uint8Array.from({ length: bits.length / 8 }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8).join(""), 2));
    expect(parseSegments(bytes, 1)).toEqual({ text: "点茗Жа", eci: 7, sequence: [3, 2] });
  });

  it("reads UTF-8 text from the site's own generator, and corrects damaged modules", () => {
    const text = "Merhaba dünya — İstanbul’dan selam 😀";
    const m = makeQr(text, "H");
    const dark = (x: number, y: number) => m.dark[y]![x]!;
    expect(decodeGrid(dark, m.size)?.text).toBe(text);
    // Scratch a band across the middle of the symbol.
    const damaged = (x: number, y: number) => (y >= Math.floor(m.size / 2) && y < Math.floor(m.size / 2) + 3 && x > 10 && x < m.size - 10 ? !dark(x, y) : dark(x, y));
    const got = decodeGrid(damaged, m.size);
    expect(got?.text).toBe(text);
    expect(got!.corrected).toBeGreaterThan(0);
  });

  it("finds codes in pictures: turned, tilted, noisy, unevenly lit, inverted and mirrored", () => {
    const small = library(2, "M", (q) => q.addData("https://example.org/a", "Byte"));
    const found = read(small.size, small.dark, { scale: 5 });
    expect(found?.text).toBe("https://example.org/a");
    // The corners lie on the drawn code: 4 quiet modules of 5 pixels in, 25 modules of 5 pixels wide.
    expect(found!.corners[0]!.x).toBeCloseTo(24, -0.5);
    expect(found!.corners[2]!.x - found!.corners[0]!.x).toBeCloseTo(125, -0.5);

    const mid = library(4, "Q", (q) => q.addData("Tulyra reads this upside down too", "Byte"));
    for (const rotate of [33, 90, 180, 251]) expect(read(mid.size, mid.dark, { scale: 5, rotate })?.text, `${rotate}°`).toBe("Tulyra reads this upside down too");
    const tall = library(8, "M", (q) => q.addData("Version 8 carries version information".repeat(2), "Byte"));
    expect(read(tall.size, tall.dark, { scale: 4, keystone: 0.15, rotate: 8 })?.version).toBe(8);
    expect(read(mid.size, mid.dark, { scale: 4, noise: 40 })?.version).toBe(4);
    expect(read(mid.size, mid.dark, { scale: 4, shade: 60 })?.version).toBe(4);
    expect(read(mid.size, mid.dark, { scale: 4, invert: true })?.version).toBe(4);
    expect(read(mid.size, mid.dark, { scale: 4, mirror: true })?.version).toBe(4);
    expect(read(mid.size, mid.dark, { scale: 4, dark: 120, light: 170 })?.version).toBe(4);
    const big = library(25, "L", (q) => q.addData("x".repeat(1000), "Byte"));
    expect(read(big.size, big.dark, { scale: 3, rotate: 4 })?.text).toBe("x".repeat(1000));
  });

  it("finds nothing in a picture without a code", () => {
    let seed = 7;
    const data = Uint8Array.from({ length: 300 * 300 }, () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 24) & 0xff);
    expect(decodeQr({ width: 300, height: 300, data })).toBeNull();
    expect(decodeQr({ width: 200, height: 100, data: new Uint8Array(200 * 100).fill(255) })).toBeNull();
  });
});

describe("QR content", () => {
  it("recognises what the generators write", () => {
    expect(classify("https://example.org/path?q=1")).toEqual({ kind: "url", url: "https://example.org/path?q=1" });
    expect(classify(wifiPayload('Ev;Ağı:"5G"', "p@ss;word", "WPA", true))).toEqual({ kind: "wifi", ssid: 'Ev;Ağı:"5G"', password: "p@ss;word", security: "WPA", hidden: true });
    expect(classify(wifiPayload("Open", "", "nopass", false))).toEqual({ kind: "wifi", ssid: "Open", password: "", security: "nopass", hidden: false });
    expect(classify(emailPayload("a@example.org", "Merhaba & selam", "Satır 1\nSatır 2"))).toEqual({ kind: "email", to: "a@example.org", subject: "Merhaba & selam", body: "Satır 1\nSatır 2" });
    expect(classify(phonePayload("+90 (555) 123 45 67"))).toEqual({ kind: "phone", number: "+905551234567" });
    expect(classify(smsPayload("+90555", "Geliyorum: 5 dk"))).toEqual({ kind: "sms", number: "+90555", message: "Geliyorum: 5 dk" });
    expect(classify("geo:41.0082,28.9784?q=Istanbul")).toEqual({ kind: "geo", lat: 41.0082, lon: 28.9784 });
    const card = classify(vcardPayload({ firstName: "Ayşe", lastName: "Yılmaz", organization: "Tulyra; Ltd", mobile: "+90 555", email: "ayse@example.org" }));
    expect(card).toEqual({ kind: "vcard", name: "Ayşe Yılmaz", org: "Tulyra; Ltd", phones: ["+90 555"], emails: ["ayse@example.org"] });
    const event = eventPayload({ title: "Toplantı", location: "Ofis", start: "2026-05-01T14:00", end: "2026-05-01T15:30", allDay: false, description: "" });
    expect(event && classify(event)).toMatchObject({ kind: "event", summary: "Toplantı", location: "Ofis", start: "2026-05-01 14:00" });
    expect(classify("MATMSG:TO:b@example.org;SUB:Hi;BODY:There;;")).toEqual({ kind: "email", to: "b@example.org", subject: "Hi", body: "There" });
    expect(classify("MECARD:N:Doe,John;TEL:123;EMAIL:j@example.org;;")).toEqual({ kind: "vcard", name: "John Doe", org: "", phones: ["123"], emails: ["j@example.org"] });
    expect(classify("just some words")).toEqual({ kind: "text" });
    expect(classify("javascript:alert(1)")).toEqual({ kind: "text" });
    expect(icsDate("20260501T140000Z")).toBe("2026-05-01 14:00 UTC");
    expect(icsDate("20260501")).toBe("2026-05-01");
  });
});
