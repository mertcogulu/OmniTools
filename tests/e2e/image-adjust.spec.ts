import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { assertNoFileUpload, downloadResult, fixture, imageSize, near, pixels, recordRequests } from "./helpers";

const file = (name: string, bytes: Uint8Array) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });

/** A 40×20 PNG: left half solid (r, g, b), right half white. */
async function halves(page: Page, color: string): Promise<Uint8Array> {
  const data = await page.evaluate(async (color) => {
    const canvas = new OffscreenCanvas(40, 20);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, 40, 20);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 20, 20);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  }, color);
  return new Uint8Array(data);
}

/** Move a range slider to `value` (fill sets the value and fires input/change). */
async function slide(page: Page, label: RegExp, value: number) {
  await page.getByRole("slider", { name: label }).fill(String(value));
}

async function run(page: Page, action: string, ext: string) {
  await page.getByRole("button", { name: action }).click();
  const { path, name } = await downloadResult(page, `out${ext}`);
  return { bytes: new Uint8Array(await readFile(path)), name };
}

test.describe("Image adjustments", () => {
  test("brightness: exact values, preview on the thumbnail, no upload", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/adjust-brightness/");
    await page.getByTestId("file-input").setInputFiles(file("dim.png", await halves(page, "#644b32")));
    await expect(page.getByTestId("adjust-value")).toHaveText("+20%");
    await slide(page, /Brightness/, 50);
    await expect(page.getByTestId("adjust-value")).toHaveText("+50%");
    await expect(page.getByTestId("image-item").locator("img")).toHaveCSS("filter", "brightness(1.5)");
    const { bytes, name } = await run(page, "Apply brightness", ".png");
    expect(name).toBe("dim-brightness.png");
    const [left, right] = await pixels(page, bytes, [[5, 10], [35, 10]]);
    // 75 × 1.5 = 112.5 rounds to even, as Uint8ClampedArray does.
    expect(left).toEqual([150, 112, 75, 255]);
    expect(right).toEqual([255, 255, 255, 255]);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("contrast down to flat gray, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/adjust-contrast/");
    await page.getByTestId("file-input").setInputFiles(file("foto.png", await halves(page, "#000000")));
    await slide(page, /Kontrast/, -100);
    await expect(page.getByTestId("adjust-value")).toHaveText("-100%");
    const { bytes, name } = await run(page, "Kontrastı uygula", ".png");
    expect(name).toBe("foto-kontrast.png");
    const [left, right] = await pixels(page, bytes, [[5, 10], [35, 10]]);
    expect(left).toEqual([128, 128, 128, 255]);
    expect(right).toEqual([128, 128, 128, 255]);
  });

  test("saturation -100% gives the grayscale weights, with a JPG kept as JPG", async ({ page }) => {
    await page.goto("/en/tools/adjust-saturation/");
    await page.getByTestId("file-input").setInputFiles(fixture("photo-landscape.jpg"));
    await slide(page, /Saturation/, -100);
    await expect(page.getByText("Quality: 90")).toBeVisible();
    const { bytes, name } = await run(page, "Apply saturation", ".jpg");
    expect(name).toBe("photo-landscape-saturation.jpg");
    expect(imageSize(bytes)).toEqual({ width: 64, height: 48 });
    for (const px of await pixels(page, bytes, [[5, 5], [32, 24], [60, 44]])) {
      expect(Math.max(px[0]!, px[1]!, px[2]!) - Math.min(px[0]!, px[1]!, px[2]!), `pixel ${px}`).toBeLessThanOrEqual(6);
    }
  });

  test("blur smooths the edge between the halves, in Russian", async ({ page }) => {
    await page.goto("/ru/tools/blur-image/");
    await page.getByTestId("file-input").setInputFiles(file("фон.png", await halves(page, "#000000")));
    await expect(page.getByTestId("adjust-value")).toHaveText("8 px");
    await slide(page, /Радиус размытия/, 4);
    const { bytes, name } = await run(page, "Размыть", ".png");
    expect(name).toBe("фон-razmyto.png");
    const row = await pixels(page, bytes, [[2, 10], [17, 10], [19, 10], [20, 10], [22, 10], [37, 10]]);
    const red = row.map((p) => p[0]!);
    expect(red[0]).toBe(0);
    expect(red[5]).toBe(255);
    expect(red[2]).toBeGreaterThan(30);
    expect(red[3]).toBeLessThan(225);
    expect([...red].sort((a, b) => a - b)).toEqual(red);
  });

  test("pixelate averages blocks exactly", async ({ page }) => {
    await page.goto("/en/tools/pixelate-image/");
    await page.getByTestId("file-input").setInputFiles(file("tiles.png", await halves(page, "#000000")));
    await slide(page, /Block size/, 30);
    await expect(page.getByTestId("adjust-value")).toHaveText("30 px");
    const { bytes } = await run(page, "Pixelate", ".png");
    const [a, b, c] = await pixels(page, bytes, [[0, 0], [29, 19], [35, 5]]);
    // First block covers 20 black and 10 white columns: 255 × 10 / 30 = 85.
    expect(a).toEqual([85, 85, 85, 255]);
    expect(b).toEqual([85, 85, 85, 255]);
    expect(c).toEqual([255, 255, 255, 255]);
  });

  test("blur works on a real photo and keeps its size", async ({ page }) => {
    await page.goto("/en/tools/blur-image/");
    await page.getByTestId("file-input").setInputFiles(fixture("photo-landscape.jpg"));
    const { bytes } = await run(page, "Blur", ".jpg");
    expect(imageSize(bytes)).toEqual({ width: 64, height: 48 });
    // Neighbouring pixels end up close together once blurred.
    const [p1, p2] = await pixels(page, bytes, [[31, 24], [33, 24]]);
    expect(near(p1!, p2!, 30), `${p1} vs ${p2}`).toBe(true);
  });
});
