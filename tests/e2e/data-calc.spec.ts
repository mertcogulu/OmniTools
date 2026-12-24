import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

test.describe("Scientific calculator, pivot table and chart", () => {
  test("calculator: typed and keypad input, degrees, errors and history", async ({ page }) => {
    await page.goto("/en/tools/scientific-calculator/");
    const input = page.getByTestId("calc-input");
    const preview = page.getByTestId("calc-preview");
    await input.fill("2 × sin(30) + √16");
    await expect(preview).toHaveText("= 5");
    await input.press("Enter");
    await expect(page.getByTestId("calc-history")).toContainText("5");
    await page.getByTestId("key-×").click();
    await page.getByTestId("key-3").click();
    await expect(input).toHaveValue("ans×3");
    await expect(preview).toHaveText("= 15");
    await page.getByTestId("calc-equals").click();
    await expect(preview).toHaveText("15");
    await page.getByTestId("calc-clear").click();
    await page.getByTestId("calc-rad").check();
    await input.fill("cos(pi)");
    await expect(preview).toHaveText("= −1");
    await input.fill("1/0");
    await expect(preview).toHaveText("Division by zero.");
    await input.fill("(1+2");
    await input.press("Enter");
    await expect(preview).toHaveText("A parenthesis is missing or extra.");
  });

  test("calculator uses a decimal comma in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/scientific-calculator/");
    await page.getByTestId("calc-input").fill("2,5 × 2 + max(1; 4)");
    await expect(page.getByTestId("calc-preview")).toHaveText("= 9");
    await page.getByTestId("calc-input").fill("1/3");
    await expect(page.getByTestId("calc-preview")).toHaveText("= 0,333333333333");
  });

  test("pivot table: sums by region and quarter, counts, CSV download, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/csv-pivot-table/");
    const table = page.getByTestId("pv-table");
    await expect(page.getByTestId("pv-summary")).toHaveText("Row groups: 3 · columns: 2");
    await expect(table.locator("thead th")).toHaveText(["region", "Q1", "Q2", "Total"]);
    await expect(table.locator("tbody tr").first()).toContainText("East");
    await expect(page.getByTestId("pv-grand")).toHaveText("8,210");
    await page.getByTestId("pv-agg").selectOption("count");
    await expect(page.getByTestId("pv-grand")).toHaveText("8");
    await page.getByTestId("pv-agg").selectOption("avg");
    await page.getByTestId("pv-col").selectOption("");
    await page.getByTestId("pv-row2").selectOption("2");
    await expect(page.getByTestId("pv-summary")).toHaveText("Row groups: 6 · columns: 0");
    const csv = await downloadResult(page, "pivot.csv");
    expect(csv.name).toBe("data-pivot.csv");
    const lines = readFileSync(csv.path, "utf8").replace(/^﻿/, "").trim().split(/\r?\n/);
    expect(lines[0]).toBe("region,product,Total");
    expect(lines.at(-1)).toBe("Total,,1026.25");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("chart from CSV: bar, pie and line, PNG and SVG", async ({ page }) => {
    await page.goto("/en/tools/chart-from-csv/");
    const svg = page.getByTestId("ch-preview").locator("svg");
    await expect(svg.locator("rect[x] title")).toHaveCount(3);
    await page.getByTestId("ch-title").fill("Revenue <by region>");
    await expect(svg.locator("title").first()).toHaveText("Revenue <by region>");
    const png = await downloadResult(page, "chart.png");
    expect(png.name).toBe("Revenue _by region_.png");
    const bytes = readFileSync(png.path);
    expect(bytes.subarray(1, 4).toString()).toBe("PNG");
    expect(bytes.readUInt32BE(16)).toBe(1600);
    await page.getByTestId("ch-type").selectOption("pie");
    await expect(svg.locator("path")).toHaveCount(3);
    await page.getByTestId("ch-type").selectOption("line");
    await page.getByTestId("ch-sum").uncheck();
    await expect(svg.locator("circle")).toHaveCount(8);
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("ch-svg").click()]);
    expect(dl.suggestedFilename()).toBe("Revenue _by region_.svg");
    await page.getByTestId("ch-val-3").uncheck();
    await expect(page.getByTestId("ch-empty")).toBeVisible();
  });
});
