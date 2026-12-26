import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { unzipSync } from "fflate";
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

/** A 40×20 PNG of 2×2 black and white squares. */
async function checker(page: Page): Promise<Uint8Array> {
  const data = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(40, 20);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, 40, 20);
    ctx.fillStyle = "#000000";
    for (let y = 0; y < 20; y += 2) for (let x = 0; x < 40; x += 2) if ((x + y) % 4 === 0) ctx.fillRect(x, y, 2, 2);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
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

  test("blurs only an area drawn on the image, set exactly, with no upload", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/blur-image/");
    await page.getByTestId("file-input").setInputFiles(file("board.png", await checker(page)));
    await page.getByTestId("apply-areas").check();
    await expect(page.getByRole("button", { name: "Blur", exact: true })).toBeDisabled();
    await expect(page.getByText("Draw at least one area on the image.")).toBeVisible();
    // The thumbnail no longer previews a whole-image blur; the area does.
    await expect(page.getByTestId("image-item").locator("img")).toHaveCSS("filter", "none");

    const surface = page.getByTestId("area-surface");
    await surface.scrollIntoViewIfNeeded();
    const box = (await surface.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.1);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.5, { steps: 4 });
    await page.mouse.move(box.x + box.width * 0.95, box.y + box.height * 0.9, { steps: 4 });
    await page.mouse.up();
    await expect(page.getByTestId("area-count")).toHaveText("Areas: 1");
    await expect(page.getByTestId("area")).toHaveCSS("backdrop-filter", /blur/);
    await page.getByLabel("Width").fill("20");
    await page.getByLabel("Height").fill("20");
    await page.getByLabel("Left").fill("20");
    await page.getByLabel("Top").fill("0");
    await expect(page.getByTestId("area")).toHaveAccessibleName("Area 1: 20 × 20 pixels at 20, 0");
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(results.violations).toEqual([]);
    await slide(page, /Blur radius/, 2);

    const { bytes, name } = await run(page, "Blur", ".png");
    expect(name).toBe("board-blurred.png");
    const [a, b, c, d, e] = await pixels(page, bytes, [[0, 0], [2, 0], [19, 19], [30, 10], [25, 5]]);
    // Left half untouched, square by square; right half blurred to grays.
    expect([a, b, c]).toEqual([[0, 0, 0, 255], [255, 255, 255, 255], [0, 0, 0, 255]]);
    for (const px of [d!, e!]) expect(px[0]! > 40 && px[0]! < 215, `pixel ${px}`).toBe(true);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("pixelates areas placed with the keyboard, each image with its own", async ({ page }) => {
    await page.goto("/en/tools/pixelate-image/");
    await page.getByTestId("file-input").setInputFiles([file("a.png", await halves(page, "#000000")), file("b.png", await halves(page, "#000000"))]);
    await page.getByTestId("apply-areas").check();
    await expect(page.getByText("Draw at least one area on every image, or remove the images you don't need.")).toBeVisible();
    await expect(page.getByTestId("area-file")).toHaveText("Areas on a.png");

    // "Add area" puts a quarter-size area in the middle and focuses it.
    await page.getByTestId("area-add").click();
    const area = page.getByTestId("area");
    await expect(area).toBeFocused();
    await expect(area).toHaveAccessibleName("Area 1: 10 × 5 pixels at 15, 8");
    await page.keyboard.press("Shift+ArrowLeft");
    for (let i = 0; i < 10; i++) await page.keyboard.press("Alt+ArrowRight");
    for (let i = 0; i < 5; i++) await page.keyboard.press("Alt+ArrowDown");
    await page.keyboard.press("ArrowUp");
    await expect(area).toHaveAccessibleName("Area 1: 20 × 10 pixels at 5, 7");
    await page.keyboard.press("Delete");
    await expect(page.getByTestId("area-count")).toHaveText("Areas: 0");
    await page.getByTestId("area-add").click();
    for (let i = 0; i < 10; i++) await page.keyboard.press("Shift+ArrowLeft");
    await expect(area).toHaveAccessibleName("Area 1: 10 × 5 pixels at 0, 8");

    await page.getByTestId("area-choose").nth(1).click();
    await expect(page.getByTestId("area-file")).toHaveText("Areas on b.png");
    await expect(page.getByTestId("area-count")).toHaveText("Areas: 0");
    await page.getByTestId("area-add").click();
    // Moved 20 pixels right, it stops at the image's edge.
    for (let i = 0; i < 2; i++) await page.keyboard.press("Shift+ArrowRight");
    await expect(area).toHaveAccessibleName("Area 1: 10 × 5 pixels at 30, 8");
    await slide(page, /Block size/, 10);

    await page.getByRole("button", { name: "Pixelate (2)" }).click();
    const { path } = await downloadResult(page, "pixelated.zip");
    const entries = unzipSync(new Uint8Array(await readFile(path)));
    expect(Object.keys(entries).sort()).toEqual(["a-pixelated.png", "b-pixelated.png"]);
    // a: the area over the black half became one black block; outside it, black and white stay as they were.
    const [a1, a2, a3] = await pixels(page, entries["a-pixelated.png"]!, [[0, 8], [9, 12], [30, 10]]);
    expect([a1, a2, a3]).toEqual([[0, 0, 0, 255], [0, 0, 0, 255], [255, 255, 255, 255]]);
    // b: the area at x 30 to 39 lies on the white half; the black half is untouched.
    const [b1, b2] = await pixels(page, entries["b-pixelated.png"]!, [[37, 10], [5, 10]]);
    expect([b1, b2]).toEqual([[255, 255, 255, 255], [0, 0, 0, 255]]);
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
