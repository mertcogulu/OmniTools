import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("CSS formatter and minifier", () => {
  test("formats the example, changes indentation and reports errors", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/css-formatter/");
    const out = page.getByTestId("css-output");
    await expect(out).toHaveValue(/^\/\*! Theme v2 — MIT \*\/\n:root \{\n {2}--brand: #4f46e5;\n {2}--radius: 12px;\n\}\n/);
    await expect(out).toHaveValue(/\.btn,\n\.btn-link \{\n {2}display: inline-flex;/);
    await expect(out).toHaveValue(/@media \(max-width: 600px\) \{\n {2}\.btn \{\n {4}width: 100%;/);
    await expect(page.getByTestId("css-summary")).toHaveText("5 rules · 11 declarations");
    await page.getByTestId("css-indent").selectOption("tab");
    await page.getByTestId("css-per-line").uncheck();
    await expect(out).toHaveValue(/\.btn, \.btn-link \{\n\tdisplay: inline-flex;/);
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("seo-download").click()]);
    expect(download.suggestedFilename()).toBe("styles.css");
    expect(await readFile((await download.path())!, "utf8")).toContain("\tdisplay: inline-flex;");
    await page.getByTestId("text-input").fill("a { color: red;\n\n.b { x: 1 }");
    await expect(page.getByTestId("css-error")).toHaveText("Line 1: a { opened here is never closed.");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("minifies with savings and options, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/css-minifier/");
    const out = page.getByTestId("css-output");
    await expect(out).toHaveValue(/^\/\*! Theme v2 — MIT \*\/\n:root\{--brand:#4f46e5;--radius:12px\}\.btn,\.btn-link\{display:inline-flex;/);
    await expect(out).toHaveValue(/color:#fff!important\}\.btn:hover>svg\{transform:translateX\(2px\)\}@media \(max-width:600px\)\{\.btn\{width:100%;padding:calc\(\.5rem \+ 2px\) 1rem\}\}$/);
    await expect(page.getByTestId("css-summary")).toContainText("daha küçük");
    await page.getByTestId("css-license").uncheck();
    await expect(out).toHaveValue(/^:root\{/);
    await page.getByTestId("text-input").fill("a{}\nb{c:d}");
    await expect(out).toHaveValue("b{c:d}");
    await page.getByTestId("css-empty").uncheck();
    await expect(out).toHaveValue("a{}b{c:d}");
  });
});
