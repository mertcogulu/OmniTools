import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("cron expression builder", () => {
  test("explains fields, lists next runs in UTC and edits fields", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.clock.install({ time: new Date("2026-12-23T10:07:00Z") });
    await page.goto("/en/tools/cron-expression-builder/");
    await expect(page.getByTestId("cron-meaning-minute")).toHaveText("every 15");
    await expect(page.getByTestId("cron-meaning-hour")).toHaveText("9 to 17");
    await expect(page.getByTestId("cron-meaning-dow")).toHaveText("Monday to Friday");
    await page.getByTestId("cron-zone").selectOption("utc");
    await expect(page.getByTestId("cron-runs").locator("li").first()).toContainText("Dec 23, 2026");
    await expect(page.getByTestId("cron-runs").locator("li").first()).toContainText("10:15");
    await page.getByRole("button", { name: "Weekdays at 9:00" }).click();
    await expect(page.getByTestId("cron-input")).toHaveValue("0 9 * * 1-5");
    await expect(page.getByTestId("cron-summary")).toHaveText("Runs at 09:00 AM");
    await page.getByTestId("cron-field-dom").fill("1");
    await expect(page.getByTestId("cron-input")).toHaveValue("0 9 1 * 1-5");
    await expect(page.getByTestId("cron-or")).toBeVisible();
    await page.getByTestId("cron-input").fill("0 0 30 2 *");
    await expect(page.getByTestId("cron-never")).toBeVisible();
    await page.getByTestId("cron-input").fill("61 * * * *");
    await expect(page.getByTestId("cron-error")).toHaveText("Minute: “61” is out of range.");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("works in Turkish with month and day names", async ({ page }) => {
    await page.goto("/tr/tools/cron-expression-builder/");
    await page.getByTestId("cron-input").fill("30 8 * JAN,JUL SAT");
    await expect(page.getByTestId("cron-meaning-month")).toHaveText("Ocak, Temmuz");
    await expect(page.getByTestId("cron-meaning-dow")).toHaveText("Cumartesi");
    await expect(page.getByTestId("cron-summary")).toHaveText("Çalışma saati: 08:30");
    await page.getByTestId("cron-input").fill("*/10 9-17/2 * * *");
    await expect(page.getByTestId("cron-meaning-minute")).toHaveText("10 aralıklarla");
    await expect(page.getByTestId("cron-meaning-hour")).toHaveText("9 – 17 arası 2 aralıklarla");
  });
});

test.describe("lorem ipsum generator", () => {
  test("paragraphs, words, HTML and download", async ({ page }) => {
    await page.goto("/en/tools/lorem-ipsum-generator/");
    const out = page.getByTestId("lorem-output");
    await expect(out).toHaveValue(/^Lorem ipsum dolor sit amet, consectetur adipiscing elit\. /);
    expect((await out.inputValue()).split("\n\n")).toHaveLength(3);
    await page.getByTestId("lorem-unit").selectOption("words");
    await page.getByTestId("lorem-count").fill("25");
    await expect(page.getByTestId("lorem-words")).toHaveText("25 words");
    const before = await out.inputValue();
    await page.getByTestId("lorem-start").uncheck();
    await page.getByTestId("lorem-again").click();
    expect(await out.inputValue()).not.toBe(before);
    await page.getByTestId("lorem-unit").selectOption("paragraphs");
    await page.getByTestId("lorem-count").fill("2");
    await page.getByTestId("lorem-html").check();
    await expect(out).toHaveValue(/^<p>[A-Z][^<]+<\/p>\n<p>[A-Z][^<]+<\/p>$/);
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("seo-download").click()]);
    expect(download.suggestedFilename()).toBe("lorem-ipsum.html");
    expect(await readFile((await download.path())!, "utf8")).toMatch(/^<p>/);
  });
});
