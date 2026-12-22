import { describe, expect, it } from "vitest";
import { buildUrl, buildUtmUrl, parseUrl, queryParams, stripTracking, stripTrackingLines, toUrl } from "@/tools/url/url";

describe("URL parser", () => {
  it("splits a full URL into parts", () => {
    const p = parseUrl("https://user:p%40ss@Example.com:8080/a/b%20c/?q=caf%C3%A9&x=1+2&flag&q=2#top%20part")!;
    expect(p.protocol).toBe("https:");
    expect([p.username, p.password]).toEqual(["user", "p@ss"]);
    expect([p.hostname, p.port, p.effectivePort]).toEqual(["example.com", "8080", "8080"]);
    expect(p.origin).toBe("https://example.com:8080");
    expect(p.segments).toEqual(["a", "b c"]);
    expect(p.params.map((q) => [q.key, q.value])).toEqual([
      ["q", "café"],
      ["x", "1 2"],
      ["flag", ""],
      ["q", "2"],
    ]);
    expect(p.hash).toBe("top part");
  });

  it("adds https:// to bare hosts, and rejects junk", () => {
    expect(parseUrl("example.com/path")).toMatchObject({ addedScheme: true, hostname: "example.com", effectivePort: "443" });
    expect(parseUrl("mailto:a@b.c")).toMatchObject({ protocol: "mailto:", origin: "" });
    for (const bad of ["", "not a url", "hello", "http://"]) expect(toUrl(bad), bad).toBeNull();
    expect(queryParams("?a=%E0%A4%A")[0].value).toBe("%E0%A4%A"); // malformed escapes are kept
  });
});

describe("tracking removal", () => {
  const url = "https://shop.example/p?id=7&utm_source=news&UTM_Medium=email&fbclid=abc&color=red%20dark#reviews";
  it("removes only utm_* or all known trackers, keeping the rest exactly", () => {
    expect(stripTracking(url, "utm")).toEqual({ url: "https://shop.example/p?id=7&fbclid=abc&color=red%20dark#reviews", removed: ["utm_source", "UTM_Medium"] });
    expect(stripTracking(url, "tracking")!.url).toBe("https://shop.example/p?id=7&color=red%20dark#reviews");
    expect(stripTracking("https://a.example/?utm_source=x#h", "utm")!.url).toBe("https://a.example/#h");
    expect(stripTracking("https://a.example/x?b=1", "utm")).toEqual({ url: "https://a.example/x?b=1", removed: [] });
  });

  it("cleans many lines and leaves other text alone", () => {
    const r = stripTrackingLines(`${url}\nnot a url\n\nhttps://b.example/?gclid=1&k=v`, "tracking");
    expect(r.text).toBe("https://shop.example/p?id=7&color=red%20dark#reviews\nnot a url\n\nhttps://b.example/?k=v");
    expect([r.urls, r.changed, r.removed]).toEqual([2, 2, 4]);
  });
});

describe("builders", () => {
  it("builds query strings with %-encoding and replaces same-named keys", () => {
    expect(buildUrl("https://api.example/search?page=1&q=old", [{ key: "q", value: "a b&c" }, { key: "lang", value: "tr" }])).toBe(
      "https://api.example/search?page=1&q=a%20b%26c&lang=tr",
    );
    expect(buildUrl("", [{ key: "a", value: "1" }, { key: "", value: "skip" }])).toBe("?a=1");
    expect(buildUrl("https://x.example/#frag", [{ key: "k", value: "ü" }])).toBe("https://x.example/?k=%C3%BC#frag");
    expect(buildUrl("no url here", [])).toBeNull();
  });

  it("builds UTM campaign URLs", () => {
    expect(buildUtmUrl("https://site.example/landing?ref=1&utm_source=old", { source: "newsletter", medium: "email", campaign: "spring sale", term: " " })).toBe(
      "https://site.example/landing?ref=1&utm_source=newsletter&utm_medium=email&utm_campaign=spring%20sale",
    );
    expect(buildUtmUrl("site.example", { source: "x" })).toBe("https://site.example/?utm_source=x");
    expect(buildUtmUrl("", { source: "x" })).toBeNull();
  });
});
