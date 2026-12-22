import { describe, expect, it } from "vitest";
import { cookieIssues, expiry, inspectCookies, parseCookieHeader, parseSetCookie } from "@/tools/web/cookies";
import { canonicalName, formatHeaders, parseHeaders, securityCheck } from "@/tools/web/headers";
import { parseMac, parseMacs } from "@/tools/web/mac";
import { slugify, DEFAULT_SLUG } from "@/tools/web/slug";

describe("MAC addresses", () => {
  it("accepts the common notations and formats them", () => {
    for (const s of ["00:1a:2B:3c:4D:5e", "00-1A-2B-3C-4D-5E", "001a.2b3c.4d5e", "001A2B3C4D5E"]) {
      const r = parseMac(s);
      expect(r.ok && r.formats).toEqual({ colon: "00:1A:2B:3C:4D:5E", hyphen: "00-1A-2B-3C-4D-5E", dot: "001a.2b3c.4d5e", bare: "001A2B3C4D5E" });
    }
    const r = parseMac("00:1A:2B:3C:4D:5E");
    expect(r.ok && [r.notation, r.oui, r.multicast, r.local]).toEqual(["colon", "00:1A:2B", false, false]);
  });

  it("reads the multicast and locally administered bits", () => {
    const local = parseMac("DA:A1:19:00:00:01");
    expect(local.ok && [local.multicast, local.local]).toEqual([false, true]);
    const multi = parseMac("01:00:5E:00:00:FB");
    expect(multi.ok && [multi.multicast, multi.local]).toEqual([true, false]);
    const b = parseMac("FF:FF:FF:FF:FF:FF");
    expect(b.ok && [b.broadcast, b.multicast]).toEqual([true, true]);
    const z = parseMac("00:00:00:00:00:00");
    expect(z.ok && z.zero).toBe(true);
  });

  it("explains invalid input", () => {
    expect(parseMacs("00:1A:2B:3C:4D\n00:1A:2B:3C:4D:5G\n00:1A-2B:3C:4D:5E\n\n").map((r) => !r.ok && r.error)).toEqual(["length", "chars", "separators"]);
  });
});

describe("slugs", () => {
  const s = (t: string, o = {}) => slugify(t, { ...DEFAULT_SLUG, ...o }).slug;
  it("transliterates Turkish, Cyrillic and accented Latin", () => {
    expect(s("İstanbul'da Çok Güzel Şeyler: Ağaç & Işık!")).toBe("istanbulda-cok-guzel-seyler-agac-isik");
    expect(s("Щука и ёжик — Привет, мир")).toBe("shchuka-i-yozhik-privet-mir");
    expect(s("Crème brûlée, Straße, Æsir, Łódź")).toBe("creme-brulee-strasse-aesir-lodz");
    expect(s("  10 Tips   for 2026 ")).toBe("10-tips-for-2026");
  });
  it("applies the options and counts dropped characters", () => {
    expect(s("Hello World", { separator: "_", lowercase: false })).toBe("Hello_World");
    expect(s("the quick brown fox jumps", { maxLength: 16 })).toBe("the-quick-brown");
    expect(s("supercalifragilistic", { maxLength: 5 })).toBe("super");
    expect(s("Привет, Мир", { unicode: true })).toBe("привет-мир");
    expect(slugify("東京 tower", DEFAULT_SLUG)).toEqual({ slug: "tower", dropped: 2 });
  });
});

describe("HTTP headers", () => {
  const raw = "HTTP/2 200 OK\ncontent-type: text/html; charset=utf-8\nSet-Cookie: a=1\nset-cookie: b=2\nX-Long: one\n  two\nContent-Type: text/plain\nbad line\nBad Name: x\n";
  it("parses the start line, folding, duplicates and problems", () => {
    const p = parseHeaders(raw);
    expect(p.startLine).toBe("HTTP/2 200 OK");
    expect(p.kind).toBe("response");
    expect(p.headers.map((h) => h.name)).toEqual(["content-type", "Set-Cookie", "set-cookie", "X-Long", "Content-Type", "Bad Name"]);
    expect(p.headers[3].value).toBe("one two");
    expect(p.problems).toEqual([
      { line: 8, kind: "no_colon" },
      { line: 9, kind: "bad_name", name: "Bad Name" },
      { line: 7, kind: "duplicate", name: "Content-Type" },
    ]);
  });
  it("formats as text, JSON, curl and fetch", () => {
    const p = parseHeaders("accept: */*\nx-name: it's\nset-cookie: a=1\nset-cookie: b=2");
    expect(formatHeaders(p, { output: "text", nameCase: "canonical", sort: true, dropPseudo: true })).toBe("Accept: */*\nSet-Cookie: a=1\nSet-Cookie: b=2\nX-Name: it's");
    expect(JSON.parse(formatHeaders(p, { output: "json", nameCase: "keep", sort: false, dropPseudo: true }))).toEqual({ accept: "*/*", "x-name": "it's", "set-cookie": ["a=1", "b=2"] });
    expect(formatHeaders(parseHeaders("x-name: it's"), { output: "curl", nameCase: "keep", sort: false, dropPseudo: true })).toBe(`-H 'x-name: it'\\''s'`);
    expect(formatHeaders(parseHeaders(":method: GET\nAccept: a\naccept: b"), { output: "fetch", nameCase: "lower", sort: false, dropPseudo: false })).toBe('headers: {\n  "accept": "a, b"\n}');
    expect(canonicalName("www-authenticate")).toBe("WWW-Authenticate");
    expect(canonicalName("x-request-id")).toBe("X-Request-Id");
  });
  it("detects the request kind and security headers", () => {
    expect(parseHeaders("GET /a HTTP/1.1\nHost: x").kind).toBe("request");
    expect(parseHeaders(":status: 204").kind).toBe("response");
    const sec = securityCheck(parseHeaders("Content-Security-Policy: default-src 'self'; frame-ancestors 'none'\nX-Content-Type-Options: nosniff"));
    expect(sec).toEqual({
      "strict-transport-security": false,
      "content-security-policy": true,
      "x-content-type-options": true,
      "frame-protection": true,
      "referrer-policy": false,
      "permissions-policy": false,
    });
  });
});

describe("cookies", () => {
  const now = Date.UTC(2026, 11, 22, 12, 0, 0);
  it("parses attributes", () => {
    const c = parseSetCookie("Set-Cookie: sid=abc=def; Path=/; Domain=.example.com; Max-Age=3600; Secure; HttpOnly; SameSite=lax; Partitioned; Foo=bar");
    expect([c.name, c.value, c.path, c.domain, c.maxAge, c.secure, c.httpOnly, c.sameSite, c.partitioned, c.unknown]).toEqual(["sid", "abc=def", "/", ".example.com", 3600, true, true, "Lax", true, ["Foo=bar"]]);
    expect(expiry(c, now)).toEqual({ kind: "at", date: new Date(now + 3_600_000), capped: false, from: "max-age" });
    expect(cookieIssues(c, now)).toEqual(["domain_dot"]);
  });
  it("flags what browsers reject or treat specially", () => {
    const issues = (s: string) => cookieIssues(parseSetCookie(s), now);
    expect(issues("a=1; SameSite=None")).toEqual(["samesite_none_insecure", "not_httponly"]);
    expect(issues("__Host-id=1; Secure; Path=/app; SameSite=Strict; HttpOnly")).toEqual(["host_prefix"]);
    expect(issues("__Secure-id=1; SameSite=Lax; HttpOnly")).toEqual(["secure_prefix", "not_secure"]);
    expect(issues("a=1; Secure; HttpOnly; SameSite=Strict; Expires=Thu, 01 Jan 1970 00:00:00 GMT")).toEqual(["deletes"]);
    expect(issues("a=1; Secure; HttpOnly; SameSite=Lax; Max-Age=63072000")).toEqual(["capped"]);
    expect(issues("a=1; Secure; HttpOnly; SameSite=sometimes; Expires=never; Max-Age=1h")).toEqual(["samesite_invalid", "bad_expires", "bad_max_age"]);
    expect(issues("a b=1; Secure; HttpOnly; SameSite=Lax")).toEqual(["bad_name"]);
    expect(issues("a=1; Secure; HttpOnly")).toEqual(["samesite_missing"]);
    const both = parseSetCookie("a=1; Max-Age=60; Expires=Wed, 01 Jan 2031 00:00:00 GMT");
    expect(expiry(both, now)).toMatchObject({ kind: "at", from: "max-age" });
    expect(expiry(parseSetCookie("a=1"), now)).toEqual({ kind: "session" });
  });
  it("reads request Cookie headers and decides the input kind", () => {
    expect(parseCookieHeader("Cookie: a=1; b=x=y; a=2")).toEqual([
      { name: "a", value: "1", duplicate: false },
      { name: "b", value: "x=y", duplicate: false },
      { name: "a", value: "2", duplicate: true },
    ]);
    expect(inspectCookies("cookie: a=1").kind).toBe("cookie");
    expect(inspectCookies("a=1\nb=2").kind).toBe("set-cookie");
    expect(inspectCookies("  \n").kind).toBe("empty");
  });
});
