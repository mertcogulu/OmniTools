import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("Data inspection tools", () => {
  test("missing values and the profiler, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/csv-missing-value-report/");
    await expect(page.getByTestId("mv-summary")).toHaveText("4 missing cells; 4 of 5 rows are incomplete.");
    await expect(page.getByTestId("mv-rows")).toContainText("2, 3, 4, 5");
    await page.getByTestId("mv-markers").uncheck();
    await expect(page.getByTestId("mv-summary")).toHaveText("3 missing cells; 3 of 5 rows are incomplete.");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("data-download").click()]);
    expect(download.suggestedFilename()).toBe("data-missing.csv");

    await page.goto("/en/tools/csv-data-profiler/");
    await expect(page.getByTestId("prof-summary")).toHaveText("5 rows · 6 columns");
    await expect(page.getByTestId("prof-type-0")).toHaveText("integer");
    await expect(page.getByTestId("prof-stats-0")).toHaveText("min 1 · max 5 · mean 3 · median 3");
    await expect(page.getByTestId("prof-type-3")).toHaveText("date");
    await expect(page.getByTestId("prof-stats-3")).toHaveText("2022-11-30 → 2024-06-01");
    await expect(page.getByTestId("prof-type-4")).toHaveText("text");
    await expect(page.getByTestId("prof-type-5")).toHaveText("true/false");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("CSV to HTML and HTML back to CSV", async ({ page }) => {
    await page.goto("/en/tools/csv-to-html-table/");
    await page.getByTestId("html-caption").fill("People <2024>");
    const out = page.getByTestId("data-output");
    await expect(out).toHaveValue(/<caption>People &lt;2024&gt;<\/caption>/);
    await expect(out).toHaveValue(/<th scope="col">id<\/th><th scope="col">name<\/th>/);
    await expect(out).toHaveValue(/<tr><td>2<\/td><td>Alan<\/td><td><\/td>/);
    await page.getByTestId("html-document").check();
    await expect(out).toHaveValue(/^<!DOCTYPE html>/);
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("data-download").click()]);
    expect(download.suggestedFilename()).toBe("table.html");

    await page.goto("/en/tools/html-table-to-csv/");
    await expect(page.getByTestId("html-found")).toHaveText("1 table found");
    await expect(page.getByTestId("data-output")).toHaveValue(/^Day,Opens,Closes\r?\nMonday–Friday,09:00,18:00\r?\nSaturday,10:00 & by appointment,\r?\nSunday,Closed,/);
    await page.getByTestId("data-input").fill("<table><tr><td>a</td></tr></table><table><caption>Second</caption><tr><td>b;c</td></tr></table>");
    await expect(page.getByTestId("html-found")).toHaveText("2 tables found");
    await page.getByTestId("html-table-pick").selectOption("1");
    await expect(page.getByTestId("data-output")).toHaveValue(/^b;c\s*$/);
    await page.getByTestId("data-input").fill("<p>none</p>");
    await expect(page.getByTestId("html-found")).toHaveText("No <table> found in this HTML.");
  });

  test("JSON table viewer and flattener, in Turkish too", async ({ page }) => {
    await page.goto("/en/tools/json-to-table-viewer/");
    const table = page.getByTestId("jt-table");
    await expect(table.locator("thead th")).toHaveText(["id", "name", "address.city", "score", "tags"]);
    await expect(page.getByTestId("jt-count")).toHaveText("3 of 3 rows");
    await page.getByTestId("jt-sort-3").click();
    await page.getByTestId("jt-sort-3").click();
    await expect(table.locator("tbody tr").first()).toContainText("Grace");
    await expect(table.locator("tbody tr").first()).toContainText('["navy","cobol"]');
    await page.getByTestId("jt-search").fill("manch");
    await expect(page.getByTestId("jt-count")).toHaveText("1 of 3 rows");
    await page.getByTestId("data-input").fill("{oops");
    await expect(page.getByTestId("jt-error")).toBeVisible();

    await page.goto("/en/tools/flatten-nested-json/");
    const out = page.getByTestId("data-output");
    await expect(out).toHaveValue(/"user\.address\.city": "London"/);
    await expect(out).toHaveValue(/"roles\.0": "admin"/);
    await page.getByTestId("fj-arrays").selectOption("bracket");
    await expect(out).toHaveValue(/"roles\[0\]": "admin"/);
    await page.getByTestId("fj-mode").selectOption("unflatten");
    await page.getByTestId("data-input").fill('{"a_b": 1, "a_c_0": true}');
    await page.getByTestId("fj-sep").fill("_");
    await page.getByTestId("fj-arrays").selectOption("dot");
    await expect(out).toHaveValue('{\n  "a": {\n    "b": 1,\n    "c": [\n      true\n    ]\n  }\n}\n');
    await page.getByTestId("data-input").fill('{"a_b": 1, "a_b_c": 2}');
    await expect(page.getByTestId("fj-error")).toContainText("clash");
    await page.getByTestId("fj-sep").fill(".");
    await page.getByTestId("data-input").fill('{"__proto__.polluted": 1}');
    await expect(page.getByTestId("fj-error")).toContainText("refused");
    expect(await page.evaluate(() => ({} as Record<string, unknown>).polluted)).toBeUndefined();

    await page.goto("/tr/tools/csv-missing-value-report/");
    await expect(page.getByTestId("mv-summary")).toHaveText("4 eksik hücre; 5 satırın 4 tanesi eksik.");
  });
});
