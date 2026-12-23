import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("Daily tools", () => {
  test("sales tax, inflation and kitchen units", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/sales-tax-calculator/");
    await expect(page.getByTestId("calc-out-gross")).toHaveText("54.11");
    await expect(page.getByTestId("calc-out-tax")).toHaveText("4.12");
    await page.getByTestId("calc-mode").selectOption("remove");
    await page.getByTestId("calc-amount").fill("108.25");
    await expect(page.getByTestId("calc-out-net")).toHaveText("100.00");

    await page.goto("/en/tools/inflation-scenario-calculator/");
    await expect(page.getByTestId("calc-out-price")).toHaveText("1,343.92");
    await expect(page.getByTestId("calc-out-power")).toHaveText("744.09");
    await expect(page.getByTestId("calc-table").locator("tbody tr")).toHaveCount(11);

    await page.goto("/en/tools/recipe-unit-converter/");
    await expect(page.getByTestId("calc-out-result")).toHaveText("125.392");
    await expect(page.getByTestId("calc-note")).toHaveText("Using Flour (all-purpose): 0.53 g/ml (typical value).");
    await page.getByTestId("calc-to").selectOption("tbsp");
    await expect(page.getByTestId("calc-out-result")).toHaveText("16");
    await expect(page.getByTestId("calc-note")).toContainText("Exact conversion");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("trip splitter settles up", async ({ page }) => {
    await page.goto("/en/tools/trip-cost-splitter/");
    await expect(page.getByTestId("trip-total")).toHaveText("165.50");
    await expect(page.getByTestId("trip-payments").locator("li")).toHaveText(["Kim → Alex: 55.16", "Sam → Alex: 9.67"]);
    await page.getByTestId("trip-weight-0").fill("2");
    await page.getByTestId("trip-paid-2").fill("abc");
    await expect(page.getByText("Enter amounts and shares of 0 or more")).toBeVisible();
    await page.getByTestId("trip-paid-2").fill("0");
    await page.getByTestId("trip-paid-0").fill("82.75");
    await page.getByTestId("trip-paid-1").fill("41.375");
    await page.getByTestId("trip-paid-2").fill("41.375");
    await expect(page.getByTestId("trip-payments")).toHaveText("Everyone is even; no payments needed.");
  });

  test("unit prices and the recipe scaler, in Turkish too", async ({ page }) => {
    await page.goto("/en/tools/unit-price-comparison/");
    const first = page.getByTestId("up-results").locator("li").first();
    await expect(first).toContainText("B");
    await expect(first).toContainText("5.99 per kg");
    await expect(first).toContainText("Best price");
    await expect(page.getByTestId("up-results").locator("li").nth(1)).toContainText("+16.5%");
    await page.getByTestId("up-unit-2").selectOption("ml");
    await expect(page.getByTestId("up-mixed")).toBeVisible();

    await page.goto("/en/tools/cooking-portion-scaler/");
    await expect(page.getByTestId("rs-output")).toHaveValue("300 g flour\n2¼ cups milk\n3 eggs\n¾ tsp salt\n3–4½ tbsp sugar\nButter for the pan");
    await page.getByTestId("rs-to").fill("2");
    await expect(page.getByTestId("rs-output")).toHaveValue(/^100 g flour\n¾ cups milk\n1 eggs/);

    await page.goto("/tr/tools/cooking-portion-scaler/");
    await page.getByTestId("rs-input").fill("1,3 dl krema");
    await page.getByTestId("rs-to").fill("5");
    await expect(page.getByTestId("rs-output")).toHaveValue("1,63 dl krema");
  });
});
