import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

const input = (page: import("@playwright/test").Page) => page.getByTestId("text-input");
const out = (page: import("@playwright/test").Page) => page.getByTestId("text-output");

test.describe("Encoders and decoders", () => {
  test("Base64 round trip in UTF-8, URL-safe option and clear errors", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/base64-encoder/");
    await input(page).fill("Merhaba dünya 👋");
    await expect(out(page)).toHaveValue("TWVyaGFiYSBkw7xueWEg8J+Riw==");
    await page.getByLabel(/URL-safe alphabet/).check();
    await expect(out(page)).toHaveValue("TWVyaGFiYSBkw7xueWEg8J-Riw");

    await page.goto("/en/tools/base64-decoder/");
    await input(page).fill("TWVyaGFiYSBkw7xueWEg8J-Riw");
    await expect(out(page)).toHaveValue("Merhaba dünya 👋");
    await input(page).fill("not base64!");
    await expect(page.getByTestId("transform-error")).toContainText("isn't valid Base64");
    await expect(page.getByRole("button", { name: "Copy" })).toBeDisabled();
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("URL encode and decode", async ({ page }) => {
    await page.goto("/en/tools/url-encoder/");
    await input(page).fill("a b&c=ş");
    await expect(out(page)).toHaveValue("a%20b%26c%3D%C5%9F");
    await page.getByLabel(/Encode a whole web address/).check();
    await expect(out(page)).toHaveValue("a%20b&c=%C5%9F");

    await page.goto("/en/tools/url-decoder/");
    await input(page).fill("q=caf%C3%A9+au+lait");
    await expect(out(page)).toHaveValue("q=café au lait");
    await input(page).fill("100%");
    await expect(page.getByTestId("transform-error")).toContainText("isn't followed by a valid code");
  });

  test("HTML entities: escape, and decode every named entity without running anything", async ({ page }) => {
    await page.goto("/en/tools/html-entity-encoder/");
    await input(page).fill(`<b class="x">Tom & Jerry's</b>`);
    await expect(out(page)).toHaveValue("&lt;b class=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/b&gt;");

    const external: string[] = [];
    page.on("request", (r) => {
      if (!r.url().startsWith("http://localhost")) external.push(r.url());
    });
    await page.goto("/en/tools/html-entity-decoder/");
    await page.evaluate(() => ((window as unknown as { pwned?: boolean }).pwned = false));
    await input(page).fill('&eacute;&hearts;&nbsp;&#x1F600; &not it</textarea><img src="https://example.com/x.png" onerror="window.pwned=true">');
    await expect(out(page)).toHaveValue('é♥ 😀 ¬ it</textarea><img src="https://example.com/x.png" onerror="window.pwned=true">');
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => (window as unknown as { pwned?: boolean }).pwned)).toBe(false);
    expect(external).toEqual([]);
  });
});
