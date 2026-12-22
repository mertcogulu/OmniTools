import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("Colour tools", () => {
  test("HEX to RGB, with alpha and errors", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/hex-to-rgb/");
    await expect(page.getByTestId("color-out-rgb")).toHaveText("rgb(59 130 246)");
    await page.getByTestId("color-input").fill("#ff000080");
    await expect(page.getByTestId("color-out-rgb")).toHaveText("rgb(255 0 0 / 50.2%)");
    await expect(page.getByTestId("color-out-rgbLegacy")).toHaveText("rgba(255, 0, 0, 0.502)");
    await page.getByTestId("color-input").fill("#12345");
    await expect(page.getByText("Not a colour this tool understands.")).toBeVisible();
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("RGB to HEX and HSL to RGB, with the target format first", async ({ page }) => {
    await page.goto("/en/tools/rgb-to-hex/");
    await page.getByTestId("color-input").fill("59, 130, 246");
    await expect(page.locator("dl code").first()).toHaveText("#3b82f6");
    await expect(page.getByTestId("color-out-hexUpper")).toHaveText("#3B82F6");
    await page.goto("/tr/tools/hsl-to-rgb/");
    await page.getByTestId("color-input").fill("hsl(0.5turn 100% 50%)");
    await expect(page.locator("dl code").first()).toHaveText("rgb(0 255 255)");
    await expect(page.getByTestId("color-out-hex")).toHaveText("#00ffff");
  });

  test("colour picker updates the text field", async ({ page }) => {
    await page.goto("/en/tools/rgb-to-hsl/");
    await page.getByLabel("Pick RGB colour with the colour picker").fill("#00ff00");
    await expect(page.getByTestId("color-input")).toHaveValue("#00ff00");
    await expect(page.locator("dl code").first()).toHaveText("hsl(120 100% 50%)");
  });

  test("contrast checker: levels, suggestion and swap", async ({ page }) => {
    await page.goto("/en/tools/color-contrast-checker/");
    await page.getByTestId("contrast-fg").fill("#777777");
    await expect(page.getByTestId("contrast-ratio")).toHaveText("4.47:1");
    await expect(page.getByTestId("level-aaNormal")).toContainText("Fail");
    await expect(page.getByTestId("level-aaLarge")).toContainText("Pass");
    await expect(page.getByTestId("contrast-suggestion")).toContainText("#767676");
    await page.getByRole("button", { name: "Use it" }).click();
    await expect(page.getByTestId("contrast-fg")).toHaveValue("#767676");
    await expect(page.getByTestId("contrast-ratio")).toHaveText("4.54:1");
    await expect(page.getByTestId("level-aaNormal")).toContainText("Pass");
    await expect(page.getByTestId("contrast-suggestion")).toHaveCount(0);
    await page.getByRole("button", { name: "Swap text and background" }).click();
    await expect(page.getByTestId("contrast-fg")).toHaveValue("#ffffff");
    await expect(page.getByTestId("contrast-ratio")).toHaveText("4.54:1");
  });
});
