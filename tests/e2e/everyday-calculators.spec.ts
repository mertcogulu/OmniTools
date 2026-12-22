import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("Everyday calculators", () => {
  test("savings goal: time to goal, then the monthly amount", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/savings-goal-calculator/");
    // 10,000 goal, 1,000 saved, 200 a month, 3% a year: 42.2 months → 43 (checked in Python).
    await expect(page.getByTestId("calc-out-time")).toHaveText("3 years, 7 months");
    await page.getByTestId("calc-deposit").fill("0");
    await page.getByTestId("calc-rate").fill("0");
    await expect(page.getByTestId("calc-out-time")).toHaveText("never at these values");
    await page.getByTestId("calc-mode").selectOption("deposit");
    await expect(page.getByTestId("calc-deposit")).toHaveCount(0);
    await page.getByTestId("calc-months").fill("36");
    await expect(page.getByTestId("calc-out-monthlyDeposit")).toHaveText("250.00");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("salary converter in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/hourly-to-annual-salary-calculator/");
    await expect(page.getByTestId("calc-out-yearly")).toHaveText("52.000,00");
    await page.getByTestId("calc-amount").fill("60.000");
    await page.getByTestId("calc-period").selectOption("yearly");
    await expect(page.getByTestId("calc-out-monthly")).toHaveText("5.000,00");
    await expect(page.getByTestId("calc-out-hourly")).toHaveText("28,85");
  });

  test("fuel cost: metric, round trip, then UK mpg", async ({ page }) => {
    await page.goto("/en/tools/fuel-cost-calculator/");
    await expect(page.getByTestId("calc-out-cost")).toHaveText("58.50");
    await expect(page.getByTestId("calc-out-fuelLitres")).toHaveText("32.5");
    await page.getByTestId("calc-roundTrip").check();
    await page.getByTestId("calc-people").fill("3");
    await expect(page.getByTestId("calc-out-perPerson")).toHaveText("39.00");
    await page.getByTestId("calc-roundTrip").uncheck();
    await page.getByTestId("calc-people").fill("1");
    await page.getByTestId("calc-system").selectOption("mpgUk");
    await expect(page.getByTestId("calc-distanceKm")).toHaveCount(0);
    await expect(page.getByTestId("calc-out-cost")).toHaveText("30.00");
    await expect(page.getByTestId("calc-out-fuelGallons")).toHaveText("8.57");
  });

  test("download time with overhead and binary units", async ({ page }) => {
    await page.goto("/en/tools/download-time-calculator/");
    await expect(page.getByTestId("calc-out-time")).toHaveText("6 min 58 s");
    await expect(page.getByTestId("calc-out-ideal")).toHaveText("6 min 16 s");
    await page.getByTestId("calc-size").fill("50");
    await page.getByTestId("calc-speed").fill("1");
    await expect(page.getByTestId("calc-out-time")).toHaveText("5 days 3 h");
    await page.getByTestId("calc-speed").fill("0");
    await expect(page.getByTestId("calc-out-time")).toHaveText("never at these values");
  });
});
