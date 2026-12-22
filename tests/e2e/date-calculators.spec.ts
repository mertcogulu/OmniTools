import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("Date calculators", () => {
  test("age in English and Russian plurals", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/age-calculator/");
    await expect(page.getByText("Enter a date of birth to see the age.")).toBeVisible();
    await page.getByTestId("date-a").fill("1990-06-15");
    await page.getByTestId("date-b").fill("2026-12-22");
    await expect(page.getByTestId("date-main")).toHaveText("36 years, 6 months, 7 days");
    await expect(page.getByTestId("date-days")).toHaveText("13,339 days");
    await expect(page.getByTestId("date-birthday")).toHaveText("in 175 days");
    await expect(page.getByTestId("date-weekday")).toHaveText("Friday");
    assertNoFileUpload(requests, new URL(baseURL!).origin);

    await page.goto("/ru/tools/age-calculator/");
    await page.getByTestId("date-a").fill("2004-02-29");
    await page.getByTestId("date-b").fill("2026-03-22");
    await expect(page.getByTestId("date-main")).toHaveText("22 года, 22 дня");
  });

  test("date difference, inclusive and swapped", async ({ page }) => {
    await page.goto("/en/tools/date-difference-calculator/");
    await page.getByTestId("date-a").fill("2026-12-22");
    await page.getByTestId("date-b").fill("2027-04-01");
    await expect(page.getByTestId("date-main")).toHaveText("100 days");
    await expect(page.getByTestId("date-weeks")).toHaveText("14 weeks, 2 days");
    await expect(page.getByTestId("date-ymd")).toHaveText("3 months, 10 days");
    await page.getByTestId("date-inclusive").check();
    await expect(page.getByTestId("date-main")).toHaveText("101 days");
    await page.getByTestId("date-a").fill("2027-12-22");
    await expect(page.getByText("The end date was earlier")).toBeVisible();
  });

  test("add to a date with month-end clamping, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/add-days-to-date/");
    await page.getByTestId("date-a").fill("2024-01-31");
    await page.getByTestId("date-amount").fill("1");
    await page.getByTestId("date-unit").selectOption("months");
    await expect(page.getByTestId("date-main")).toHaveText("29 Şubat 2024 Perşembe");
    await expect(page.getByText("ayın son gününe kaydırıldı")).toBeVisible();
    await page.getByRole("button", { name: "Çıkar" }).click();
    await page.getByTestId("date-unit").selectOption("days");
    await page.getByTestId("date-amount").fill("31");
    await expect(page.getByTestId("date-main")).toHaveText("31 Aralık 2023 Pazar");
  });

  test("business days: count with holidays, and add", async ({ page }) => {
    await page.goto("/en/tools/business-days-calculator/");
    await page.getByTestId("date-a").fill("2026-12-01");
    await page.getByTestId("date-b").fill("2026-12-31");
    await expect(page.getByTestId("date-main")).toHaveText("23 working days");
    await page.getByTestId("date-holidays").fill("2026-12-25\n2026-12-26");
    await expect(page.getByTestId("date-main")).toHaveText("22 working days");
    await expect(page.getByTestId("date-off")).toHaveText("9 days");
    await page.getByTestId("date-weekend").selectOption("sun");
    await expect(page.getByTestId("date-main")).toHaveText("25 working days");
    await page.getByRole("button", { name: "Add working days" }).click();
    await page.getByTestId("date-weekend").selectOption("sat-sun");
    await page.getByTestId("date-a").fill("2026-12-22");
    await page.getByTestId("date-amount").fill("10");
    await expect(page.getByTestId("date-main")).toHaveText("Wednesday, January 6, 2027");
  });
});
