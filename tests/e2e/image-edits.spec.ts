import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { assertNoFileUpload, downloadResult, fixture, imageSize, near, pixels, recordRequests } from "./helpers";

const file = (name: string, bytes: Uint8Array) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });

/**
 * A 30×20 PNG made in the browser with a distinct colour in each corner area:
 * top-left red, top-right green, bottom-left blue, bottom-right half-transparent yellow.
 */
async function quadrants(page: Page): Promise<Uint8Array> {
  const data = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(30, 20);
    const ctx = canvas.getContext("2d")!;
    const fill = (c: string, x: number, y: number) => {
      ctx.fillStyle = c;
      ctx.fillRect(x, y, 15, 10);
    };
    fill("#ff0000", 0, 0);
    fill("#00ff00", 15, 0);
    fill("#0000ff", 0, 10);
    fill("rgba(255,255,0,0.5)", 15, 10);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  return new Uint8Array(data);
}

const RED = [255, 0, 0, 255];
const GREEN = [0, 255, 0, 255];
const BLUE = [0, 0, 255, 255];

/** Colour at each corner of the result: top-left, top-right, bottom-left, bottom-right. */
async function corners(page: Page, bytes: Uint8Array) {
  const { width, height } = imageSize(bytes);
  return pixels(page, bytes, [
    [1, 1],
    [width - 2, 1],
    [1, height - 2],
    [width - 2, height - 2],
  ]);
}

test.describe("Image edits", () => {
  test("rotate turns a PNG 90° clockwise, exactly, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/rotate-image/");
    await page.getByTestId("file-input").setInputFiles(file("tiles.png", await quadrants(page)));
    await expect(page.getByTestId("image-item")).toContainText("30 × 20 px → 20 × 30 px");
    await expect(page.getByText("Animated GIFs: only the first frame is converted.")).toHaveCount(0);
    await page.getByRole("button", { name: "Rotate" }).click();
    await expect(page.getByRole("heading", { name: "Your images are ready" })).toBeFocused();
    const { path, name } = await downloadResult(page, "out.png");
    expect(name).toBe("tiles-rotated.png");
    const bytes = new Uint8Array(await readFile(path));
    expect(imageSize(bytes)).toEqual({ width: 20, height: 30 });
    const [tl, tr, bl, br] = await corners(page, bytes);
    // Clockwise: the left column (red over blue) becomes the top row (blue, red).
    expect(tl).toEqual(BLUE);
    expect(tr).toEqual(RED);
    expect(bl[3]).toBeLessThan(255);
    expect(br).toEqual(GREEN);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("rotate 180° and counter-clockwise, in Turkish, with a JPG kept as JPG", async ({ page }) => {
    await page.goto("/tr/tools/rotate-image/");
    await page.getByTestId("file-input").setInputFiles(fixture("photo-landscape.jpg"));
    await expect(page.getByTestId("image-item")).toContainText("64 × 48 px → 48 × 64 px");
    await page.getByLabel("180°", { exact: true }).check();
    await expect(page.getByTestId("image-item")).toContainText("64 × 48 px → 64 × 48 px");
    await page.getByLabel("Saat yönünün tersine 90°").check();
    await expect(page.getByTestId("image-item")).toContainText("64 × 48 px → 48 × 64 px");
    await expect(page.getByText("Kalite: 90")).toBeVisible();
    await page.getByRole("button", { name: "Döndür" }).click();
    const { path, name } = await downloadResult(page, "out.jpg");
    expect(name).toBe("photo-landscape-dondurulmus.jpg");
    expect(imageSize(new Uint8Array(await readFile(path)))).toEqual({ width: 48, height: 64 });
  });

  test("flip mirrors horizontally, vertically or both", async ({ page }) => {
    await page.goto("/en/tools/flip-image/");
    const png = await quadrants(page);
    const expected = {
      "Horizontally (mirror)": [GREEN, RED, null, BLUE],
      "Vertically (upside down)": [BLUE, null, RED, GREEN],
      Both: [null, BLUE, GREEN, RED],
    } as const;
    for (const [label, want] of Object.entries(expected)) {
      await page.goto("/en/tools/flip-image/");
      await page.getByTestId("file-input").setInputFiles(file("tiles.png", png));
      await expect(page.getByTestId("image-item")).toContainText("30 × 20 px");
      await page.getByLabel(label).check();
      await expect(page.getByTestId("image-item")).not.toContainText("→");
      await page.getByRole("button", { name: "Flip" }).click();
      const { path, name } = await downloadResult(page, "out.png");
      expect(name).toBe("tiles-flipped.png");
      const got = await corners(page, new Uint8Array(await readFile(path)));
      want.forEach((w, i) => {
        if (w) expect(got[i], `${label} corner ${i}`).toEqual(w);
        else expect(got[i]![3], `${label} corner ${i}`).toBeLessThan(255);
      });
    }
  });

  test("grayscale keeps transparency and uses Rec. 709 weights", async ({ page }) => {
    await page.goto("/en/tools/convert-image-to-grayscale/");
    await page.getByTestId("file-input").setInputFiles(file("tiles.png", await quadrants(page)));
    await page.getByRole("button", { name: "Make grayscale" }).click();
    const { path, name } = await downloadResult(page, "out.png");
    expect(name).toBe("tiles-grayscale.png");
    const [tl, tr, bl, br] = await corners(page, new Uint8Array(await readFile(path)));
    expect(tl).toEqual([54, 54, 54, 255]);
    expect(tr).toEqual([182, 182, 182, 255]);
    expect(bl).toEqual([18, 18, 18, 255]);
    expect(br![0]).toBe(br![1]);
    expect(br![3]).toBeLessThan(255);
  });

  test("invert makes a negative of a JPG, in Russian", async ({ page }) => {
    await page.goto("/ru/tools/invert-image-colors/");
    const jpg = await page.evaluate(async () => {
      const canvas = new OffscreenCanvas(20, 10);
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, 10, 10);
      ctx.fillStyle = "#ff0000";
      ctx.fillRect(10, 0, 10, 10);
      const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.95 });
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    });
    await page.getByTestId("file-input").setInputFiles(file("фото.jpg", new Uint8Array(jpg)));
    await page.getByRole("button", { name: "Инвертировать цвета" }).click();
    const { path, name } = await downloadResult(page, "out.jpg");
    expect(name).toBe("фото-invertirovano.jpg");
    const [white, red] = await pixels(page, new Uint8Array(await readFile(path)), [
      [3, 5],
      [16, 5],
    ]);
    expect(near(white!, [0, 0, 0]), `white ${white}`).toBe(true);
    expect(near(red!, [0, 255, 255]), `red ${red}`).toBe(true);
  });
});
