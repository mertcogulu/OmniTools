import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { assertNoFileUpload, downloadResult, fixture, imageSize, near, pixels, recordRequests } from "./helpers";

const RED = [255, 0, 0];
const BLUE = [0, 0, 255];
const WHITE = [255, 255, 255];
const file = (name: string, bytes: Uint8Array) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });

/** A 24-bit BMP, `w`×`h`, left half red and right half blue. */
function bmp(w: number, h: number): Uint8Array {
  const row = Math.ceil((w * 3) / 4) * 4;
  const out = new Uint8Array(54 + row * h);
  const v = new DataView(out.buffer);
  out.set([0x42, 0x4d]);
  v.setUint32(2, out.length, true);
  v.setUint32(10, 54, true);
  v.setUint32(14, 40, true);
  v.setInt32(18, w, true);
  v.setInt32(22, h, true);
  v.setUint16(26, 1, true);
  v.setUint16(28, 24, true);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) out.set(x < w / 2 ? [0, 0, 255] : [255, 0, 0], 54 + y * row + x * 3); // BGR
  return out;
}

/** A 2×1 GIF: one red and one blue pixel (LZW codes clear, 0, 1, end). */
const GIF = new Uint8Array([
  ...Array.from("GIF89a", (c) => c.charCodeAt(0)), 2, 0, 1, 0, 0x80, 0, 0,
  255, 0, 0, 0, 0, 255,
  0x2c, 0, 0, 0, 0, 2, 0, 1, 0, 0,
  2, 2, 0x44, 0x0a, 0,
  0x3b,
]);

/** Encode a 40×20 image in the browser: left half red, right half transparent. */
async function encodeInPage(page: Page, type: string): Promise<Uint8Array> {
  const data = await page.evaluate(async (type) => {
    const canvas = new OffscreenCanvas(40, 20);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#ff0000";
    ctx.fillRect(0, 0, 20, 20);
    const blob = await canvas.convertToBlob({ type, quality: 0.95 });
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  }, type);
  return new Uint8Array(data);
}

async function sizeInPage(page: Page, bytes: Uint8Array): Promise<{ width: number; height: number }> {
  return page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(data)]));
    return { width: bitmap.width, height: bitmap.height };
  }, Array.from(bytes));
}

test.describe("Image format converters", () => {
  test("JPG to WebP makes a smaller WebP, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/jpg-to-webp/");
    await expect(page.getByText("Some browsers, such as Safari, can't save WebP")).toHaveCount(0);
    await page.getByTestId("file-input").setInputFiles(fixture("photo-landscape.jpg"));
    await expect(page.getByTestId("image-item")).toContainText("64 × 48 px");
    await expect(page.getByText(/Some browsers, such as Safari, can't save WebP/)).toBeVisible();
    await expect(page.getByText("Quality: 80")).toBeVisible();
    await page.getByRole("button", { name: "Convert to WebP" }).click();
    await expect(page.getByRole("heading", { name: "Your WebP images are ready" })).toBeFocused();
    const { path, name } = await downloadResult(page, "out.webp");
    expect(name).toBe("photo-landscape.webp");
    const bytes = new Uint8Array(await readFile(path));
    expect(Buffer.from(bytes.subarray(8, 12)).toString()).toBe("WEBP");
    expect(await sizeInPage(page, bytes)).toEqual({ width: 64, height: 48 });
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("PNG to WebP keeps transparency", async ({ page }) => {
    await page.goto("/en/tools/png-to-webp/");
    const png = await encodeInPage(page, "image/png");
    await page.getByTestId("file-input").setInputFiles(file("logo.png", png));
    await page.getByRole("button", { name: "Convert to WebP" }).click();
    const { path, name } = await downloadResult(page, "out.webp");
    expect(name).toBe("logo.webp");
    const [left, right] = await pixels(page, new Uint8Array(await readFile(path)), [[5, 10], [35, 10]]);
    expect(near(left, [...RED, 255]), `left ${left}`).toBe(true);
    expect(right[3], `right alpha ${right}`).toBeLessThan(20);
  });

  test("WebP to JPG fills transparency with the chosen background, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/webp-to-jpg/");
    const webp = await encodeInPage(page, "image/webp");
    await page.getByTestId("file-input").setInputFiles(file("çıkartma.webp", webp));
    await expect(page.getByTestId("image-item")).toContainText("40 × 20 px");
    await page.getByRole("button", { name: "JPG biçimine dönüştür" }).click();
    const { path, name } = await downloadResult(page, "out.jpg");
    expect(name).toBe("çıkartma.jpg");
    const bytes = new Uint8Array(await readFile(path));
    expect(imageSize(bytes)).toEqual({ width: 40, height: 20 });
    const [left, right] = await pixels(page, bytes, [[5, 10], [35, 10]]);
    expect(near(left, RED), `left ${left}`).toBe(true);
    expect(near(right, WHITE), `right ${right}`).toBe(true);
  });

  test("WebP to PNG keeps transparency", async ({ page }) => {
    await page.goto("/en/tools/webp-to-png/");
    await page.getByTestId("file-input").setInputFiles(file("a.webp", await encodeInPage(page, "image/webp")));
    await expect(page.getByText("PNG is lossless: the picture stays exactly as it is.")).toBeVisible();
    await page.getByRole("button", { name: "Convert to PNG" }).click();
    const { path } = await downloadResult(page, "out.png");
    const bytes = new Uint8Array(await readFile(path));
    expect(imageSize(bytes)).toEqual({ width: 40, height: 20 });
    const [, right] = await pixels(page, bytes, [[5, 10], [35, 10]]);
    expect(right[3]).toBeLessThan(20);
  });

  test("BMP to PNG keeps every pixel, in Russian", async ({ page }) => {
    await page.goto("/ru/tools/bmp-to-png/");
    await page.getByTestId("file-input").setInputFiles(file("скан.bmp", bmp(10, 4)));
    await page.getByRole("button", { name: "Преобразовать в PNG" }).click();
    const { path, name } = await downloadResult(page, "out.png");
    expect(name).toBe("скан.png");
    const bytes = new Uint8Array(await readFile(path));
    expect(imageSize(bytes)).toEqual({ width: 10, height: 4 });
    const [left, right] = await pixels(page, bytes, [[0, 0], [9, 3]]);
    expect(left).toEqual([...RED, 255]);
    expect(right).toEqual([...BLUE, 255]);
  });

  test("GIF to PNG converts the first frame and says so", async ({ page }) => {
    await page.goto("/en/tools/gif-to-png/");
    await page.getByTestId("file-input").setInputFiles(file("tiny.gif", GIF));
    await expect(page.getByTestId("image-item")).toContainText("2 × 1 px");
    await expect(page.getByText("Animated GIFs: only the first frame is converted.")).toBeVisible();
    await page.getByRole("button", { name: "Convert to PNG" }).click();
    const { path } = await downloadResult(page, "out.png");
    const [a, b] = await pixels(page, new Uint8Array(await readFile(path)), [[0, 0], [1, 0]]);
    expect(a).toEqual([...RED, 255]);
    expect(b).toEqual([...BLUE, 255]);
  });

  test("refuses files of another format by content, and suggests BMP to PNG from the home page", async ({ page }) => {
    await page.goto("/en/tools/bmp-to-png/");
    await page.getByTestId("file-input").setInputFiles(fixture("graphic.png"));
    await expect(page.getByTestId("image-item")).toContainText("isn't a BMP file");
    await page.goto("/en/");
    await page.getByTestId("file-input").setInputFiles(file("old.bmp", bmp(4, 4)));
    await page.getByRole("button", { name: /BMP to PNG/ }).click();
    await expect(page).toHaveURL(/\/en\/tools\/bmp-to-png\/$/);
    await expect(page.getByTestId("image-item")).toContainText("4 × 4 px");
  });
});
