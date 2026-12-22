import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("HTTP status code reference", () => {
  test("lists, searches and filters codes without sending anything", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/http-status-code-reference/");
    await expect(page.getByTestId("hs-count")).toHaveText("62 status codes");
    const list = page.getByTestId("hs-list");
    await page.getByTestId("hs-search").fill("404");
    await expect(page.getByTestId("hs-count")).toHaveText("1 status code");
    await expect(list.locator("li")).toContainText("Not Found");
    await expect(list.locator("li")).toContainText("cacheable by default");
    await page.getByTestId("hs-search").fill("redirect");
    await expect(list.locator("li[data-code='307']")).toBeVisible();
    await expect(list.locator("li[data-code='308']")).toBeVisible();
    await page.getByTestId("hs-search").fill("");
    await page.getByTestId("hs-class-5").click();
    await expect(page.getByTestId("hs-count")).toHaveText("11 status codes");
    await expect(list.locator("li[data-code='510']")).toContainText("not for new use");
    await page.getByTestId("hs-search").fill("zzz");
    await expect(page.getByTestId("hs-none")).toBeVisible();
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("searches descriptions in Turkish and Russian", async ({ page }) => {
    await page.goto("/tr/tools/http-status-code-reference/");
    await page.getByTestId("hs-search").fill("çok fazla istek");
    await expect(page.getByTestId("hs-list").locator("li")).toHaveCount(1);
    await expect(page.getByTestId("hs-list").locator("li")).toHaveAttribute("data-code", "429");
    await page.goto("/ru/tools/http-status-code-reference/");
    await page.getByTestId("hs-search").fill("4xx");
    await expect(page.getByTestId("hs-count")).toHaveText("29 кодов состояния");
  });
});
