import { describe, expect, it } from "vitest";
import { canonicalize, canonicalizeAll, DEFAULT_CANONICAL } from "@/tools/web/canonical";
import { buildMeta, metaIssues, type MetaInput } from "@/tools/web/meta";
import { buildSitemap, isDate } from "@/tools/web/sitemap";

describe("sitemap", () => {
  it("writes escaped, de-duplicated URLs with optional fields", () => {
    const r = buildSitemap("https://example.com/\nhttps://example.com/a?x=1&y=2\n\nhttps://example.com/\nhttps://example.com/b#top", { lastmod: "2026-12-23", changefreq: "", priority: "0.8" });
    expect(r.urls).toEqual(["https://example.com/", "https://example.com/a?x=1&y=2", "https://example.com/b"]);
    expect(r.xml).toContain("<loc>https://example.com/a?x=1&amp;y=2</loc>\n    <lastmod>2026-12-23</lastmod>\n    <priority>0.8</priority>");
    expect(r.xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')).toBe(true);
    expect(r.issues).toEqual([
      { kind: "duplicate", line: 4, url: "https://example.com/" },
      { kind: "fragment", line: 5, url: "https://example.com/b#top" },
    ]);
  });
  it("flags bad input", () => {
    const r = buildSitemap("/relative\nhttps://a.com/\nhttps://b.com/x\nftp://a.com/f", { lastmod: "2026-02-30", changefreq: "weekly", priority: "2" });
    expect(r.issues).toEqual([
      { kind: "bad_url", line: 1, url: "/relative" },
      { kind: "other_host", line: 3, url: "https://b.com/x", host: "a.com" },
      { kind: "bad_url", line: 4, url: "ftp://a.com/f" },
      { kind: "bad_date" },
      { kind: "bad_priority" },
    ]);
    expect(r.xml).toContain("<changefreq>weekly</changefreq>");
    expect(r.xml).not.toContain("lastmod");
    expect(isDate("2024-02-29")).toBe(true);
    expect(buildSitemap("", { lastmod: "", changefreq: "", priority: "" }).xml).toBe("");
  });
});

const base: MetaInput = {
  title: "Free online tools — Tulyra",
  description: "Free tools that run in your browser: PDF, images, text and more. No sign-up, no uploads.",
  url: "https://example.com/",
  image: "https://example.com/og.png",
  imageAlt: "Tulyra logo",
  siteName: "Tulyra",
  locale: "en_US",
  type: "website",
  card: "summary_large_image",
  index: true,
  follow: true,
  twitter: "tulyra",
};

describe("meta tags", () => {
  it("writes title, description, canonical, Open Graph and card tags, escaped", () => {
    const html = buildMeta({ ...base, title: 'Tom & Jerry "quotes" <b>' });
    expect(html.split("\n")).toEqual([
      "<title>Tom &amp; Jerry &quot;quotes&quot; &lt;b&gt;</title>",
      `<meta name="description" content="${base.description}" />`,
      '<link rel="canonical" href="https://example.com/" />',
      "",
      '<meta property="og:type" content="website" />',
      '<meta property="og:title" content="Tom &amp; Jerry &quot;quotes&quot; &lt;b&gt;" />',
      `<meta property="og:description" content="${base.description}" />`,
      '<meta property="og:url" content="https://example.com/" />',
      '<meta property="og:site_name" content="Tulyra" />',
      '<meta property="og:locale" content="en_US" />',
      '<meta property="og:image" content="https://example.com/og.png" />',
      '<meta property="og:image:alt" content="Tulyra logo" />',
      "",
      '<meta name="twitter:card" content="summary_large_image" />',
      '<meta name="twitter:site" content="@tulyra" />',
    ]);
    expect(metaIssues(base)).toEqual([]);
  });
  it("adds robots only to restrict and reports problems", () => {
    expect(buildMeta({ ...base, index: false })).toContain('<meta name="robots" content="noindex, follow" />');
    expect(buildMeta({ ...base, follow: false })).toContain('content="index, nofollow"');
    expect(metaIssues({ ...base, title: "x".repeat(61), description: "short", url: "/page", image: "/og.png", locale: "tr-TR", twitter: "@bad handle", index: false })).toEqual([
      "title_long",
      "description_short",
      "bad_url",
      "relative_image",
      "bad_locale",
      "bad_twitter",
      "noindex",
    ]);
    expect(metaIssues({ ...base, title: " ", description: "y".repeat(161) })).toEqual(["no_title", "description_long"]);
  });
});

describe("canonical URLs", () => {
  const c = (u: string, o = {}) => canonicalize(u, { ...DEFAULT_CANONICAL, ...o });
  it("normalises with the defaults", () => {
    const r = c("http://WWW.Example.com:80/a/./b/../index.html?id=7&utm_source=x&fbclid=y#top");
    expect(r.ok && r.url).toBe("https://www.example.com/a/?id=7");
    expect(r.ok && r.changes).toEqual(["dot_segments", "port", "https", "index", "tracking", "fragment"]);
  });
  it("applies the options", () => {
    const r1 = c("https://www.example.com/Shop/Item/?b=2&a=1", { www: "remove", slash: "remove", sortQuery: true, lowerPath: true });
    expect(r1.ok && r1.url).toBe("https://example.com/shop/item?a=1&b=2");
    expect(r1.ok && r1.changes).toEqual(["www_removed", "lower", "slash_removed", "sorted"]);
    expect(c("https://example.com/blog", { www: "add", slash: "add" })).toMatchObject({ url: "https://www.example.com/blog/" });
    expect(c("https://example.com/file.pdf", { slash: "add" })).toMatchObject({ url: "https://example.com/file.pdf", changes: [] });
    expect(c("https://example.com/p?q=a+b&page=2", { query: "all" })).toMatchObject({ url: "https://example.com/p", changes: ["query"] });
    expect(c("https://example.com/p?q=a+b")).toMatchObject({ url: "https://example.com/p?q=a+b", changes: [] });
    expect(c("https://example.com/%7Euser/%41bc")).toMatchObject({ url: "https://example.com/~user/Abc", changes: ["encoding"] });
    expect(c("http://localhost:3000/x", { www: "add" })).toMatchObject({ url: "https://localhost:3000/x", changes: ["https"] });
  });
  it("rejects non-URLs", () => {
    expect(canonicalizeAll("not a url\n\nmailto:a@b.c\nhttps://a.com", DEFAULT_CANONICAL).map((r) => r.ok)).toEqual([false, false, true]);
  });
});
