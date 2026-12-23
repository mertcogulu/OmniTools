import { expect, test, type Page } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

const css = (page: Page) => page.getByTestId("css-output");

test.describe("Colour and CSS playground tools", () => {
  test("CMYK both ways, palette and colour names", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/cmyk-approximation-converter/");
    await expect(page.getByTestId("cmyk-out-c")).toHaveText("76%");
    await expect(page.getByTestId("cmyk-out-m")).toHaveText("47.2%");
    await expect(page.getByTestId("cmyk-text")).toHaveText("cmyk(76% 47% 0% 4%)");
    await expect(page.getByTestId("cmyk-hex")).toHaveText("#ff6600");
    await page.getByTestId("cmyk-in-k").fill("50");
    await expect(page.getByTestId("cmyk-hex")).toHaveText("#803300");

    await page.goto("/en/tools/color-palette-generator/");
    await expect(page.getByTestId("pal-colors").getByRole("img")).toHaveCount(3);
    await expect(page.getByTestId("pal-tones").getByRole("img")).toHaveCount(9);
    await page.getByTestId("pal-scheme").selectOption("tetradic");
    await expect(page.getByTestId("pal-colors").getByRole("img")).toHaveCount(4);
    await expect(css(page)).toHaveValue(/--color-1: #3b82f6;/);

    await page.goto("/en/tools/css-color-name-finder/");
    await expect(page.getByTestId("name-results").locator("li").first()).toContainText("slateblue");
    await expect(page.getByTestId("name-results").locator("li").first()).toContainText("Exact");
    await page.getByTestId("name-input").fill("Tomato");
    await expect(page.getByText("This is a CSS colour name: #ff6347.")).toBeVisible();
    await page.getByTestId("name-input").fill("rgb(101 150 236)");
    await expect(page.getByTestId("name-results").locator("li").first()).toContainText("cornflowerblue");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("transform, clip-path and flexbox playgrounds", async ({ page }) => {
    await page.goto("/en/tools/css-transform-playground/");
    await expect(css(page)).toHaveValue("transform: rotate(15deg) scale(1.2);");
    await page.getByTestId("tf-translateX").fill("20");
    await page.getByTestId("tf-lock").uncheck();
    await page.getByTestId("tf-scaleY").fill("0.5");
    await expect(css(page)).toHaveValue("transform: translateX(20px) rotate(15deg) scale(1.2, 0.5);");
    await page.getByTestId("tf-reset").click();
    await expect(css(page)).toHaveValue("transform: none;");

    await page.goto("/tr/tools/css-clip-path-generator/");
    await expect(css(page)).toHaveValue("clip-path: polygon(25% 0, 75% 0, 100% 50%, 75% 100%, 25% 100%, 0 50%);");
    await page.getByTestId("clip-preset").selectOption("triangle");
    await page.getByTestId("clip-p0-y").fill("10");
    await expect(css(page)).toHaveValue("clip-path: polygon(50% 10%, 100% 100%, 0 100%);");
    await page.getByTestId("clip-shape").selectOption("inset");
    await expect(css(page)).toHaveValue("clip-path: inset(10% round 16px);");
    const clip = await page.getByTestId("css-preview").evaluate((el) => getComputedStyle(el).clipPath);
    expect(clip).toContain("inset");

    await page.goto("/en/tools/css-flexbox-playground/");
    await expect(css(page)).toHaveValue(".container {\n  display: flex;\n  justify-content: space-between;\n  align-items: center;\n  gap: 12px;\n}");
    await page.getByTestId("flex-direction").selectOption("column");
    await page.getByTestId("flex-wrap").selectOption("wrap");
    await page.getByTestId("flex-align-content").selectOption("center");
    await expect(css(page)).toHaveValue(/flex-direction: column;\n  flex-wrap: wrap;[\s\S]*align-content: center;/);
    await expect(page.getByTestId("css-preview")).toHaveCSS("flex-direction", "column");
    await page.getByTestId("flex-items").fill("8");
    await expect(page.getByTestId("css-preview").locator("> div")).toHaveCount(8);
  });
});
