import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

const CHROME_WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

test.describe("User agent parser", () => {
  test("starts with this browser, parses several lines and spots bots without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/user-agent-parser/");
    await expect(page.getByTestId("ua-input")).not.toHaveValue("");
    await expect(page.getByTestId("ua-result")).toHaveCount(1);
    await expect(page.getByTestId("ua-browser")).not.toHaveText("Not recognised");
    await page.getByTestId("ua-input").fill(`${CHROME_WIN}\n\n${GOOGLEBOT}`);
    await expect(page.getByTestId("ua-count")).toHaveText("2 user agents");
    const [chrome, bot] = [page.getByTestId("ua-result").nth(0), page.getByTestId("ua-result").nth(1)];
    await expect(chrome.getByTestId("ua-browser")).toHaveText("Chrome 131.0.0.0");
    await expect(chrome.getByTestId("ua-engine")).toHaveText("Blink 131.0.0.0");
    await expect(chrome.getByTestId("ua-os")).toHaveText("Windows 10 or 11");
    await expect(chrome.getByTestId("ua-device")).toHaveText("Desktop");
    await expect(chrome.getByTestId("ua-notes")).toContainText("Reduced user agent");
    await expect(bot.getByTestId("ua-bot")).toHaveText("Bot or automated client: Googlebot");
    await page.getByTestId("ua-hints").click();
    await expect(page.getByTestId("ua-hints-list").or(page.getByTestId("ua-hints-none"))).toBeVisible();
    await page.getByTestId("ua-mine").click();
    await expect(page.getByTestId("ua-result")).toHaveCount(1);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("explains an iPhone user agent in Turkish and gives JSON", async ({ page }) => {
    await page.goto("/tr/tools/user-agent-parser/");
    await page.getByTestId("ua-input").fill(IPHONE);
    await expect(page.getByTestId("ua-browser")).toHaveText("Safari 18.1");
    await expect(page.getByTestId("ua-os")).toHaveText("iOS 18.1");
    await expect(page.getByTestId("ua-device")).toHaveText("Telefon · iPhone");
    await page.getByText("JSON olarak sonuç").click();
    await expect(page.getByTestId("ua-json")).toContainText('"type": "mobile"');
    await page.getByTestId("ua-clear").click();
    await expect(page.getByTestId("ua-result")).toHaveCount(0);
  });
});
