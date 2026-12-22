import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("Web developer tools", () => {
  test("MAC address validator: notations, types and errors, without sending anything", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/mac-address-validator/");
    await expect(page.getByTestId("mac-summary")).toHaveText("4 valid, 1 invalid");
    const rows = page.getByTestId("mac-row");
    await expect(rows.nth(1)).toContainText("Locally (set by software)");
    await expect(rows.nth(2)).toContainText("Multicast");
    await expect(rows.nth(3)).toContainText("Broadcast");
    await expect(rows.nth(4)).toContainText("Not 12 hexadecimal digits");
    await expect(page.getByTestId("mac-output")).toHaveValue("00:1A:2B:3C:4D:5E\nDA:A1:19:00:00:01\n01:00:5E:00:00:FB\nFF:FF:FF:FF:FF:FF");
    await page.getByTestId("mac-format").selectOption("dot");
    await page.getByTestId("mac-input").fill("00-1a-2b-3c-4d-5e");
    await expect(page.getByTestId("mac-output")).toHaveValue("001a.2b3c.4d5e");
    await expect(rows.first()).toContainText("00:1A:2B");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("URL slug generator: Turkish, Cyrillic, options", async ({ page }) => {
    await page.goto("/tr/tools/url-slug-generator/");
    await expect(page.getByTestId("slug-output")).toHaveValue("10-tips-for-better-sleep-in-2026\nistanbulda-gezilecek-en-guzel-15-yer\nkak-vybrat-noutbuk-polnoe-rukovodstvo");
    await page.getByTestId("slug-sep").selectOption("_");
    await page.getByTestId("slug-max").fill("20");
    await expect(page.getByTestId("slug-output")).toHaveValue("10_tips_for_better\nistanbulda_gezilecek\nkak_vybrat_noutbuk");
    await page.getByTestId("slug-input").fill("東京タワー Tokyo");
    await expect(page.getByTestId("slug-output")).toHaveValue("tokyo");
    await expect(page.getByTestId("slug-dropped")).toContainText("5 karakterin");
    await page.getByTestId("slug-unicode").check();
    await expect(page.getByTestId("slug-output")).toHaveValue("東京タワー_tokyo");
  });

  test("HTTP header formatter: formats, problems, security checklist", async ({ page }) => {
    await page.goto("/en/tools/http-header-formatter/");
    await expect(page.getByTestId("hdr-summary")).toContainText("8 headers · response · HTTP/2 200");
    await expect(page.getByTestId("hdr-output")).toHaveValue(/^HTTP\/2 200\nContent-Type: text\/html; charset=utf-8\nCache-Control:/);
    await expect(page.getByTestId("hdr-sec-strict-transport-security")).toHaveAttribute("data-present", "true");
    await expect(page.getByTestId("hdr-sec-content-security-policy")).toHaveAttribute("data-present", "false");
    await page.getByTestId("hdr-output-format").selectOption("json");
    const json = JSON.parse(await page.getByTestId("hdr-output").inputValue());
    expect(json["Set-Cookie"]).toEqual(["session=abc123; Path=/; Secure; HttpOnly; SameSite=Lax", "theme=dark; Path=/; Max-Age=31536000"]);
    await page.getByTestId("hdr-input").fill("GET /api HTTP/1.1\nHost: example.com\nAccept: application/json\nnot a header\nHost: other");
    await page.getByTestId("hdr-output-format").selectOption("curl");
    await expect(page.getByTestId("hdr-output")).toHaveValue("-H 'Host: example.com' \\\n-H 'Accept: application/json' \\\n-H 'Host: other'");
    await expect(page.getByTestId("hdr-summary")).toContainText("request");
    await expect(page.getByTestId("hdr-problems")).toContainText("Line 4: no “Name: value” colon");
    await expect(page.getByTestId("hdr-problems")).toContainText("Line 5: Host appears more than once");
    await expect(page.getByTestId("hdr-security")).toHaveCount(0);
  });

  test("cookie inspector: issues, expiry and request headers", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-12-22T12:00:00Z") });
    await page.goto("/en/tools/cookie-attribute-inspector/");
    await expect(page.getByTestId("ck-summary")).toHaveText("3 cookies");
    const cards = page.getByTestId("ck-card");
    await expect(cards.nth(0).getByTestId("ck-name")).toHaveText("session");
    await expect(cards.nth(0).getByTestId("ck-expiry")).toHaveText("When the browser session ends");
    await expect(cards.nth(0).getByTestId("ck-issue-samesite_none_insecure")).toHaveCount(0);
    await expect(cards.nth(1).getByTestId("ck-issue-samesite_none_insecure")).toBeVisible();
    await expect(cards.nth(1).getByTestId("ck-issue-capped")).toContainText("400 days");
    await expect(cards.nth(1).getByTestId("ck-expiry")).toContainText("2028");
    await expect(cards.nth(2).getByTestId("ck-issue-not_httponly")).toBeVisible();
    await expect(cards.nth(2).getByTestId("ck-issue-host_prefix")).toHaveCount(0);
    await page.getByTestId("ck-input").fill("Cookie: a=1; b=two; a=3");
    await expect(page.getByTestId("ck-summary")).toHaveText("3 cookies · request Cookie header");
    await expect(page.getByTestId("ck-pair-row").nth(2)).toContainText("Same name sent more than once");
  });
});
