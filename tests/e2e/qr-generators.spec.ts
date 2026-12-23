import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import jsQR from "jsqr";
import { assertNoFileUpload, recordRequests } from "./helpers";

/** Decode a downloaded PNG: pixels via the browser, QR via jsQR (independent of the generator). */
async function decodePng(page: Page, bytes: Uint8Array): Promise<string | null> {
  const { data, width, height } = await page.evaluate(async (arr) => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(arr)]));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    return { data: Array.from(ctx.getImageData(0, 0, bitmap.width, bitmap.height).data), width: bitmap.width, height: bitmap.height };
  }, Array.from(bytes));
  return jsQR(Uint8ClampedArray.from(data), width, height)?.data ?? null;
}

async function scan(page: Page): Promise<{ text: string | null; name: string }> {
  const [d] = await Promise.all([page.waitForEvent("download"), page.getByTestId("download-png").click()]);
  const path = test.info().outputPath(d.suggestedFilename());
  await d.saveAs(path);
  return { text: await decodePng(page, new Uint8Array(await readFile(path))), name: d.suggestedFilename() };
}

test.describe("Dedicated QR generators", () => {
  test("Wi-Fi: only the Wi-Fi form, and a code that joins the network", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/wi-fi-qr-generator/");
    await expect(page.getByRole("button", { name: "Text or link" })).toHaveCount(0);
    await page.getByLabel("Network name (SSID)").fill("Cafe Guest");
    await page.getByLabel("Password").fill("latte2026");
    const { text, name } = await scan(page);
    expect(text).toBe("WIFI:T:WPA;S:Cafe Guest;P:latte2026;;");
    expect(name).toBe("wifi-qr.png");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("vCard: a contact card that scans back", async ({ page }) => {
    await page.goto("/en/tools/vcard-qr-generator/");
    await page.getByLabel("First name").fill("Ada");
    await page.getByLabel("Last name").fill("Lovelace");
    await page.getByLabel("Company").fill("Analytical, Ltd.");
    await page.getByLabel("Mobile").fill("+44 20 7946 0000");
    await page.getByLabel("E-mail").fill("ada@example.com");
    const { text, name } = await scan(page);
    expect(text).toBe(
      ["BEGIN:VCARD", "VERSION:3.0", "N:Lovelace;Ada;;;", "FN:Ada Lovelace", "ORG:Analytical\\, Ltd.", "TEL;TYPE=CELL:+44 20 7946 0000", "EMAIL;TYPE=INTERNET:ada@example.com", "END:VCARD"].join("\r\n"),
    );
    expect(name).toBe("contact-qr.png");
  });

  test("E-mail, SMS and phone codes", async ({ page }) => {
    await page.goto("/en/tools/email-qr-generator/");
    await page.getByLabel("To", { exact: true }).fill("hello@example.com");
    await page.getByLabel("Subject (optional)").fill("Order 42");
    expect((await scan(page)).text).toBe("mailto:hello@example.com?subject=Order%2042");

    await page.goto("/en/tools/sms-qr-generator/");
    await page.getByLabel("Phone number", { exact: true }).fill("+90 (532) 123 45 67");
    await page.getByLabel("Message (optional)").fill("JOIN");
    expect((await scan(page)).text).toBe("SMSTO:+905321234567:JOIN");

    await page.goto("/en/tools/phone-qr-generator/");
    await page.getByLabel("Phone number", { exact: true }).fill("+1 555 0100");
    expect((await scan(page)).text).toBe("tel:+15550100");
  });

  test("Calendar: timed and all-day events, and a clear error for an end before the start", async ({ page }) => {
    await page.goto("/en/tools/calendar-qr-generator/");
    await page.getByLabel("Event name").fill("Launch party");
    await page.getByLabel("Starts").fill("2027-03-05T19:30");
    await page.getByLabel("Ends (optional)").fill("2027-03-05T18:00");
    await expect(page.getByTestId("qr-event-error")).toHaveText("The end is before the start.");
    await expect(page.getByTestId("qr-preview")).toHaveCount(0);
    await page.getByLabel("Ends (optional)").fill("2027-03-05T23:00");
    await page.getByLabel("Location (optional)").fill("Rooftop");
    expect((await scan(page)).text).toBe(["BEGIN:VEVENT", "SUMMARY:Launch party", "DTSTART:20270305T193000", "DTEND:20270305T230000", "LOCATION:Rooftop", "END:VEVENT"].join("\r\n"));

    await page.getByLabel("All day").check();
    await page.getByLabel("Ends (optional)").fill("2027-03-06");
    expect((await scan(page)).text).toBe(["BEGIN:VEVENT", "SUMMARY:Launch party", "DTSTART;VALUE=DATE:20270305", "DTEND;VALUE=DATE:20270307", "LOCATION:Rooftop", "END:VEVENT"].join("\r\n"));
  });

  test("the general generator offers every content type, in Turkish too", async ({ page }) => {
    await page.goto("/tr/tools/qr-code-generator/");
    for (const name of ["Metin veya bağlantı", "Wi-Fi", "E-posta", "Telefon", "SMS", "Kişi", "Etkinlik"]) await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Kişi", exact: true }).click();
    await page.getByLabel("Şirket").fill("Tulyra");
    expect((await scan(page)).text).toContain("FN:Tulyra");
  });
});
