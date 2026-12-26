import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import qrcode from "qrcode-generator";
import { photograph, png, type Shot } from "../helpers/qr-images";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

// Text as UTF-8, as the site's own generator writes it (the library keeps only low bytes otherwise).
const utf8 = new TextEncoder();
qrcode.stringToBytes = (s: string) => Array.from(utf8.encode(s));

/** A PNG photo of a QR code holding `text`. */
function qrPng(text: string, level: "L" | "M" | "Q" | "H", shot: Shot = {}): Buffer {
  const q = qrcode(0, level);
  q.addData(text, "Byte");
  q.make();
  return png(photograph(q.getModuleCount(), (x, y) => q.isDark(y, x), { scale: 6, ...shot }));
}

/** Pastes an image as a screenshot would be pasted: a paste event carrying the file. */
async function pasteImage(page: Page, bytes: Buffer) {
  await page.evaluate(async (b64) => {
    const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([data], "image.png", { type: "image/png" }));
    document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, bytes.toString("base64"));
}

test.describe("QR code reader", () => {
  test("reads a link from a turned photo, shows the address before opening and saves the text, uploading nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/qr-code-reader/");
    const url = "https://example.org/menu?table=12";
    await page.getByTestId("file-input").setInputFiles({ name: "menu.png", mimeType: "image/png", buffer: qrPng(url, "M", { rotate: 17, noise: 20 }) });
    await expect(page.getByTestId("qr-kind")).toHaveText("Link");
    await expect(page.getByTestId("qr-text")).toHaveText(url);
    const link = page.getByTestId("qr-open-link");
    await expect(link).toHaveAttribute("href", url);
    await expect(link).toHaveAttribute("rel", "noopener noreferrer nofollow");
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(page.getByTestId("qr-info")).toHaveText("Version 3 (29×29 modules) · error correction M · 33 characters");
    await expect(page.getByTestId("qr-outline")).toBeVisible();
    const saved = await downloadResult(page, "menu-qr.txt", "qr-save-text");
    expect(saved.name).toBe("menu-qr.txt");
    expect(await readFile(saved.path, "utf8")).toBe(url);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("reads a pasted Wi-Fi code in Turkish, and an inverted contact card it can save", async ({ page }) => {
    await page.goto("/tr/tools/qr-code-reader/");
    await expect(page.getByTestId("file-input")).toBeAttached();
    await pasteImage(page, qrPng('WIFI:T:WPA;S:Ev\\;Ağı;P:gizli\\:şifre;;', "Q"));
    await expect(page.getByTestId("qr-kind")).toHaveText("Wi-Fi ağı");
    await expect(page.getByTestId("qr-wifi-ssid")).toHaveText("Ev;Ağı");
    await expect(page.getByTestId("qr-wifi-password")).toHaveText("gizli:şifre");

    const card = ["BEGIN:VCARD", "VERSION:3.0", "N:Yılmaz;Ayşe;;;", "FN:Ayşe Yılmaz", "ORG:Tulyra", "TEL;TYPE=CELL:+905551234567", "EMAIL;TYPE=INTERNET:ayse@example.org", "END:VCARD"].join("\r\n");
    await page.getByTestId("file-input").setInputFiles({ name: "kart.png", mimeType: "image/png", buffer: qrPng(card, "L", { invert: true, keystone: 0.12 }) });
    await expect(page.getByTestId("qr-kind")).toHaveText("Kişi");
    await expect(page.getByTestId("qr-contact-name")).toHaveText("Ayşe Yılmaz");
    const saved = await downloadResult(page, "contact.vcf", "qr-save-vcf");
    expect(saved.name).toBe("Ayşe Yılmaz.vcf");
    expect(await readFile(saved.path, "utf8")).toBe(card + "\r\n");
  });

  test("saves an event to the calendar, and says when a picture has no code or isn't a picture", async ({ page }) => {
    await page.goto("/en/tools/qr-code-reader/");
    const event = ["BEGIN:VEVENT", "SUMMARY:Launch party", "DTSTART:20270115T190000", "DTEND:20270115T220000", "LOCATION:Main hall", "END:VEVENT"].join("\r\n");
    await page.getByTestId("file-input").setInputFiles({ name: "invite.png", mimeType: "image/png", buffer: qrPng(event, "H", { shade: 90 }) });
    await expect(page.getByTestId("qr-kind")).toHaveText("Calendar event");
    await expect(page.getByTestId("qr-event-title")).toHaveText("Launch party");
    const saved = await downloadResult(page, "event.ics", "qr-save-ics");
    expect(saved.name).toBe("Launch party.ics");
    const ics = await readFile(saved.path, "utf8");
    expect(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(ics).toContain("\r\nSUMMARY:Launch party\r\nDTSTART:20270115T190000\r\n");
    expect(ics.endsWith("END:VEVENT\r\nEND:VCALENDAR\r\n")).toBe(true);

    const blank = png({ width: 120, height: 80, data: new Uint8Array(120 * 80).fill(200) });
    await page.getByTestId("file-input").setInputFiles({ name: "blank.png", mimeType: "image/png", buffer: blank });
    await expect(page.getByTestId("qr-none")).toContainText("No QR code could be read in this picture.");
    await expect(page.getByTestId("qr-result")).toHaveCount(0);

    await page.getByTestId("file-input").setInputFiles({ name: "notes.png", mimeType: "image/png", buffer: Buffer.from("not really a picture") });
    await expect(page.getByTestId("qr-error")).toHaveText("notes.png isn't a picture this browser can open.");
  });
});
