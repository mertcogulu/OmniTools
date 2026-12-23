import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("Electrical calculators", () => {
  test("Ohm's law solves from any pair and reads prefixes", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/ohms-law-calculator/");
    // Defaults: 12 V and 24 Ω.
    await expect(page.getByTestId("el-out-I")).toHaveText("500 mA");
    await expect(page.getByTestId("el-out-P")).toHaveText("6 W");
    await page.getByTestId("el-pair").selectOption("PR");
    await page.getByTestId("el-P").fill("250m");
    await page.getByTestId("el-R").fill("4k7");
    await expect(page.getByTestId("el-out-V")).toHaveText("34.28 V");
    await expect(page.getByTestId("el-out-I")).toHaveText("7.293 mA");
    await page.getByTestId("el-R").fill("abc");
    await expect(page.getByText("Enter a number; prefixes")).toBeVisible();
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("power, series and parallel", async ({ page }) => {
    await page.goto("/en/tools/electrical-power-calculator/");
    await page.getByTestId("el-phase").selectOption("three");
    await page.getByTestId("el-V").fill("400");
    await page.getByTestId("el-pf").fill("0.8");
    await expect(page.getByTestId("el-out-real")).toHaveText("5.543 kW");
    await expect(page.getByTestId("el-out-apparent")).toHaveText("6.928 kVA");

    await page.goto("/en/tools/series-resistor-calculator/");
    await expect(page.getByTestId("el-out-total")).toHaveText("5.02 kΩ");
    await page.goto("/en/tools/parallel-resistor-calculator/");
    await page.getByTestId("el-values").fill("1k\n1k");
    await expect(page.getByTestId("el-out-total")).toHaveText("500 Ω");
    await expect(page.getByTestId("el-note")).toHaveText("2 resistors in parallel.");
  });

  test("voltage divider and LED resistor, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/voltage-divider-calculator/");
    await page.getByTestId("el-r2").fill("5k");
    await expect(page.getByTestId("el-out-vout")).toHaveText("4 V");
    await page.getByTestId("el-load").fill("5k");
    await expect(page.getByTestId("el-out-vout")).toHaveText("2,4 V");

    await page.goto("/tr/tools/led-resistor-calculator/");
    await expect(page.getByTestId("el-out-standard")).toHaveText("150 Ω");
    await expect(page.getByTestId("el-out-rating")).toHaveText("125 mW");
    await page.getByTestId("el-count").fill("3");
    await expect(page.getByTestId("el-error")).toContainText("6 V");
  });
});
