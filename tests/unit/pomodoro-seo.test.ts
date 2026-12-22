import { describe, expect, it } from "vitest";
import { nextPomodoro, parseMinutes } from "@/tools/dates/timer";
import { checkCode, parseHreflang, writeHreflang } from "@/tools/web/hreflang";
import { AI_CRAWLERS, buildRobots, PRESETS } from "@/tools/web/robots";

describe("pomodoro", () => {
  it("cycles focus, short breaks and a long break every fourth session", () => {
    let s = { phase: "focus" as const as "focus" | "short" | "long", completed: 0 };
    const seen: string[] = [];
    for (let i = 0; i < 9; i++) {
      s = nextPomodoro(s.phase, s.completed, 4);
      seen.push(s.phase);
    }
    expect(seen).toEqual(["short", "focus", "short", "focus", "short", "focus", "long", "focus", "short"]);
    expect(s.completed).toBe(5);
    expect(nextPomodoro("focus", 0, 0)).toEqual({ phase: "short", completed: 1 });
  });
  it("reads minutes", () => {
    expect(["25", " 5 ", "0", "181", "2.5", "", "abc"].map(parseMinutes)).toEqual([25, 5, null, null, null, null, null]);
  });
});

describe("robots.txt", () => {
  it("writes groups, rules and sitemaps", () => {
    const r = buildRobots({
      groups: [
        { agents: ["*"], disallow: ["/admin/", " "], allow: ["/admin/public/"], crawlDelay: null },
        { agents: ["Bingbot"], disallow: [], allow: [], crawlDelay: 5 },
      ],
      sitemaps: ["https://example.com/sitemap.xml"],
    });
    expect(r.text).toBe("User-agent: *\nAllow: /admin/public/\nDisallow: /admin/\n\nUser-agent: Bingbot\nDisallow:\nCrawl-delay: 5\n\nSitemap: https://example.com/sitemap.xml\n");
    expect(r.issues).toEqual([{ kind: "crawl_delay", group: 1 }, { kind: "empty_group", group: 1 }]);
  });
  it("flags mistakes", () => {
    const r = buildRobots({ groups: [{ agents: ["*"], disallow: ["/", "admin"], allow: [], crawlDelay: null }, { agents: [" "], disallow: ["/x"], allow: [], crawlDelay: null }], sitemaps: ["/sitemap.xml"] });
    expect(r.issues).toEqual([
      { kind: "bad_path", group: 0, path: "admin" },
      { kind: "blocks_all", group: 0 },
      { kind: "no_agent", group: 1 },
      { kind: "bad_sitemap", url: "/sitemap.xml" },
    ]);
  });
  it("has presets", () => {
    expect(buildRobots(PRESETS.block_ai).text).toBe(`User-agent: *\nDisallow:\n\n${AI_CRAWLERS.map((a) => `User-agent: ${a}`).join("\n")}\nDisallow: /\n`);
    expect(buildRobots(PRESETS.block_all).issues).toEqual([{ kind: "blocks_all", group: 0 }]);
  });
});

describe("hreflang", () => {
  it("canonicalises codes and explains bad ones", () => {
    expect(["en-us", "ZH-hant-tw", "es-419", "x-default", "tr"].map(checkCode)).toEqual([{ code: "en-US" }, { code: "zh-Hant-TW" }, { code: "es-419" }, { code: "x-default" }, { code: "tr" }]);
    expect(checkCode("jp")).toEqual({ error: "bad_code", hint: "ja" });
    expect(checkCode("en-UK")).toEqual({ error: "bad_code", hint: "en-GB" });
    expect(checkCode("en_US")).toEqual({ error: "bad_code", hint: "en-US" });
    expect(checkCode("us")).toEqual({ error: "region_only" });
    expect(checkCode("english")).toEqual({ error: "bad_code" });
  });
  it("parses lines, finds problems and writes all formats", () => {
    const { entries, issues } = parseHreflang("en https://example.com/\ntr, https://example.com/tr/\njp https://example.com/ja/\nde /de/\nen-us https://example.com/\nnonsense", "https://example.com/");
    expect(issues).toEqual([
      { kind: "bad_code", line: 3, code: "jp", hint: "ja" },
      { kind: "bad_url", line: 4, url: "/de/" },
      { kind: "bad_line", line: 6 },
      { kind: "duplicate_url", line: 5, url: "https://example.com/" },
    ]);
    const good = parseHreflang("en https://example.com/\ntr https://example.com/tr/?a=1&b=2", "").entries;
    expect(writeHreflang(good, "html")).toBe('<link rel="alternate" hreflang="en" href="https://example.com/" />\n<link rel="alternate" hreflang="tr" href="https://example.com/tr/?a=1&amp;b=2" />');
    expect(writeHreflang(good, "header")).toBe('Link: <https://example.com/>; rel="alternate"; hreflang="en", <https://example.com/tr/?a=1&b=2>; rel="alternate"; hreflang="tr"');
    expect(writeHreflang(good, "sitemap").match(/<url>/g)).toHaveLength(2);
    expect(writeHreflang(good, "sitemap").match(/xhtml:link/g)).toHaveLength(4);
    expect(entries.at(-1)).toMatchObject({ code: "x-default" });
    expect(parseHreflang("en https://a.com/", "").issues).toEqual([{ kind: "no_default" }, { kind: "single" }]);
  });
});
