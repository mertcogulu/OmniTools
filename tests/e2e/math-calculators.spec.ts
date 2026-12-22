import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("Math calculators", () => {
  test("percentage: three questions, live, comma decimals", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/percentage-calculator/");
    await expect(page.getByTestId("pct-of")).toHaveText("30");
    await expect(page.getByTestId("pct-what")).toHaveText("15%");
    await expect(page.getByTestId("pct-apply")).toHaveText("230");
    await expect(page.getByTestId("pct-apply-minus")).toHaveText("170");
    await page.getByTestId("pct-p1").fill("12,5");
    await page.getByTestId("pct-y1").fill("80");
    await expect(page.getByTestId("pct-of")).toHaveText("10");
    await page.getByTestId("pct-y2").fill("0");
    await expect(page.getByTestId("pct-what")).toHaveText("—");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("percentage change in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/percentage-change-calculator/");
    await expect(page.getByTestId("change-result")).toHaveText(/^\+(%25|25\s?%)$/);
    await page.getByTestId("change-from").fill("1.250,5");
    await page.getByTestId("change-to").fill("1000");
    await expect(page.getByTestId("change-result")).toContainText("20,031");
    await expect(page.getByText("Azalış", { exact: true })).toBeVisible();
    await page.getByTestId("change-from").fill("0");
    await expect(page.getByTestId("change-result")).toHaveText("—");
  });

  test("GCD with Euclid's steps, LCM of many, big numbers exact", async ({ page }) => {
    await page.goto("/en/tools/gcd-calculator/");
    await expect(page.getByTestId("int-result")).toHaveText("6");
    await expect(page.getByTestId("int-other")).toHaveText("180");
    await page.getByTestId("int-list").fill("48 18");
    await expect(page.getByTestId("int-steps").getByRole("listitem")).toHaveText(["48 = 2 × 18 + 12", "18 = 1 × 12 + 6", "12 = 2 × 6 + 0"]);
    await page.getByTestId("int-list").fill("12, x");
    await expect(page.getByTestId("int-error")).toContainText("Not whole numbers: x");

    await page.goto("/en/tools/lcm-calculator/");
    await page.getByTestId("int-list").fill("123456789012345678901234567890\n987654321098765432109876543210");
    await expect(page.getByTestId("int-other")).toHaveText("9,000,000,000,900,000,000,090");
    await expect(page.getByTestId("int-result")).toHaveText("13,548,070,124,980,948,012,498,094,801,236,261,410");
  });

  test("prime checker and factorization", async ({ page }) => {
    await page.goto("/en/tools/prime-number-checker/");
    await expect(page.getByTestId("prime-verdict")).toHaveText("97 is a prime number.");
    await page.getByTestId("prime-input").fill("1000000016000000063");
    await expect(page.getByTestId("prime-verdict")).toHaveText("1,000,000,016,000,000,063 is not a prime number.");
    await expect(page.getByTestId("prime-factors")).toHaveText("1,000,000,007 × 1,000,000,009");
    await page.getByTestId("prime-input").fill("1" + "0".repeat(24));
    await expect(page.getByTestId("prime-error")).toBeVisible();

    await page.goto("/ru/tools/prime-factorization/");
    await expect(page.getByTestId("prime-factors")).toHaveText("360 = 23 × 32 × 5");
    await expect(page.getByTestId("prime-divisors")).toHaveText("24");
    await expect(page.getByText("Целые числа вычисляются точно", { exact: false })).toBeVisible();
    await page.goto("/en/tools/percentage-calculator/");
    await expect(page.getByText("about 15 significant digits", { exact: false })).toBeVisible();
  });
});
