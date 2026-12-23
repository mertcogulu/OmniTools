import { expect, test } from "@playwright/test";
import { assertNoFileUpload, downloadResult, fixture, recordRequests } from "./helpers";

test.describe("Colour vision, dominant colours, grid and SVG path", () => {
  test("simulates colour blindness and downloads a PNG", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/color-blindness-simulator/");
    await page.getByTestId("file-input").setInputFiles(fixture("graphic.png"));
    await expect(page.getByTestId("download-link")).toHaveAttribute("href", /^blob:/);
    // The red and green quadrants move close together for deuteranopia.
    const sample = () =>
      page.getByTestId("cvd-canvas").evaluate((c: HTMLCanvasElement) => {
        const ctx = c.getContext("2d")!;
        return [ctx.getImageData(5, 5, 1, 1).data, ctx.getImageData(45, 5, 1, 1).data].map((d) => [d[0], d[1], d[2]]);
      });
    const [red, green] = await sample();
    expect(Math.abs(red![0]! - green![0]!) + Math.abs(red![1]! - green![1]!)).toBeLessThan(120);
    await page.getByTestId("cvd-kind").selectOption("achromatopsia");
    await expect
      .poll(async () => {
        const [g] = await sample();
        return g![0] === g![1] && g![1] === g![2];
      })
      .toBe(true);
    await expect(page.getByTestId("download-link")).toHaveAttribute("download", "graphic-achromatopsia.png");
    const file = await downloadResult(page, "cvd.png");
    expect(file.name).toBe("graphic-achromatopsia.png");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("finds the four dominant colours", async ({ page }) => {
    await page.goto("/en/tools/image-dominant-colors/");
    await page.getByTestId("file-input").setInputFiles(fixture("graphic.png"));
    await page.getByTestId("dom-count").fill("4");
    const items = page.getByTestId("dom-colors").locator("li");
    await expect(items).toHaveCount(4);
    const text = await page.getByTestId("dom-colors").innerText();
    for (const hex of ["#dc1e1e", "#14aa3c", "#143cdc", "#fad214"]) expect(text).toContain(hex);
    await expect(items.first()).toContainText("25%");
    await expect(page.getByTestId("css-output")).toHaveValue(/--dominant-4: #/);
  });

  test("grid playground and SVG path preview", async ({ page }) => {
    await page.goto("/en/tools/css-grid-playground/");
    await expect(page.getByTestId("css-output")).toHaveValue(".container {\n  display: grid;\n  grid-template-columns: repeat(3, 1fr);\n  gap: 16px;\n}");
    await page.getByTestId("grid-mode").selectOption("minmax");
    await page.getByTestId("grid-row-gap").fill("24");
    await expect(page.getByTestId("css-output")).toHaveValue(/repeat\(auto-fill, minmax\(160px, 1fr\)\);\n  gap: 24px 16px;/);

    await page.goto("/en/tools/svg-path-preview/");
    await expect(page.getByTestId("path-status")).toContainText("Valid:");
    await expect(page.getByTestId("path-viewbox")).toContainText('viewBox="');
    await expect(page.getByTestId("svg-output")).toHaveValue(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="[\d. -]+">\n  <path d="M12 21.35/);
    await page.getByTestId("path-input").fill("M 10 10 L 5");
    await expect(page.getByTestId("path-status")).toContainText("Wrong number of values");
    await expect(page.getByTestId("svg-output")).toHaveValue("");
    await page.getByTestId("path-input").fill("M0 0 H10 V10 Z");
    await page.getByTestId("path-fill").fill("none");
    await page.getByTestId("path-stroke-width").fill("2");
    await expect(page.getByTestId("svg-output")).toHaveValue(/fill="none" stroke="#0f172a" stroke-width="2"/);
    await expect(page.getByTestId("path-viewbox")).toContainText('viewBox="-1.2 -1.2 12.4 12.4"');
  });
});
