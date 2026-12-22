import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import jsQR from "jsqr";
import { assertNoFileUpload, imageSize, recordRequests } from "./helpers";

const TOOL = "/en/tools/qr-code-generator/";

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

async function download(page: Page, testId: string, file: string) {
  const [d] = await Promise.all([page.waitForEvent("download"), page.getByTestId(testId).click()]);
  const path = test.info().outputPath(file);
  await d.saveAs(path);
  return { bytes: new Uint8Array(await readFile(path)), name: d.suggestedFilename() };
}

test.describe("QR code generator", () => {
  test("makes a link QR code that scans back, as PNG and SVG, without sending anything", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto(TOOL);
    await page.getByTestId("qr-text").fill("https://example.com/menü?tisch=4");
    await expect(page.getByTestId("qr-preview")).toBeVisible();
    await page.getByLabel("PNG size").selectOption("512");
    const png = await download(page, "download-png", "qr.png");
    expect(png.name).toBe("qr-code.png");
    const { width } = imageSize(png.bytes);
    expect(width).toBeGreaterThan(450);
    expect(width).toBeLessThan(580);
    expect(await decodePng(page, png.bytes)).toBe("https://example.com/menü?tisch=4");

    const svg = await download(page, "download-svg", "qr.svg");
    expect(svg.name).toBe("qr-code.svg");
    expect(new TextDecoder().decode(svg.bytes)).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("makes a Wi-Fi code phones understand", async ({ page }) => {
    await page.goto(TOOL);
    await page.getByRole("button", { name: "Wi-Fi" }).click();
    await page.getByLabel("Network name (SSID)").fill("Ev;Ağı");
    await page.getByLabel("Password").fill("gizli:şifre");
    await page.getByLabel("Highest").check();
    const png = await download(page, "download-png", "wifi.png");
    expect(await decodePng(page, png.bytes)).toBe(String.raw`WIFI:T:WPA;S:Ev\;Ağı;P:gizli\:şifre;;`);
  });

  test("warns about unreadable colours and too much content", async ({ page }) => {
    await page.goto(TOOL);
    await page.getByTestId("qr-text").fill("hello");
    await page.getByLabel(/^Code colour/).fill("#ffffff");
    await page.getByLabel(/^Background/).fill("#000000");
    await expect(page.getByTestId("qr-colour-warning")).toContainText("light codes on dark backgrounds");
    await page.getByLabel("Highest").check();
    await page.getByTestId("qr-text").fill("x".repeat(2000));
    await expect(page.getByText("This is too much content for one QR code.")).toBeVisible();
    await expect(page.getByTestId("qr-preview")).toHaveCount(0);
  });
});
