import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("URL tools", () => {
  test("URL parser splits a link and flags tracking parameters", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/url-parser/");
    await expect(page.getByTestId("url-Host")).toHaveText("shop.example.com");
    await expect(page.getByTestId("url-Port")).toHaveText("8443");
    await expect(page.getByTestId("url-Fragment (#)")).toHaveText("reviews");
    await expect(page.getByTestId("url-segments").locator("li")).toHaveText(["products", "blue shoes"]);
    await expect(page.getByRole("heading", { name: "3 query parameters" })).toBeVisible();
    await expect(page.getByTestId("url-params").locator("tbody tr").nth(2)).toContainText("utm_sourcetracking");
    await page.getByTestId("url-input").fill("example.org/a?x=1");
    await expect(page.getByText("No scheme was given, so https:// is assumed.")).toBeVisible();
    await expect(page.getByTestId("url-Port")).toHaveText("443 (default)");
    await expect(page.getByRole("heading", { name: "1 query parameter" })).toBeVisible();
    await page.getByTestId("url-input").fill("not a url");
    await expect(page.getByText("This doesn't look like a valid URL.")).toBeVisible();
    // The link is parsed, never fetched.
    expect(requests.some((r) => r.url().includes("shop.example.com") || r.url().includes("example.org"))).toBe(false);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("query builder encodes parameters", async ({ page }) => {
    await page.goto("/en/tools/url-query-builder/");
    await expect(page.getByTestId("qb-result")).toHaveText("https://api.example.com/search?q=blue%20shoes&page=2");
    await page.getByTestId("qb-add").click();
    await page.getByTestId("qb-key-2").fill("city");
    await page.getByTestId("qb-value-2").fill("İstanbul & co");
    await expect(page.getByTestId("qb-result")).toHaveText("https://api.example.com/search?q=blue%20shoes&page=2&city=%C4%B0stanbul%20%26%20co");
    await page.getByRole("button", { name: "Remove parameter 1" }).click();
    await page.getByTestId("qb-base").fill("");
    await expect(page.getByTestId("qb-result")).toHaveText("?page=2&city=%C4%B0stanbul%20%26%20co");
  });

  test("UTM builder and remover", async ({ page }) => {
    await page.goto("/en/tools/utm-link-builder/");
    await expect(page.getByTestId("utm-result")).toHaveText("https://www.example.com/spring-sale?utm_source=newsletter&utm_medium=email&utm_campaign=spring_sale");
    await page.getByTestId("utm-medium").fill("");
    await page.getByTestId("utm-content").fill("Header Link");
    await expect(page.getByText("Recommended: Campaign medium.")).toBeVisible();
    await expect(page.getByTestId("utm-case")).toBeVisible();
    await expect(page.getByTestId("utm-result")).toHaveText("https://www.example.com/spring-sale?utm_source=newsletter&utm_campaign=spring_sale&utm_content=Header%20Link");

    await page.goto("/en/tools/remove-utm-parameters/");
    await expect(page.getByTestId("rm-result")).toHaveText("https://www.example.com/article?id=12&fbclid=IwAR0abc");
    await expect(page.getByTestId("rm-summary")).toHaveText("Removed 2 parameters from 1 of 1 links.");
    await page.getByTestId("rm-all").check();
    await expect(page.getByTestId("rm-result")).toHaveText("https://www.example.com/article?id=12");
    await expect(page.getByTestId("rm-summary")).toHaveText("Removed 3 parameters from 1 of 1 links.");
  });
});
