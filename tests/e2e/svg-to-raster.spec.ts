import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

const svg = (name: string, text: string) => ({ name, mimeType: "image/svg+xml", buffer: Buffer.from(text) });

// 24 × 18 with no viewBox: left half red, right half transparent.
const HALF = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="18"><rect width="12" height="18" fill="#ff0000"/></svg>';
// Size in inches and a viewBox; a tracking image and a script must not run.
const SNEAKY = `<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="0.25in" height="0.25in" viewBox="0 0 10 10">
  <rect width="10" height="10" fill="#0000ff"/>
  <image href="http://svg-tracker.invalid/pixel.png" width="1" height="1"/>
  <script>fetch("http://svg-tracker.invalid/script")</script>
</svg>`;
// Hand-written without xmlns.
const BARE = '<svg viewBox="0 0 4 2"><rect width="4" height="2" fill="#00ff00"/></svg>';

async function decode(page: Page, bytes: Buffer) {
  return page.evaluate(async (data) => {
    const bmp = await createImageBitmap(new Blob([new Uint8Array(data)]));
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = c.getContext("2d")!;
    ctx.drawImage(bmp, 0, 0);
    const at = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data);
    const y = Math.min(2, bmp.height - 1);
    return { width: bmp.width, height: bmp.height, left: at(Math.min(2, bmp.width - 1), y), right: at(Math.max(0, bmp.width - 3), y) };
  }, Array.from(bytes));
}

test.describe("SVG to PNG", () => {
  test("draws at 4× with transparency, sharply, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/svg-to-png/");
    await page.getByTestId("file-input").setInputFiles(svg("half.svg", HALF));
    await expect(page.getByTestId("svg-item")).toContainText("24 × 18 → 24 × 18 px");
    await page.getByLabel("4×").check();
    await expect(page.getByTestId("svg-item")).toContainText("24 × 18 → 96 × 72 px");
    await page.getByRole("button", { name: "Convert to PNG" }).click();
    await expect(page.getByRole("heading", { name: "Your PNG images are ready" })).toBeFocused();
    const { path, name } = await downloadResult(page, "out.png");
    expect(name).toBe("half.png");
    const px = await decode(page, await readFile(path));
    expect([px.width, px.height]).toEqual([96, 72]);
    expect(px.left).toEqual([255, 0, 0, 255]);
    expect(px.right[3]).toBe(0);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("never loads what an SVG links to, and refuses files that aren't SVG", async ({ page }) => {
    const external: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("svg-tracker.invalid")) external.push(r.url());
    });
    await page.goto("/en/tools/svg-to-png/");
    await page.getByTestId("file-input").setInputFiles([svg("sneaky.svg", SNEAKY), svg("bare.svg", BARE), svg("fake.svg", "<html><body>hi</body></html>")]);
    await expect(page.getByTestId("svg-item").nth(0)).toContainText("24 × 24 → 24 × 24 px");
    await expect(page.getByTestId("svg-item").nth(1)).toContainText("4 × 2 → 4 × 2 px");
    await expect(page.getByTestId("svg-item").nth(2)).toContainText("This isn't an SVG file.");
    await page.getByRole("button", { name: "Convert to PNG (2)" }).click();
    await expect(page.getByTestId("download-link")).toHaveText(/ZIP/);
    const [one] = await Promise.all([page.waitForEvent("download"), page.getByTestId("item-download").nth(1).click()]);
    const px = await decode(page, await readFile((await one.path())!));
    expect([px.width, px.height, ...px.left]).toEqual([4, 2, 0, 255, 0, 255]);
    expect(external).toEqual([]);
  });
});

test.describe("SVG to JPG and WebP", () => {
  test("JPG fills transparency with the chosen color, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/svg-to-jpg/");
    await page.getByTestId("file-input").setInputFiles(svg("yarim.svg", HALF));
    await page.getByLabel("Genişlik", { exact: true }).check();
    await page.getByLabel("Piksel cinsinden çıktı genişliği").fill("240");
    await expect(page.getByTestId("svg-item")).toContainText("→ 240 × 180 px");
    await page.getByLabel("Arka plan rengi").fill("#000000");
    await page.getByRole("button", { name: "JPG biçimine dönüştür" }).click();
    const { path, name } = await downloadResult(page, "out.jpg");
    expect(name).toBe("yarim.jpg");
    const px = await decode(page, await readFile(path));
    expect([px.width, px.height]).toEqual([240, 180]);
    expect(px.left[0]).toBeGreaterThan(240);
    expect(px.right.slice(0, 3).every((v) => v < 10)).toBe(true);
  });

  test("WebP keeps transparency, in Russian, and blocks sizes that are too large", async ({ page }) => {
    await page.goto("/ru/tools/svg-to-webp/");
    await page.getByTestId("file-input").setInputFiles(svg("half.svg", HALF));
    await page.getByLabel("Ширина", { exact: true }).check();
    await page.getByLabel("Ширина результата в пикселях").fill("16000");
    await expect(page.getByText(/Выберите размер поменьше/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Преобразовать в WebP" })).toBeDisabled();
    await page.getByLabel("Исходный размер").check();
    await page.getByRole("button", { name: "Преобразовать в WebP" }).click();
    const { path, name } = await downloadResult(page, "out.webp");
    expect(name).toBe("half.webp");
    const bytes = await readFile(path);
    expect(bytes.subarray(8, 12).toString("latin1")).toBe("WEBP");
    expect((await decode(page, bytes)).right[3]).toBe(0);
  });
});
