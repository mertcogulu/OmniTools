import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("HTML, SQL and Markdown tools", () => {
  test("HTML formatter and minifier, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/html-formatter/");
    const out = page.getByTestId("html-output");
    await expect(out).toHaveValue(/^<!DOCTYPE html>\n<html lang="en">\n  <head>\n    <meta charset="utf-8">\n    <title>Example page<\/title>/);
    await expect(out).toHaveValue(/      <h1>Hello, <em>world<\/em>!<\/h1>\n/);
    await expect(out).toHaveValue(/<pre>  preformatted   text\n    stays as is<\/pre>/);
    await page.getByTestId("html-indent").selectOption("4");
    await expect(out).toHaveValue(/\n    <head>\n        <meta/);
    await page.getByTestId("text-input").fill("<div><!-- never closed");
    await expect(page.getByTestId("html-error")).toHaveText("Line 1: a comment is opened with <!-- but never closed.");

    await page.goto("/en/tools/html-minifier/");
    await expect(page.getByTestId("html-output")).toHaveValue(/<style>body\{font-family:system-ui,sans-serif;margin:0\}<\/style>/);
    await expect(page.getByTestId("html-output")).not.toHaveValue(/Main navigation/);
    await expect(page.getByTestId("html-summary")).toContainText("% smaller");
    await page.getByTestId("html-comments").uncheck();
    await expect(page.getByTestId("html-output")).toHaveValue(/<!-- Main navigation -->/);
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("seo-download").click()]);
    expect(download.suggestedFilename()).toBe("page.min.html");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("SQL formatter", async ({ page }) => {
    await page.goto("/en/tools/sql-formatter/");
    const out = page.getByTestId("sql-output");
    await expect(out).toHaveValue(/^SELECT\n  c\.id,\n  c\.name,\n  count\(o\.id\) AS orders,/);
    await expect(out).toHaveValue(/\n  LEFT JOIN orders o ON o\.customer_id = c\.id\nWHERE\n/);
    await expect(out).toHaveValue(/category_id IN \(\n    SELECT\n      id\n/);
    await page.getByTestId("sql-case").selectOption("lower");
    await expect(out).toHaveValue(/^select\n/);
  });

  test("Markdown preview stays safe and offline, in Turkish too", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/markdown-preview/");
    const preview = page.getByTestId("md-preview");
    await expect(preview.locator("h1")).toHaveText("Project notes");
    await expect(preview.locator("input[type=checkbox]:checked")).toHaveCount(1);
    await expect(preview.getByRole("checkbox", { name: "Not done" })).toHaveCount(2);
    await expect(preview.locator("table th")).toHaveText(["Tool", "Runs in", "Price"]);
    await expect(preview.locator("del")).toHaveText("Old idea");
    await page.getByTestId("text-input").fill('# Hi\n\n<img src=x onerror="window.__x=1"> ![cat](https://example.com/cat.png)');
    await expect(preview.locator("img")).toHaveCount(0);
    await expect(preview).toContainText('<img src=x onerror="window.__x=1">');
    await expect(preview.locator("a.md-image-link")).toHaveText("🖼 cat");
    expect(await page.evaluate(() => (window as unknown as { __x?: number }).__x)).toBeUndefined();
    await page.getByTestId("md-view-html").click();
    await expect(page.getByTestId("md-html")).toContainText('<img src="https://example.com/cat.png" alt="cat">');
    await page.getByTestId("md-full").check();
    await expect(page.getByTestId("md-html")).toContainText("<title>Hi</title>");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("md-download").click()]);
    expect(download.suggestedFilename()).toBe("document.html");
    expect(requests.some((r) => r.url().includes("example.com"))).toBe(false);
    assertNoFileUpload(requests, new URL(baseURL!).origin);

    await page.goto("/tr/tools/markdown-preview/");
    await expect(page.getByTestId("md-stats")).toContainText("başlık");
  });
});
