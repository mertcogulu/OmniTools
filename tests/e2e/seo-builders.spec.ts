import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("SEO builders", () => {
  test("sitemap: XML, options, checks and download without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/sitemap-xml-generator/");
    await expect(page.getByTestId("sm-summary")).toHaveText("4 URLs");
    await expect(page.getByTestId("sm-output")).toHaveValue(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9">\n  <url>\n    <loc>https:\/\/example.com\/<\/loc>\n  <\/url>/);
    await page.getByTestId("sm-lastmod").fill("2026-12-23");
    await page.getByTestId("sm-priority").selectOption("0.5");
    await expect(page.getByTestId("sm-output")).toHaveValue(/<loc>https:\/\/example.com\/about<\/loc>\n    <lastmod>2026-12-23<\/lastmod>\n    <priority>0.5<\/priority>/);
    await page.getByTestId("sm-input").fill("https://example.com/a?x=1&y=2\n/relative\nhttps://other.com/\nhttps://example.com/a?x=1&y=2");
    await expect(page.getByTestId("sm-summary")).toHaveText("2 URLs");
    await expect(page.getByTestId("sm-issues")).toContainText("Line 2: “/relative” isn't a full http(s) URL");
    await expect(page.getByTestId("sm-issues")).toContainText("Line 3: https://other.com/ isn't on example.com");
    await expect(page.getByTestId("sm-issues")).toContainText("Line 4: https://example.com/a?x=1&y=2 is already listed");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("seo-download").click()]);
    expect(download.suggestedFilename()).toBe("sitemap.xml");
    expect(await readFile((await download.path())!, "utf8")).toContain("<loc>https://example.com/a?x=1&amp;y=2</loc>");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("meta tags: tags, previews and checks, without loading the image", async ({ page }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/html-meta-tag-generator/");
    await expect(page.getByTestId("meta-issues")).toHaveCount(0);
    const out = page.getByTestId("meta-output");
    await expect(out).toHaveValue(/^<title>Handmade ceramic mugs \| Clay &amp; Co.<\/title>\n<meta name="description" content="Hand-thrown/);
    await expect(out).toHaveValue(/<meta property="og:image" content="https:\/\/example.com\/images\/mugs-1200x630.jpg" \/>/);
    await expect(page.getByTestId("meta-search-preview")).toContainText("example.com");
    await expect(page.getByTestId("meta-title-count")).toHaveText("34 / 60");
    await page.getByTestId("meta-title").fill("A".repeat(70));
    await page.getByTestId("meta-image").fill("/og.png");
    await page.getByTestId("meta-index").uncheck();
    await expect(page.getByTestId("meta-issues")).toContainText("over 60 characters");
    await expect(page.getByTestId("meta-issues")).toContainText("The image needs a full URL");
    await expect(out).toHaveValue(/<meta name="robots" content="noindex, follow" \/>/);
    await page.getByTestId("meta-twitter").fill("clayco");
    await expect(out).toHaveValue(/<meta name="twitter:site" content="@clayco" \/>$/);
    expect(requests.filter((r) => r.url().includes("mugs-1200x630"))).toHaveLength(0);
  });

  test("canonical URLs: defaults, options and tags, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/canonical-url-builder/");
    const rows = page.getByTestId("cn-row");
    await expect(rows.nth(0)).toContainText("https://www.example.com/shop/?id=42");
    await expect(rows.nth(0)).toContainText("http → https · index dosyası kaldırıldı · izleme parametreleri kaldırıldı · #bölüm kaldırıldı");
    await expect(rows.nth(1)).toContainText("Zaten canonical");
    await page.getByTestId("cn-slash").selectOption("remove");
    await page.getByTestId("cn-www").selectOption("remove");
    await expect(page.getByTestId("cn-output")).toHaveValue("https://example.com/shop?id=42\nhttps://example.com/Blog/Post");
    await page.getByTestId("cn-tag").check();
    await expect(page.getByTestId("cn-output")).toHaveValue('<link rel="canonical" href="https://example.com/shop?id=42" />\n<link rel="canonical" href="https://example.com/Blog/Post" />');
    await page.getByTestId("cn-input").fill("bu bir url değil");
    await expect(rows.first()).toContainText("Tam bir http(s) URL'si değil");
  });
});
