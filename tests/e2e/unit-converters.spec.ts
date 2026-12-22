import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("Unit converters", () => {
  test("length: live result, swap, table, comma decimals", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/length-converter/");
    const value = page.getByTestId("unit-value");
    const result = page.getByTestId("unit-result");
    await expect(result).toContainText("0.621371192237");
    await value.fill("26.2");
    await page.getByLabel("To", { exact: true }).selectOption("km");
    await page.getByLabel("From", { exact: true }).selectOption("mi");
    await expect(result).toContainText("42.1648128");
    await page.getByRole("button", { name: "Swap units" }).click();
    await expect(result).toContainText("16.2799");
    await expect(page.getByTestId("unit-table").getByRole("row", { name: /metre \(m\)/ }).first()).toContainText("26,200");
    await value.fill("abc");
    await expect(page.getByTestId("unit-error")).toContainText("Enter a number");
    await expect(page.getByTestId("unit-table")).toHaveCount(0);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("temperature in Turkish with comma decimals and absolute zero", async ({ page }) => {
    await page.goto("/tr/tools/temperature-converter/");
    const value = page.getByTestId("unit-value");
    await expect(page.getByTestId("unit-result")).toContainText("68");
    await value.fill("36,6");
    await expect(page.getByTestId("unit-result")).toContainText("97,88");
    await value.fill("-300");
    await expect(page.getByTestId("unit-error")).toContainText("mutlak sıfır");
  });

  test("data sizes: decimal and binary units", async ({ page }) => {
    await page.goto("/en/tools/digital-storage-converter/");
    await page.getByTestId("unit-value").fill("1");
    await page.getByLabel("From", { exact: true }).selectOption("tb");
    await expect(page.getByTestId("unit-result")).toContainText("931.322574615");
  });
});
