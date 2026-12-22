import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("Pomodoro timer", () => {
  test("focus, break, skip, auto-start into the long break", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-12-22T09:00:00Z") });
    await page.goto("/en/tools/pomodoro-timer/");
    await page.clock.pauseAt(new Date("2026-12-22T09:00:05Z"));
    await expect(page.getByTestId("pomo-display")).toHaveText("25:00");
    await page.getByTestId("pomo-focus").fill("1");
    await page.getByTestId("pomo-short").fill("2");
    await page.getByTestId("pomo-every").fill("2");
    await page.getByTestId("pomo-sound").uncheck();
    await expect(page.getByTestId("pomo-display")).toHaveText("01:00");

    await page.getByTestId("pomo-start").click();
    await expect(page.getByTestId("pomo-pause")).toBeVisible();
    await page.clock.runFor(30_000);
    await expect(page.getByTestId("pomo-display")).toHaveText("00:30");
    await page.clock.runFor(31_000);
    await expect(page.getByTestId("pomo-phase")).toHaveText("Short break");
    await expect(page.getByTestId("pomo-count")).toContainText("1 focus session done · 1 of 2 before the long break");
    await expect(page.getByTestId("pomo-display")).toHaveText("02:00");

    await page.getByTestId("pomo-skip").click();
    await expect(page.getByTestId("pomo-phase")).toHaveText("Focus");
    await page.getByTestId("pomo-auto").check();
    await page.getByTestId("pomo-start").click();
    await expect(page.getByTestId("pomo-pause")).toBeVisible();
    await page.clock.runFor(61_000);
    await expect(page.getByTestId("pomo-phase")).toHaveText("Long break");
    await expect(page.getByTestId("pomo-count")).toContainText("2 focus sessions done");
    // Auto-start: the long break is already running.
    await expect(page.getByTestId("pomo-pause")).toBeVisible();
    // The long break began at 60 s, inside the 61 s step: 1 s + 5 s have passed.
    await page.clock.runFor(5_000);
    await expect(page.getByTestId("pomo-display")).toHaveText("14:54");
    await page.getByTestId("pomo-reset").click();
    await expect(page.getByTestId("pomo-count")).toContainText("0 focus sessions done");
  });
});

test.describe("SEO generators", () => {
  test("robots.txt: default, presets, checks and download without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/robots-txt-generator/");
    await expect(page.getByTestId("robots-output")).toHaveValue("User-agent: *\nDisallow: /admin/\nDisallow: /login\nDisallow: /cart\nDisallow: /search\nDisallow: /*?sessionid=\n\nSitemap: https://example.com/sitemap.xml\n");
    await page.getByTestId("robots-preset-block_ai").click();
    await expect(page.getByTestId("robots-output")).toHaveValue(/^User-agent: \*\nDisallow:\n\nUser-agent: GPTBot\nUser-agent: ClaudeBot\n[\s\S]*Disallow: \/\n\nSitemap: https:\/\/example.com\/sitemap.xml\n$/);
    await page.getByTestId("robots-disallow-0").fill("admin");
    await page.getByTestId("robots-sitemaps").fill("/sitemap.xml");
    await expect(page.getByTestId("robots-issues")).toContainText("Group 1: “admin” should start with /");
    await expect(page.getByTestId("robots-issues")).toContainText("sitemaps must be absolute");
    await page.getByTestId("robots-add-group").click();
    await page.getByTestId("robots-agents-2").fill("Bingbot");
    await page.getByTestId("robots-delay-2").fill("10");
    await expect(page.getByTestId("robots-output")).toHaveValue(/User-agent: Bingbot\nDisallow:\nCrawl-delay: 10\n/);
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("seo-download").click()]);
    expect(download.suggestedFilename()).toBe("robots.txt");
    expect(await readFile((await download.path())!, "utf8")).toContain("Crawl-delay: 10");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("hreflang: tags, code checks and formats, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/hreflang-tag-generator/");
    const out = page.getByTestId("hl-output");
    await expect(out).toHaveValue(
      [
        '<link rel="alternate" hreflang="en" href="https://example.com/en/page" />',
        '<link rel="alternate" hreflang="tr" href="https://example.com/tr/sayfa" />',
        '<link rel="alternate" hreflang="ru" href="https://example.com/ru/stranitsa" />',
        '<link rel="alternate" hreflang="en-GB" href="https://example.co.uk/page" />',
        '<link rel="alternate" hreflang="x-default" href="https://example.com/en/page" />',
      ].join("\n"),
    );
    await expect(page.getByTestId("hl-issues")).toHaveCount(0);
    await page.getByTestId("hl-input").fill("en https://example.com/\njp https://example.com/ja/\nen_US https://example.com/us/\nde /de/");
    await expect(page.getByTestId("hl-issues")).toContainText("“jp” geçerli bir hreflang kodu değil; ja mi demek istediniz?");
    await expect(page.getByTestId("hl-issues")).toContainText("en-US mi demek istediniz?");
    await expect(page.getByTestId("hl-issues")).toContainText("“/de/” tam bir http(s) URL'si olmalıdır");
    await page.getByTestId("hl-format").selectOption("header");
    await expect(out).toHaveValue('Link: <https://example.com/>; rel="alternate"; hreflang="en", <https://example.com/en/page>; rel="alternate"; hreflang="x-default"');
    await page.getByTestId("hl-format").selectOption("sitemap");
    await expect(out).toHaveValue(/^<urlset xmlns="http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9" xmlns:xhtml="http:\/\/www.w3.org\/1999\/xhtml">\n  <url>\n    <loc>https:\/\/example.com\/<\/loc>/);
  });
});
