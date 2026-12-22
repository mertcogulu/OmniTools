import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("Fraction, ratio and quadratic tools", () => {
  test("fraction calculator gives exact results", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/fraction-calculator/");
    // 1 1/2 + 2/3 = 13/6 = 2 1/6 = 2.1(6)
    await expect(page.getByTestId("frac-mixed")).toHaveText("2 1/6");
    await expect(page.getByTestId("frac-decimal")).toHaveText("2.16");
    await expect(page.getByTestId("frac-decimal").locator(".overline")).toHaveText("6");
    await expect(page.getByTestId("frac-percent")).toHaveText("216.666666667%");
    await page.getByTestId("frac-a").fill("0.1");
    await page.getByTestId("frac-b").fill("0.2");
    await expect(page.getByTestId("frac-result")).toHaveText("310");
    await expect(page.getByTestId("frac-decimal")).toHaveText("0.3");
    await page.getByTestId("frac-op").selectOption("div");
    await page.getByTestId("frac-b").fill("0");
    await expect(page.getByText("You can't divide by zero.")).toBeVisible();
    await page.getByTestId("frac-a").fill("18/24");
    await page.getByTestId("frac-b").fill("");
    await expect(page.getByTestId("frac-result")).toHaveText("34");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("ratio calculator simplifies and solves proportions", async ({ page }) => {
    await page.goto("/en/tools/ratio-calculator/");
    await expect(page.getByTestId("ratio-simple")).toHaveText("16 : 9");
    await expect(page.getByTestId("ratio-x")).toHaveText("1,080");
    await page.getByTestId("ratio-a").fill("1.5");
    await page.getByTestId("ratio-b").fill("2");
    await expect(page.getByTestId("ratio-simple")).toHaveText("3 : 4");
    await expect(page.getByTestId("ratio-1x")).toHaveText("1 : 1.33333333333");
    await expect(page.getByTestId("ratio-shares")).toHaveText("42.8571428571% : 57.1428571429%");
    await page.goto("/tr/tools/ratio-calculator/");
    await page.getByTestId("ratio-a").fill("0,5");
    await page.getByTestId("ratio-b").fill("1/4");
    await expect(page.getByTestId("ratio-simple")).toHaveText("2 : 1");
  });

  test("quadratic solver: real, rational and complex roots", async ({ page }) => {
    await page.goto("/en/tools/quadratic-equation-solver/");
    await expect(page.getByTestId("quad-equation")).toHaveText("2x2 + 3x − 1 = 0");
    await expect(page.getByTestId("quad-x1")).toHaveText("-1.7807764064");
    await expect(page.getByTestId("quad-x2")).toHaveText("0.280776406404");
    await expect(page.getByTestId("quad-exact")).toHaveText("x = (−3 ± √17) / 4");
    await expect(page.getByTestId("quad-disc")).toHaveText("17");
    await expect(page.getByTestId("quad-vertex")).toHaveText("(-0.75, -2.125)");
    await page.getByTestId("quad-a").fill("1");
    await page.getByTestId("quad-b").fill("-3");
    await page.getByTestId("quad-c").fill("2");
    await expect(page.getByTestId("quad-exact")).toHaveText("x = 1, 2");
    await page.getByTestId("quad-b").fill("0");
    await page.getByTestId("quad-c").fill("1");
    await expect(page.getByTestId("quad-kind")).toHaveText("Two complex roots (no real solutions)");
    await expect(page.getByTestId("quad-x1")).toHaveText("0 − 1i");
    await expect(page.getByTestId("quad-exact")).toHaveText("x = ± i");
    await page.getByTestId("quad-a").fill("0");
    await page.getByTestId("quad-b").fill("2");
    await page.getByTestId("quad-c").fill("-4");
    await expect(page.getByTestId("quad-kind")).toHaveText("Linear equation (a = 0): one root");
    await expect(page.getByTestId("quad-x1")).toHaveText("2");
  });
});
