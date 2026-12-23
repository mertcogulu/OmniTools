import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { assertNoFileUpload, downloadResult, fixture, imageSize, near, pixels, recordRequests } from "./helpers";

/** A solid-colour PNG made in the browser. */
async function solidPng(page: Page, width: number, height: number, color: string): Promise<Buffer> {
  const data = await page.evaluate(
    async ({ width, height, color }) => {
      const c = new OffscreenCanvas(width, height);
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, width, height);
      return Array.from(new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer()));
    },
    { width, height, color },
  );
  return Buffer.from(data);
}

const RED = [255, 0, 0, 255];
const GREEN = [0, 128, 0, 255];
const BLUE = [0, 0, 255, 255];
const WHITE = [255, 255, 255, 255];

async function addColours(page: Page) {
  const files = [
    { name: "red.png", mimeType: "image/png", buffer: await solidPng(page, 200, 100, "#ff0000") },
    { name: "green.png", mimeType: "image/png", buffer: await solidPng(page, 100, 100, "#008000") },
    { name: "blue.png", mimeType: "image/png", buffer: await solidPng(page, 100, 200, "#0000ff") },
  ];
  await page.getByTestId("file-input").setInputFiles(files);
  await expect(page.getByTestId("collage-item")).toHaveCount(3);
  await expect(page.getByTestId("collage-preview")).toBeVisible();
}

test.describe("Image collage maker", () => {
  test("builds a grid in the chosen order with gaps and a centred last row, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/image-collage-maker/");
    await addColours(page);
    // Move blue to the top: blue, red, green.
    await page.getByRole("button", { name: "Move up: blue.png" }).click();
    await page.getByRole("button", { name: "Move up: blue.png" }).click();
    await expect(page.getByTestId("collage-item").first()).toContainText("blue.png");
    await page.getByLabel("Width (px)").fill("410");
    await page.getByLabel("Space between images").fill("10");
    await expect(page.getByTestId("collage-size")).toHaveText("Collage size: 410 × 410 px");
    await page.getByRole("button", { name: "Make collage" }).click();
    await expect(page.getByRole("heading", { name: "Your collage is ready" })).toBeFocused();

    const { path, name } = await downloadResult(page, "grid.png");
    expect(name).toBe("collage.png");
    const bytes = await readFile(path);
    expect(imageSize(bytes)).toEqual({ width: 410, height: 410 });
    // Cells of 190 px: blue (10,10), red (210,10), green centred on the second row (110,210).
    const px = await pixels(page, bytes, [[100, 100], [300, 100], [200, 300], [5, 5], [50, 300], [360, 300]]);
    expect(px[0]).toEqual(BLUE);
    expect(px[1]).toEqual(RED);
    expect(px[2]).toEqual(GREEN);
    expect(px[3]).toEqual(WHITE);
    expect(px[4]).toEqual(WHITE);
    expect(px[5]).toEqual(WHITE);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("puts images side by side at the same height, as JPG", async ({ page }) => {
    await page.goto("/en/tools/image-collage-maker/");
    await addColours(page);
    await page.getByLabel("Side by side").check();
    await page.getByLabel("Width (px)").fill("400");
    await page.getByLabel("Space between images").fill("0");
    await page.getByLabel("JPG").check();
    // Ratios 2 + 1 + 0.5 = 3.5 → 400 / 3.5 ≈ 114 px high.
    await expect(page.getByTestId("collage-size")).toHaveText("Collage size: 400 × 114 px");
    await page.getByRole("button", { name: "Make collage" }).click();
    const { path, name } = await downloadResult(page, "row.jpg");
    expect(name).toBe("collage.jpg");
    const bytes = await readFile(path);
    expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
    expect(imageSize(bytes)).toEqual({ width: 400, height: 114 });
    const px = await pixels(page, bytes, [[100, 57], [280, 57], [370, 57]]);
    expect(near(px[0]!, RED)).toBe(true);
    expect(near(px[1]!, GREEN)).toBe(true);
    expect(near(px[2]!, BLUE)).toBe(true);
  });

  test("stacks images with a transparent background, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/image-collage-maker/");
    await page.getByTestId("file-input").setInputFiles(fixture("photo-landscape.jpg"));
    await expect(page.getByText("En az iki görsel ekleyin.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Kolaj oluştur" })).toBeDisabled();
    await page.getByTestId("file-input").setInputFiles(fixture("pdf-named-as.jpg"));
    await expect(page.getByTestId("collage-item").last()).toContainText("Bu dosya bir JPG, PNG, WebP, GIF, BMP, AVIF dosyası değil.");
    await page.getByTestId("file-input").setInputFiles(fixture("photo-portrait.jpg"));
    await page.getByLabel("Alt alta").check();
    await page.getByLabel("Genişlik (px)").fill("200");
    await page.getByLabel("Görseller arası boşluk").fill("20");
    await page.getByLabel("Şeffaf").check();
    // 160 px wide: 64×48 → 120 high, 48×64 → 213 high; 20 + 120 + 20 + 213.33 + 20.
    await expect(page.getByTestId("collage-size")).toHaveText("Kolaj boyutu: 200 × 393 px");
    await page.getByRole("button", { name: "Kolaj oluştur" }).click();
    const { path, name } = await downloadResult(page, "stack.png");
    expect(name).toBe("kolaj.png");
    const bytes = await readFile(path);
    expect(imageSize(bytes)).toEqual({ width: 200, height: 393 });
    const px = await pixels(page, bytes, [[5, 5], [100, 80], [100, 150]]);
    expect(px[0]![3]).toBe(0);
    expect(px[1]![3]).toBe(255);
    expect(px[2]![3]).toBe(0);
  });
});
