import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("Statistics tools", () => {
  test("statistics calculator matches Python's statistics module", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/statistics-calculator/");
    // Python: mean 14.5, median 15, stdev 3.24037034920393, mode 15, quartiles (inclusive) 12.5 / 15.75.
    await expect(page.getByTestId("stats-main-mean")).toHaveText("14.5");
    await expect(page.getByTestId("stats-main-median")).toHaveText("15");
    await expect(page.getByTestId("stats-main-sampleSD")).toHaveText("3.2403703492");
    await expect(page.getByTestId("stats-mode")).toHaveText("15 (3× each)");
    await expect(page.getByTestId("stats-q1")).toHaveText("12.5");
    await expect(page.getByTestId("stats-q3")).toHaveText("15.75");
    await expect(page.getByTestId("stats-cv")).toHaveText("22.35%");
    await page.getByTestId("stats-input").fill("1 2 x 3");
    await expect(page.getByTestId("stats-bad")).toContainText("x");
    await expect(page.getByTestId("stats-count")).toHaveText("3");
    await expect(page.getByTestId("stats-mode")).toHaveText("none (no value repeats)");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("standard deviation: sample vs population, steps, Turkish decimals", async ({ page }) => {
    await page.goto("/en/tools/standard-deviation-calculator/");
    await expect(page.getByTestId("stats-main-sampleSD")).toHaveText("2.1380899353");
    await page.getByTestId("stats-kind-population").check();
    await expect(page.getByTestId("stats-main-populationSD")).toHaveText("2");
    await expect(page.getByTestId("stats-ss")).toHaveText("32");
    await expect(page.getByTestId("stats-steps").locator("tbody tr")).toHaveCount(8);
    await page.goto("/tr/tools/standard-deviation-calculator/");
    await page.getByTestId("stats-input").fill("1,5 2,5; 3,5");
    await expect(page.getByTestId("stats-mean")).toHaveText("2,5");
    await expect(page.getByTestId("stats-main-sampleSD")).toHaveText("1");
  });

  test("combinations: lottery odds and a 300-digit result", async ({ page }) => {
    await page.goto("/en/tools/probability-combination-calculator/");
    await expect(page.getByTestId("comb-nCr")).toHaveText("13,983,816");
    await expect(page.getByTestId("comb-nPr")).toHaveText("10,068,347,520");
    await expect(page.getByTestId("comb-odds")).toHaveText("The chance of one particular combination is 1 in 13,983,816.");
    await page.getByTestId("comb-n").fill("1000");
    await page.getByTestId("comb-k").fill("500");
    await expect(page.getByTestId("comb-nCr")).toContainText("270,288,240,945,436,569,515");
    await expect(page.getByText("≈ 2.702 × 10299 · 300 digits")).toBeVisible();
    await page.getByTestId("comb-n").fill("1001");
    await expect(page.getByText("Enter whole numbers from 0 to 1000.")).toBeVisible();
  });
});
