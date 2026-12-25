import { expect, test, type Page } from "@playwright/test";
import { encodeCode128, encodeEan13 } from "@/tools/qr/barcode";
import { codabar, itf, unitsOf } from "../helpers/linear-symbols";
import { photographGrid, png, type Picture, type Shot } from "../helpers/qr-images";
import { assertNoFileUpload, recordRequests } from "./helpers";

const shoot = (units: boolean[], shot: Shot = {}): Picture => photographGrid(units.length, 30, (x) => units[x]!, { scale: 3, quiet: 12, ...shot });

/** Two pictures side by side on a light background. */
function sideBySide(a: Picture, b: Picture): Buffer {
  const width = a.width + b.width + 40;
  const height = Math.max(a.height, b.height) + 40;
  const data = new Uint8Array(width * height).fill(225);
  for (let y = 0; y < a.height; y++) data.set(a.data.subarray(y * a.width, (y + 1) * a.width), (y + 20) * width + 20);
  for (let y = 0; y < b.height; y++) data.set(b.data.subarray(y * b.width, (y + 1) * b.width), (y + 20) * width + 20 + a.width);
  return png({ width, height, data });
}

async function pasteImage(page: Page, bytes: Buffer) {
  await page.evaluate(async (b64) => {
    const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([data], "image.png", { type: "image/png" }));
    document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, bytes.toString("base64"));
}

test.describe("Barcode reader", () => {
  test("reads a book's EAN-13 and a turned Code 128 in one photo, uploading nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/barcode-reader/");
    const buffer = sideBySide(shoot(unitsOf(encodeEan13("9780201379624")), { noise: 15 }), shoot(unitsOf(encodeCode128("BOX-0042/A")), { rotate: 35, blur: 1 }));
    await page.getByTestId("file-input").setInputFiles({ name: "shelf.png", mimeType: "image/png", buffer });
    await expect(page.getByTestId("bc-count")).toHaveText("2 barcodes found");
    const results = page.getByTestId("bc-result");
    await expect(results).toHaveCount(2);
    const ean = results.filter({ hasText: "EAN-13" });
    await expect(ean.getByTestId("bc-text")).toHaveText("9780201379624");
    await expect(ean.getByTestId("bc-note")).toHaveText("A book number (ISBN-13).");
    await expect(results.filter({ hasText: "Code 128" }).getByTestId("bc-text")).toHaveText("BOX-0042/A");
    await expect(page.getByTestId("bc-marks").locator("line")).toHaveCount(2);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("reads a pasted ITF-14 carton code in Turkish, and a Codabar label", async ({ page }) => {
    await page.goto("/tr/tools/barcode-reader/");
    await expect(page.getByTestId("file-input")).toBeAttached();
    await pasteImage(page, png(shoot(itf("15400141288763", 6), { rotate: 92 })));
    await expect(page.getByTestId("bc-count")).toHaveText("1 barkod bulundu");
    await expect(page.getByTestId("bc-format")).toHaveText("ITF-14");
    await expect(page.getByTestId("bc-text")).toHaveText("15400141288763");
    await expect(page.getByTestId("bc-note")).toHaveText("Kontrol basamağı geçerli bir koli numarası (GTIN-14).");

    await page.getByTestId("file-input").setInputFiles({ name: "kutuphane.png", mimeType: "image/png", buffer: png(shoot(codabar("A31117013206375B"), { shade: 90 })) });
    await expect(page.getByTestId("bc-format")).toHaveText("Codabar");
    await expect(page.getByTestId("bc-text")).toHaveText("31117013206375");
  });

  test("says when there is no barcode, and points to the QR code reader", async ({ page }) => {
    await page.goto("/en/tools/barcode-reader/");
    const blank = png({ width: 160, height: 90, data: new Uint8Array(160 * 90).fill(210) });
    await page.getByTestId("file-input").setInputFiles({ name: "blank.png", mimeType: "image/png", buffer: blank });
    await expect(page.getByTestId("bc-none")).toContainText("No barcode could be read in this picture.");
    await expect(page.getByTestId("bc-qr-link")).toHaveAttribute("href", "/en/tools/qr-code-reader/");
    await page.getByTestId("file-input").setInputFiles({ name: "notes.png", mimeType: "image/png", buffer: Buffer.from("plain text") });
    await expect(page.getByTestId("bc-error")).toHaveText("notes.png isn't a picture this browser can open.");
  });
});
