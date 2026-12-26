import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("Study schedule maker", () => {
  test("plans sessions before each exam, warns when time runs short and exports a calendar", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/study-schedule-maker/");
    // 2027-01-04 is a Monday.
    await page.getByTestId("st-start").fill("2027-01-04");
    await page.getByTestId("st-end").fill("2027-01-10");
    const names = page.getByTestId("st-name");
    const hours = page.getByTestId("st-hours");
    const dues = page.getByTestId("st-due");
    await names.nth(0).fill("Algebra");
    await hours.nth(0).fill("3");
    await dues.nth(0).fill("2027-01-07");
    await names.nth(1).fill("Biology");
    await hours.nth(1).fill("2");
    await dues.nth(1).fill("2027-01-09");
    await page.getByRole("button", { name: "Remove Essay" }).click();
    await page.getByTestId("st-review").uncheck();
    await expect(page.getByTestId("st-summary")).toContainText("8 sessions over 3 days.");
    await expect(page.getByTestId("st-missing")).toHaveCount(0);
    await expect(page.getByText("Exam: Thu, Jan 7").first()).toBeVisible();

    await hours.nth(0).fill("10");
    await expect(page.getByTestId("st-missing")).toHaveText("Algebra: 4 h of 10 h doesn't fit before the exam.");

    await hours.nth(0).fill("3");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("st-ics").click()]);
    expect(download.suggestedFilename()).toBe("study-schedule.ics");
    const ics = await readFile((await download.path())!, "utf8");
    expect(ics).toContain("DTSTART:20270104T170000\r\n");
    expect(ics).toContain("SUMMARY:Algebra\r\n");
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(8);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("works in Turkish with a review session", async ({ page }) => {
    await page.goto("/tr/tools/study-schedule-maker/");
    await page.getByTestId("st-start").fill("2027-01-04");
    await page.getByTestId("st-end").fill("2027-01-04");
    await page.getByRole("button", { name: "Ödev dersini kaldır" }).click();
    await page.getByRole("button", { name: "Tarih dersini kaldır" }).click();
    await page.getByTestId("st-hours").first().fill("1");
    await page.getByTestId("st-due").first().fill("2027-01-06");
    await expect(page.getByTestId("st-summary")).toContainText("2 günde 3 oturum.");
    await expect(page.getByText("Matematik").first()).toBeVisible();
    await expect(page.getByText("50 dk · tekrar").first()).toBeVisible();
  });
});

test.describe("Reading progress tracker", () => {
  test("shares pages over the days to a finish date and prints a log", async ({ page }) => {
    await page.goto("/en/tools/reading-progress-tracker/");
    await page.getByTestId("rp-title").fill("The Long Book");
    await page.getByTestId("rp-total").fill("300");
    await page.getByTestId("rp-done").fill("20");
    await page.getByTestId("rp-start").fill("2027-01-04");
    await page.getByTestId("rp-by").fill("2027-01-10");
    await expect(page.getByTestId("rp-summary")).toContainText("20 of 300 pages read");
    await expect(page.getByTestId("rp-summary")).toContainText("7%");
    await expect(page.getByTestId("rp-result")).toHaveText("Read about 40 pages a day on 7 reading days to finish on Sun, Jan 10, 2027.");
    await expect(page.getByText("21–60").first()).toBeVisible();
    await expect(page.getByText("The Long Book").first()).toBeVisible();
    await expect(page.getByTestId("print")).toBeEnabled();
  });

  test("plans at a fixed pace on chosen days, in Turkish, and explains impossible goals", async ({ page }) => {
    await page.goto("/tr/tools/reading-progress-tracker/");
    await page.getByTestId("rp-total").fill("100");
    await page.getByTestId("rp-start").fill("2027-01-08");
    await page.getByTestId("rp-mode").selectOption("pace");
    await page.getByTestId("rp-pace").fill("30");
    await page.getByTestId("rp-day-0").uncheck();
    await page.getByTestId("rp-day-6").uncheck();
    await expect(page.getByTestId("rp-result")).toContainText("Günde 30 sayfayla 4 okuma günü sonra");
    await expect(page.getByTestId("rp-result")).toContainText("2027");
    await page.getByTestId("rp-done").fill("100");
    await expect(page.getByTestId("rp-error")).toHaveText("Okunacak sayfa kalmadı.");
  });
});
