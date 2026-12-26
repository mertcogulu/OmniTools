import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

test.describe("Resistor color code calculator", () => {
  test("reads 3 to 6 bands, keeps the value when the band count changes and spots a reversed reading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/resistor-color-code-calculator/");
    // Default: yellow, violet, red, gold.
    await expect(page.getByTestId("rc-out-value")).toHaveText("4.7 kΩ");
    await expect(page.getByTestId("rc-out-tolerance")).toHaveText("±5%");
    await expect(page.getByTestId("rc-out-range")).toHaveText("4.465 kΩ to 4.935 kΩ");
    await expect(page.getByTestId("rc-out-code")).toHaveText("4K7J");
    await expect(page.getByTestId("rc-out-series")).toHaveText("E6, E12, E24");
    await expect(page.getByTestId("rc-drawing")).toHaveAccessibleName("Resistor with 4 bands: Yellow, Violet, Red, Gold");
    await expect(page.getByLabel("Band 3: multiplier")).toHaveValue("red");

    // Five bands keep 4.7 kΩ: yellow, violet, black, brown and the tolerance.
    await page.getByTestId("rc-count").selectOption("5");
    await expect(page.getByTestId("rc-out-value")).toHaveText("4.7 kΩ");
    await expect(page.getByTestId("rc-band-2")).toHaveValue("black");
    await expect(page.getByTestId("rc-band-3")).toHaveValue("brown");
    await page.getByTestId("rc-band-2").selectOption("green");
    await page.getByTestId("rc-band-4").selectOption("violet");
    await expect(page.getByTestId("rc-out-value")).toHaveText("4.75 kΩ");
    await expect(page.getByTestId("rc-out-tolerance")).toHaveText("±0.1%");
    await expect(page.getByTestId("rc-out-series")).toHaveText("E96");
    // Six bands add the temperature coefficient.
    await page.getByTestId("rc-count").selectOption("6");
    await page.getByTestId("rc-band-5").selectOption("red");
    await expect(page.getByTestId("rc-out-tcr")).toHaveText("50 ppm/K");
    await expect(page.getByTestId("rc-out-code")).toHaveText("4K75B");
    // Three bands: ±20 % without a tolerance band.
    await page.getByTestId("rc-count").selectOption("3");
    await expect(page.getByTestId("rc-out-tolerance")).toHaveText("±20% (no tolerance band)");

    // Red, brown, blue, green is 21 MΩ ±0.5 %; from the other end it is 560 Ω ±2 %.
    await page.getByTestId("rc-count").selectOption("4");
    for (const [i, c] of ["red", "brown", "blue", "green"].entries()) await page.getByTestId(`rc-band-${i}`).selectOption(c);
    await expect(page.getByTestId("rc-out-value")).toHaveText("21 MΩ");
    await expect(page.getByTestId("rc-reversed")).toHaveText("Read from the other end, these bands give 560 Ω ±2%, a standard value.");
    await page.getByTestId("rc-band-0").selectOption("black");
    await expect(page.getByTestId("rc-warning")).toContainText("black first band");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("Turkish page: finds the bands for a value and explains values they can't hold", async ({ page }) => {
    await page.goto("/tr/tools/resistor-color-code-calculator/");
    await page.getByTestId("rc-mode-write").click();
    await expect(page.getByTestId("rc-mode-write")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("rc-band-list")).toHaveText(/Sarı.*Mor.*Kırmızı.*Altın/);
    await page.getByTestId("rc-value").fill("4,75k");
    await expect(page.getByTestId("rc-error")).toHaveText("Bu değerde 3 anlamlı basamak var, ama bu bant sayısı 2 basamak taşır. 5 veya 6 bant seçin.");
    await expect(page.getByTestId("rc-value")).toHaveAttribute("aria-invalid", "true");
    await page.getByTestId("rc-count").selectOption("5");
    await page.getByTestId("rc-tolerance").selectOption("brown");
    await expect(page.getByTestId("rc-drawing")).toHaveAccessibleName("5 bantlı direnç: Sarı, Mor, Yeşil, Kahverengi, Kahverengi");
    await expect(page.getByTestId("rc-out-code")).toHaveText("4K75F");
    await expect(page.getByTestId("rc-out-series")).toHaveText("E96");
    await page.getByTestId("rc-value").fill("2R2");
    await expect(page.getByTestId("rc-band-list").locator("li")).toHaveCount(5);
    // 2.2 Ω on five bands: 220 × 0.01.
    await expect(page.getByTestId("rc-band-list").locator("li").nth(3)).toContainText("Gümüş");
    await page.getByTestId("rc-value").fill("0");
    await expect(page.getByTestId("rc-zero")).toHaveText("Sıfır ohm köprü: tek siyah bant.");
    await page.getByTestId("rc-value").fill("1000G");
    await expect(page.getByTestId("rc-error")).toContainText("en büyük");
    await page.getByTestId("rc-value").fill("abc");
    await expect(page.getByTestId("rc-error")).toHaveText("Bir direnç değeri girin, örneğin 4,7k, 4k7 veya 220.");
  });

  test("is accessible in both modes", async ({ page }) => {
    await page.goto("/en/tools/resistor-color-code-calculator/");
    await expect(page.getByTestId("rc-out-value")).toHaveText("4.7 kΩ");
    let results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    expect(results.violations).toEqual([]);
    await page.getByTestId("rc-count").selectOption("6");
    await page.getByTestId("rc-mode-write").click();
    await page.getByTestId("rc-value").fill("4.7");
    await expect(page.getByTestId("rc-band-list")).toBeVisible();
    results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    expect(results.violations).toEqual([]);
  });
});
