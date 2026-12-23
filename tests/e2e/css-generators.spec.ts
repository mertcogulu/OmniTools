import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

const css = (page: import("@playwright/test").Page) => page.getByTestId("css-output");

test.describe("CSS generators and design calculators", () => {
  test("gradient: stops, angle, type and invalid colour", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/color-gradient-generator/");
    await expect(css(page)).toHaveValue("background: linear-gradient(90deg, #3b82f6 0%, #a855f7 100%);");
    await page.getByTestId("css-angle").fill("45");
    await page.getByTestId("css-add-stop").click();
    await page.getByTestId("css-stop-color-2").fill("rgb(255 0 0 / 0.5)");
    await expect(css(page)).toHaveValue("background: linear-gradient(45deg, #3b82f6 0%, rgb(255 0 0 / 50%) 50%, #a855f7 100%);");
    await page.getByTestId("css-kind").selectOption("conic");
    await expect(css(page)).toHaveValue(/^background: conic-gradient\(from 45deg, /);
    const bg = await page.getByTestId("css-preview").evaluate((el) => getComputedStyle(el).backgroundImage);
    expect(bg).toContain("conic-gradient");
    await page.getByTestId("css-stop-color-0").fill("nope");
    await expect(page.getByText("Not a colour this tool understands")).toBeVisible();
    await expect(css(page)).toHaveValue("");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("box shadow layers and border radius shorthand", async ({ page }) => {
    await page.goto("/en/tools/css-box-shadow-generator/");
    await expect(css(page)).toHaveValue("box-shadow: 0 8px 24px -4px rgb(15 23 42 / 25%);");
    await page.getByTestId("css-inset-0").check();
    await page.getByTestId("css-add-layer").click();
    await expect(css(page)).toHaveValue("box-shadow: inset 0 8px 24px -4px rgb(15 23 42 / 25%), 0 2px 4px rgb(15 23 42 / 15%);");
    const shadow = await page.getByTestId("css-preview").evaluate((el) => getComputedStyle(el).boxShadow);
    expect(shadow).toContain("inset");

    await page.goto("/en/tools/css-border-radius-generator/");
    await expect(css(page)).toHaveValue("border-radius: 16px;");
    await page.getByTestId("css-linked").uncheck();
    await page.getByTestId("css-tr").fill("0");
    await page.getByTestId("css-bl").fill("0");
    await expect(css(page)).toHaveValue("border-radius: 16px 0;");
    await page.getByTestId("css-unit").selectOption("%");
    await expect(css(page)).toHaveValue("border-radius: 16% 0;");
    const download = page.waitForEvent("download");
    await page.getByTestId("seo-download").click();
    expect((await download).suggestedFilename()).toBe("border-radius.css");
  });

  test("aspect ratio, px to rem and type scale", async ({ page }) => {
    await page.goto("/en/tools/aspect-ratio-calculator/");
    await expect(page.getByTestId("ar-ratio")).toHaveText("16:9");
    await expect(page.getByTestId("ar-result")).toHaveText("1,280 × 720");
    await page.getByTestId("ar-width").fill("1080");
    await page.getByTestId("ar-height").fill("1350");
    await expect(page.getByTestId("ar-ratio")).toHaveText("4:5");
    await page.getByTestId("ar-known").selectOption("height");
    await page.getByTestId("ar-size").fill("500");
    await expect(page.getByTestId("ar-result")).toHaveText("400 × 500");

    await page.goto("/tr/tools/pixel-to-rem-converter/");
    await expect(page.getByTestId("calc-out-rem")).toHaveText("1,5");
    await expect(page.getByTestId("calc-note")).toHaveText("CSS: 1.5rem");

    await page.goto("/en/tools/typography-scale-generator/");
    await page.getByTestId("ts-up").fill("2");
    await page.getByTestId("ts-down").fill("1");
    await expect(css(page)).toHaveValue(":root {\n  --step-2: 1.5625rem;\n  --step-1: 1.25rem;\n  --step-0: 1rem;\n  --step--1: 0.8rem;\n}");
    await expect(page.getByTestId("ts-steps").locator("li")).toHaveCount(4);
  });
});
