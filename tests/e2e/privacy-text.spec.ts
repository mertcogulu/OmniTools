import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("Masking and tracking tools", () => {
  test("mask email addresses with each option, without sending the text", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/mask-email-addresses/");
    await page.getByTestId("mask-input").fill("Write to john.smith@example.com or ayşe@örnek.com.tr.\nNot an address: a@b");
    await expect(page.getByTestId("mask-output")).toHaveText("Write to j*********@example.com or a***@örnek.com.tr.\nNot an address: a@b");
    await expect(page.getByTestId("mask-count")).toHaveText("2 email addresses masked.");
    await page.getByTestId("mask-domain").selectOption("tld");
    await page.getByTestId("mask-fixed").check();
    await expect(page.getByTestId("mask-output")).toContainText("j***@***.com or a***@***.***.tr.");
    await page.getByTestId("mask-keep-start").selectOption("0");
    await page.getByTestId("mask-char").selectOption("•");
    await expect(page.getByTestId("mask-output")).toContainText("•••@•••.com");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
    expect(requests.some((r) => r.url().includes("example.com") || r.url().includes("john"))).toBe(false);
  });

  test("mask phone numbers, skipping dates and IPs", async ({ page }) => {
    await page.goto("/en/tools/mask-phone-numbers/");
    await page.getByTestId("mask-input").fill("Call +90 532 123 45 67 or (212) 555-0199 on 2024-01-15 from 192.168.1.10.");
    await expect(page.getByTestId("mask-output")).toHaveText("Call +90 *** *** ** 67 or (***) ***-**99 on 2024-01-15 from 192.168.1.10.");
    await expect(page.getByTestId("mask-count")).toHaveText("2 phone numbers masked.");
    await page.getByTestId("mask-country").uncheck();
    await page.getByTestId("mask-keep-last").selectOption("4");
    await expect(page.getByTestId("mask-output")).toHaveText("Call +** *** *** 45 67 or (***) ***-0199 on 2024-01-15 from 192.168.1.10.");
    await page.goto("/ru/tools/mask-phone-numbers/");
    await page.getByTestId("mask-input").fill("+7 495 123-45-67, +7 495 765-43-21");
    await expect(page.getByTestId("mask-count")).toHaveText("Замаскировано 2 номера.");
  });

  test("inspect tracking parameters and copy the clean link", async ({ page }) => {
    await page.goto("/en/tools/inspect-url-tracking-parameters/");
    await expect(page.getByTestId("trk-summary")).toHaveText("4 tracking parameters.");
    await expect(page.getByTestId("trk-row-mc_eid")).toContainText("Recipient ID");
    await expect(page.getByTestId("trk-row-mc_eid")).toContainText("Mailchimp");
    await expect(page.getByTestId("trk-row-fbclid")).toContainText("Meta (Facebook)");
    await expect(page.getByTestId("trk-row-id")).toContainText("Not a known tracker");
    await expect(page.getByTestId("trk-cleaned")).toHaveText("https://shop.example.com/item?id=12#reviews");
    await page.getByTestId("trk-input").fill("https://example.com/?q=shoes\nnot a link\nexample.org/x?gclid=abc&page=2");
    await expect(page.getByTestId("trk-card")).toHaveCount(2);
    await expect(page.getByTestId("trk-summary").first()).toHaveText("No known tracking parameters.");
    await expect(page.getByTestId("trk-cleaned")).toHaveText("https://example.org/x?page=2");
    await expect(page.getByText("1 line that is not a link was skipped.")).toBeVisible();
  });
});
