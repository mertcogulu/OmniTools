import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("text counters", () => {
  test("character counter: counts, limit, SMS and byte lengths", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/character-counter/");
    await page.getByTestId("text-input").fill("Hello 👋🏽 world");
    await expect(page.getByTestId("stat-characters")).toContainText("13");
    await expect(page.getByTestId("stat-emoji")).toContainText("1");
    await expect(page.getByTestId("tech-utf16")).toContainText("16");
    await expect(page.getByTestId("tech-utf8")).toContainText("20");
    await expect(page.getByTestId("cc-sms")).toHaveText("1 SMS segment (UCS-2) · 54 left in this segment");
    await expect(page.getByTestId("cc-nongsm")).toContainText("👋");
    await page.getByRole("button", { name: "60", exact: true }).click();
    await expect(page.getByTestId("cc-left")).toHaveText("47 characters left");
    await page.getByTestId("cc-limit").fill("10");
    await expect(page.getByTestId("cc-left")).toHaveText("3 characters over the limit");
    await page.getByTestId("text-input").fill("a".repeat(161));
    await expect(page.getByTestId("cc-sms")).toHaveText("2 SMS segments (GSM-7) · 145 left in the last segment");
    await expect(page.getByTestId("cc-nongsm")).toHaveCount(0);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("sentence counter flags long sentences, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/sentence-counter/");
    await page.getByTestId("text-input").fill("Dr. Ayşe geldi. Bugün hava çok güzel ve biz de parkta uzun uzun yürüyüp sohbet ettik!\nAlışveriş listesi");
    await expect(page.getByTestId("stat-sentences")).toContainText("3");
    await expect(page.getByTestId("sc-list-row").first()).toContainText("Dr. Ayşe geldi.");
    await page.getByTestId("sc-limit").fill("10");
    await expect(page.getByTestId("stat-long")).toContainText("1");
    await page.getByTestId("sc-list-long-only").check();
    await expect(page.getByTestId("sc-list-row")).toHaveCount(1);
    await expect(page.getByTestId("sc-list-row")).toContainText("13 kelime");
  });

  test("paragraph counter lists paragraphs with sentences", async ({ page }) => {
    await page.goto("/en/tools/paragraph-counter/");
    await page.getByTestId("text-input").fill("First paragraph. It has two sentences.\n\nSecond one\ncontinues here.\n\n\n");
    await expect(page.getByTestId("stat-paragraphs")).toContainText("2");
    await expect(page.getByTestId("pc-list-row").nth(0)).toContainText("6 words · 2 sentences");
    await expect(page.getByTestId("pc-list-row").nth(1)).toContainText("4 words · 2 sentences");
  });

  test("reading time at chosen and custom speeds, in Russian", async ({ page }) => {
    await page.goto("/ru/tools/reading-time-estimator/");
    await page.getByTestId("text-input").fill(Array.from({ length: 500 }, () => "слово").join(" "));
    await expect(page.getByTestId("rt-result")).toHaveText("2 мин 11 с");
    await page.getByTestId("rt-preset").selectOption("speaking");
    await expect(page.getByTestId("rt-result")).toHaveText("3 мин 35 с");
    await page.getByTestId("rt-preset").selectOption("custom");
    await page.getByTestId("rt-wpm").fill("500");
    await expect(page.getByTestId("rt-result")).toHaveText("1 мин 0 с");
    await expect(page.getByTestId("rt-table")).toBeVisible();
  });
});

test.describe("text extractors", () => {
  test("emails: example, options, separators and download", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/extract-email-addresses/");
    await expect(page.getByTestId("ex-count")).toHaveText("3 email addresses found");
    await expect(page.getByTestId("ex-output")).toHaveValue("ayse.yilmaz@example.com\nsales@example.org\nhelp+billing@mail.example.net");
    await page.getByTestId("ex-unique").uncheck();
    await expect(page.getByTestId("ex-count")).toHaveText("4 email addresses found");
    await page.getByTestId("ex-unique").check();
    await page.getByTestId("ex-sort").check();
    await page.getByTestId("ex-sep").selectOption("comma");
    await expect(page.getByTestId("ex-output")).toHaveValue("ayse.yilmaz@example.com, help+billing@mail.example.net, sales@example.org");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("seo-download").click()]);
    expect(download.suggestedFilename()).toBe("emails.txt");
    expect(await readFile((await download.path())!, "utf8")).toBe("ayse.yilmaz@example.com, help+billing@mail.example.net, sales@example.org");
    await page.getByTestId("text-input").fill("nothing here");
    await expect(page.getByTestId("ex-count")).toHaveText("0 email addresses found");
    await expect(page.getByTestId("ex-output")).toHaveCount(0);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("URLs: trimmed links and domains only", async ({ page }) => {
    await page.goto("/en/tools/extract-urls/");
    await expect(page.getByTestId("ex-output")).toHaveValue("https://example.com/docs/start?ref=nav\nwww.example.org/files\nhttps://en.wikipedia.org/wiki/URL_(disambiguation)");
    await page.getByTestId("ex-extra").check();
    await expect(page.getByTestId("ex-output")).toHaveValue("example.com\nwww.example.org\nen.wikipedia.org");
  });

  test("phone numbers: normalised, or as written, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/extract-phone-number-candidates/");
    await expect(page.getByTestId("ex-count")).toHaveText("4 olası telefon numarası bulundu");
    await expect(page.getByTestId("ex-output")).toHaveValue("+902125550123\n05321234567\n5550104477\n5550104478");
    await page.getByTestId("ex-extra").check();
    await expect(page.getByTestId("ex-output")).toHaveValue("+90 212 555 01 23\n0532 123 45 67\n(555) 010-4477\n555.010.4478");
  });
});
