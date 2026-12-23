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

/** Pixels on a grid across the whole image, every `step` px. */
function grid(width: number, height: number, step: number): [number, number][] {
  const out: [number, number][] = [];
  for (let y = step / 2; y < height; y += step) for (let x = step / 2; x < width; x += step) out.push([x, y]);
  return out;
}

const BLUE = [0, 0, 255, 255];
const RED = [255, 0, 0, 255];

test.describe("Add text to image", () => {
  test("draws the text where asked, keeps the size and format, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/add-text-to-image/");
    const blue = await solidPng(page, 400, 300, "#0000ff");
    await page.getByTestId("file-input").setInputFiles([{ name: "blue.png", mimeType: "image/png", buffer: blue }]);
    await expect(page.getByTestId("overlay-preview")).toBeVisible();
    await page.getByTestId("overlay-text").fill("HELLO");
    await page.getByLabel("Colour").fill("#ffff00");
    await page.getByLabel("Outline for contrast").uncheck();
    await page.getByLabel("Text size").fill("20");
    await page.getByLabel("Opacity").fill("100");
    await page.getByRole("radio", { name: "Top left" }).check({ force: true });
    await page.getByLabel("Distance from edge").fill("0");
    await page.getByRole("button", { name: "Add text" }).click();
    await expect(page.getByRole("heading", { name: "Your images are ready" })).toBeFocused();

    const { path, name } = await downloadResult(page, "out.png");
    expect(name).toBe("blue-text.png");
    const bytes = await readFile(path);
    expect(imageSize(bytes)).toEqual({ width: 400, height: 300 });
    // 20 % of 300 = 60 px text in the top-left corner; the rest stays blue.
    const top = await pixels(page, bytes, grid(200, 72, 4));
    expect(top.some((p) => near(p, [255, 255, 0, 255], 10))).toBe(true);
    const rest = await pixels(page, bytes, [[390, 290], [200, 200], [20, 250], [390, 20]]);
    for (const p of rest) expect(p).toEqual(BLUE);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("handles a batch and keeps JPG as JPG, with a ZIP", async ({ page }) => {
    await page.goto("/en/tools/add-text-to-image/");
    const blue = await solidPng(page, 200, 100, "#0000ff");
    await page.getByTestId("file-input").setInputFiles([{ name: "blue.png", mimeType: "image/png", buffer: blue }]);
    await page.getByTestId("file-input").setInputFiles([{ name: "photo.jpg", mimeType: "image/jpeg", buffer: await readFile(fixture("photo-landscape.jpg")) }]);
    await expect(page.getByTestId("overlay-item")).toHaveCount(2);
    await expect(page.getByText("Showing the first image; the same settings apply to all 2.")).toBeVisible();
    await page.getByRole("button", { name: "Add text" }).click();
    await expect(page.getByTestId("item-download")).toHaveCount(2);
    await expect(page.getByTestId("item-download").last()).toHaveAttribute("download", "photo-text.jpg");
    const { path, name } = await downloadResult(page, "out.zip");
    expect(name).toBe("images-with-text.zip");
    expect((await readFile(path)).subarray(0, 2).toString("latin1")).toBe("PK");
  });

  test("needs some text", async ({ page }) => {
    await page.goto("/en/tools/add-text-to-image/");
    await page.getByTestId("file-input").setInputFiles(fixture("photo-landscape.jpg"));
    await page.getByTestId("overlay-text").fill("  \n ");
    await expect(page.getByRole("button", { name: "Add text" })).toBeDisabled();
    await expect(page.getByText("Type some text to continue.")).toBeVisible();
  });
});

test.describe("Add image watermark", () => {
  test("places the logo at the chosen corner and size, then tiles it at half opacity", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/add-image-watermark/");
    const blue = await solidPng(page, 400, 300, "#0000ff");
    const logo = await solidPng(page, 40, 20, "#ff0000");
    await page.getByTestId("file-input").setInputFiles([{ name: "blue.png", mimeType: "image/png", buffer: blue }]);
    await expect(page.getByRole("button", { name: "Add watermark" })).toBeDisabled();
    await page.getByTestId("logo-input").setInputFiles([{ name: "logo.png", mimeType: "image/png", buffer: logo }]);
    await page.getByLabel("Width").fill("25");
    await page.getByLabel("Opacity").fill("100");
    await page.getByRole("radio", { name: "Top left" }).check({ force: true });
    await page.getByLabel("Distance from edge").fill("0");
    await page.getByRole("button", { name: "Add watermark" }).click();

    const first = await downloadResult(page, "corner.png");
    expect(first.name).toBe("blue-watermarked.png");
    // 25 % of 400 = 100 × 50 logo at (0, 0).
    const corner = await pixels(page, await readFile(first.path), [[5, 5], [95, 45], [105, 5], [5, 55], [390, 290]]);
    expect(corner[0]).toEqual(RED);
    expect(corner[1]).toEqual(RED);
    expect(corner[2]).toEqual(BLUE);
    expect(corner[3]).toEqual(BLUE);
    expect(corner[4]).toEqual(BLUE);

    await page.getByRole("button", { name: "Change settings" }).click();
    await page.getByLabel("Repeat across the image").check();
    await page.getByLabel("Width").fill("10");
    await page.getByLabel("Opacity").fill("50");
    await page.getByRole("button", { name: "Add watermark" }).click();
    const tiled = await downloadResult(page, "tiled.png");
    const px = await pixels(page, await readFile(tiled.path), grid(400, 300, 10));
    const blended = px.filter((p) => near(p, [128, 0, 128, 255], 6)).length;
    const plain = px.filter((p) => near(p, BLUE, 0)).length;
    expect(blended).toBeGreaterThan(px.length / 5);
    expect(plain).toBeGreaterThan(px.length / 5);
    expect(blended + plain).toBe(px.length);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("keeps JPG as JPG and refuses a logo that isn't an image, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/add-image-watermark/");
    await page.getByTestId("file-input").setInputFiles(fixture("photo-landscape.jpg"));
    await expect(page.getByText("Devam etmek için bir filigran görseli seçin.")).toBeVisible();
    await page.getByTestId("logo-input").setInputFiles(fixture("pdf-named-as.jpg"));
    await expect(page.getByTestId("overlay-error")).toContainText("Bu dosya bir JPG, PNG, WebP, GIF, BMP, AVIF dosyası değil.");
    await page.getByTestId("logo-input").setInputFiles(fixture("graphic-alpha.png"));
    await expect(page.getByTestId("overlay-error")).toHaveCount(0);
    await page.getByRole("button", { name: "Filigranı ekle" }).click();
    const { path, name } = await downloadResult(page, "out.jpg");
    expect(name).toBe("photo-landscape-filigranli.jpg");
    const bytes = await readFile(path);
    expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
    expect(imageSize(bytes)).toEqual({ width: 64, height: 48 });
  });
});
