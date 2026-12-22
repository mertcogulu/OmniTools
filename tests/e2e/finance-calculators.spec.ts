import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("Finance calculators", () => {
  test("discount with an extra discount, and validation", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/discount-calculator/");
    await expect(page.getByTestId("calc-out-final")).toHaveText("150.00");
    await expect(page.getByTestId("calc-out-saved")).toHaveText("50.00");
    await page.getByTestId("calc-price").fill("100");
    await page.getByTestId("calc-percent").fill("20");
    await page.getByTestId("calc-extra").fill("10");
    await expect(page.getByTestId("calc-out-final")).toHaveText("72.00");
    await expect(page.getByTestId("calc-out-effective")).toHaveText("28%");
    await page.getByTestId("calc-percent").fill("120");
    await expect(page.getByText("Enter a value from 0 to 100.")).toBeVisible();
    await expect(page.getByTestId("calc-out-_")).toHaveText("—");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("VAT in Turkish: add and remove", async ({ page }) => {
    await page.goto("/tr/tools/vat-calculator/");
    await expect(page.getByTestId("calc-out-gross")).toHaveText("120,00");
    await page.getByTestId("calc-amount").fill("1.180");
    await page.getByTestId("calc-rate").fill("18");
    await page.getByTestId("calc-mode").selectOption("remove");
    await expect(page.getByTestId("calc-out-net")).toHaveText("1.000,00");
    await expect(page.getByTestId("calc-out-tax")).toHaveText("180,00");
  });

  test("tip with rounding up, and an exact bill split", async ({ page }) => {
    await page.goto("/en/tools/tip-calculator/");
    await page.getByTestId("calc-people").fill("3");
    await expect(page.getByTestId("calc-out-perPerson")).toHaveText("32.43");
    await page.getByTestId("calc-roundUp").check();
    await expect(page.getByTestId("calc-out-perPerson")).toHaveText("33.00");
    await expect(page.getByTestId("calc-out-effective")).toHaveText("17.02%");

    await page.goto("/en/tools/bill-splitter/");
    await expect(page.getByTestId("calc-shares").getByRole("listitem")).toHaveText(["Person 133.34", "Person 233.33", "Person 333.33"]);
    await expect(page.getByTestId("calc-out-check")).toHaveText("100.00");
    await page.getByTestId("calc-people").fill("2.5");
    await expect(page.getByText("Enter a whole number.")).toBeVisible();
  });

  test("loan schedule and compound interest, with CSV download", async ({ page }) => {
    await page.goto("/en/tools/loan-payment-calculator/");
    await expect(page.getByTestId("calc-out-payment")).toHaveText("1,199.10");
    await expect(page.getByTestId("calc-out-totalInterest")).toHaveText("231,676.38");
    await expect(page.getByTestId("calc-table").locator("tbody tr")).toHaveCount(360);
    const download = page.waitForEvent("download");
    await page.getByTestId("download-link").click();
    const csv = await readFile(await (await download).path(), "utf8");
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe("Month,Payment,Interest,Principal,Balance");
    expect(lines).toHaveLength(361);
    expect(lines.at(-1)).toMatch(/^360,1199\.1\d,\d+\.\d\d,\d+\.\d\d,0\.00$/);

    await page.goto("/en/tools/compound-interest-calculator/");
    await page.getByTestId("calc-compounding").selectOption("1");
    await expect(page.getByTestId("calc-out-final")).toHaveText("1,628.89");
    await page.getByTestId("calc-principal").fill("0");
    await page.getByTestId("calc-rate").fill("6");
    await page.getByTestId("calc-compounding").selectOption("12");
    await page.getByTestId("calc-monthly").fill("100");
    await expect(page.getByTestId("calc-out-final")).toHaveText("16,387.93");
    await expect(page.getByTestId("calc-out-contributions")).toHaveText("12,000.00");
    await expect(page.getByTestId("calc-table").locator("tbody tr")).toHaveCount(10);
  });
});
