import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("Geometry and mechanics calculators", () => {
  test("circle and triangle", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/circle-geometry-calculator/");
    await expect(page.getByTestId("calc-out-area")).toContainText("78.5398");
    await page.getByTestId("calc-given").selectOption("area");
    await page.getByTestId("calc-value").fill("100");
    await expect(page.getByTestId("calc-out-radius")).toContainText("5.6418");

    await page.goto("/en/tools/triangle-geometry-calculator/");
    await expect(page.getByTestId("calc-out-area")).toHaveText("6");
    await expect(page.getByTestId("calc-out-C")).toHaveText("90");
    await expect(page.getByTestId("calc-note")).toHaveText("Scalene, right triangle.");
    await page.getByTestId("calc-c").fill("10");
    await expect(page.getByTestId("calc-note")).toContainText("don't make a triangle");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("gears, torque, density and scale", async ({ page }) => {
    await page.goto("/en/tools/gear-ratio-calculator/");
    await expect(page.getByTestId("calc-out-ratio")).toHaveText("3");
    await expect(page.getByTestId("calc-out-outputRpm")).toHaveText("500");
    await page.getByTestId("calc-efficiency").fill("90");
    await expect(page.getByTestId("calc-out-outputTorque")).toHaveText("27");
    await expect(page.getByTestId("calc-note")).toContainText("Reduction");

    await page.goto("/en/tools/torque-calculator/");
    await expect(page.getByTestId("calc-out-nm")).toHaveText("50");
    await page.getByTestId("calc-angle").fill("30");
    await expect(page.getByTestId("calc-out-nm")).toHaveText("25");

    await page.goto("/en/tools/density-calculator/");
    await expect(page.getByTestId("calc-out-density")).toHaveText("1,000");
    await expect(page.getByTestId("calc-note")).toHaveText("That is 1 g/cm³.");
    await page.getByTestId("calc-solve").selectOption("mass");
    await expect(page.getByTestId("calc-mass")).toHaveCount(0);
    await expect(page.getByTestId("calc-out-mass")).toHaveText("2");

    await page.goto("/tr/tools/scale-model-calculator/");
    await expect(page.getByTestId("calc-out-model")).toContainText("51,72");
    await page.getByTestId("calc-direction").selectOption("toReal");
    await expect(page.getByTestId("calc-out-real")).toHaveText("391.500");
  });
});
