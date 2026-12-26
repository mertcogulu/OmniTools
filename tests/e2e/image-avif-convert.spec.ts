import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, downloadResult, fixture, imageSize, near, pixels, recordRequests } from "./helpers";

const POINTS: [number, number][] = [[5, 5], [34, 5], [5, 34], [34, 34]];

test.describe("AVIF converters", () => {
  test("AVIF to JPG decodes in the browser, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/avif-to-jpg/");
    await page.getByTestId("file-input").setInputFiles(fixture("photo-landscape.avif"));
    await expect(page.getByTestId("image-item")).toContainText("64 × 48 px");
    await page.getByRole("button", { name: "Convert to JPG" }).click();
    await expect(page.getByRole("heading", { name: "Your JPG images are ready" })).toBeFocused();
    const { path, name } = await downloadResult(page, "out.jpg");
    expect(name).toBe("photo-landscape.jpg");
    const bytes = new Uint8Array(await readFile(path));
    expect(imageSize(bytes)).toEqual({ width: 64, height: 48 });
    // Same quadrant colours as the JPG the AVIF was made from.
    const source = new Uint8Array(await readFile(fixture("photo-landscape.jpg")));
    const points: [number, number][] = [[8, 8], [56, 8], [8, 40], [56, 40]];
    const [want, got] = [await pixels(page, source, points), await pixels(page, bytes, points)];
    got.forEach((px, i) => expect(near(px, want[i]!), `${points[i]}: ${px} vs ${want[i]}`).toBe(true));
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("AVIF to PNG keeps transparency, in Turkish, and refuses other files", async ({ page }) => {
    await page.goto("/tr/tools/avif-to-png/");
    await page.getByTestId("file-input").setInputFiles(fixture("photo-landscape.jpg"));
    await expect(page.getByTestId("image-item")).toContainText(/AVIF/);
    await page.reload();
    await page.getByTestId("file-input").setInputFiles(fixture("graphic-alpha.avif"));
    await page.getByRole("button", { name: "PNG'ye dönüştür" }).click();
    const { path, name } = await downloadResult(page, "out.png");
    expect(name).toBe("graphic-alpha.png");
    const bytes = new Uint8Array(await readFile(path));
    expect(imageSize(bytes)).toEqual({ width: 40, height: 40 });
    const want = await pixels(page, new Uint8Array(await readFile(fixture("graphic-alpha.png"))), POINTS);
    const got = await pixels(page, bytes, POINTS);
    got.forEach((px, i) => expect(near(px, want[i]!), `${POINTS[i]}: ${px} vs ${want[i]}`).toBe(true));
    expect(Math.min(...got.map((p) => p[3]!))).toBeLessThan(20);
  });
});

test.describe("Batch image converter", () => {
  test("converts mixed formats to the chosen one, in one ZIP", async ({ page }) => {
    await page.goto("/en/tools/batch-image-converter/");
    await page.getByTestId("file-input").setInputFiles([fixture("photo-landscape.avif"), fixture("graphic.png"), fixture("photo-portrait.jpg")]);
    await expect(page.getByTestId("image-item")).toHaveCount(3);
    await expect(page.getByText("Background", { exact: true })).toBeVisible();
    await page.getByLabel("WebP").check();
    await expect(page.getByText("Background", { exact: true })).toHaveCount(0);
    await expect(page.getByText(/Quality: \d+/)).toBeVisible();
    await page.getByRole("button", { name: "Convert images (3)" }).click();
    await expect(page.getByRole("heading", { name: "Your converted images are ready" })).toBeFocused();
    const names = await page.getByTestId("result-list").getByRole("link").evaluateAll((links) => links.map((a) => a.getAttribute("download")));
    expect(names).toEqual(["photo-landscape.webp", "graphic.webp", "photo-portrait.webp"]);
    const [one] = await Promise.all([page.waitForEvent("download"), page.getByTestId("result-list").getByRole("link").nth(1).click()]);
    const bytes = await readFile((await one.path())!);
    expect(bytes.subarray(8, 12).toString("latin1")).toBe("WEBP");
    await expect(page.getByTestId("download-link")).toHaveAttribute("download", "converted-images.zip");
  });

  test("converts to AVIF with its own default quality, back to 90 for other formats", async ({ page }) => {
    await page.goto("/en/tools/batch-image-converter/");
    await page.getByTestId("file-input").setInputFiles([fixture("photo-landscape.jpg"), fixture("graphic-alpha.png")]);
    await expect(page.getByRole("slider", { name: "Quality: 90" })).toBeVisible();
    await page.getByLabel("AVIF").check();
    await expect(page.getByRole("slider", { name: "Quality: 65" })).toBeVisible();
    await expect(page.getByText(/Saving AVIF uses your browser's AV1 encoder/)).toBeVisible();
    await page.getByLabel("WebP").check();
    await expect(page.getByRole("slider", { name: "Quality: 90" })).toBeVisible();
    await expect(page.getByText(/Saving AVIF uses your browser's AV1 encoder/)).toHaveCount(0);
    await page.getByLabel("AVIF").check();
    await page.getByRole("button", { name: "Convert images (2)" }).click();
    await expect(page.getByRole("heading", { name: "Your converted images are ready" })).toBeFocused();
    const names = await page.getByTestId("result-list").getByRole("link").evaluateAll((links) => links.map((a) => a.getAttribute("download")));
    expect(names).toEqual(["photo-landscape.avif", "graphic-alpha.avif"]);
    const [one] = await Promise.all([page.waitForEvent("download"), page.getByTestId("result-list").getByRole("link").nth(1).click()]);
    const bytes = new Uint8Array(await readFile((await one.path())!));
    expect(Buffer.from(bytes.subarray(4, 12)).toString("latin1")).toBe("ftypavif");
    // Transparency is kept: a clear corner of the PNG stays clear, and its visible colours stay close.
    const want = await pixels(page, new Uint8Array(await readFile(fixture("graphic-alpha.png"))), POINTS);
    const got = await pixels(page, bytes, POINTS);
    got.forEach((px, i) => {
      expect(Math.abs(px[3]! - want[i]![3]!), `alpha at ${POINTS[i]}: ${px} vs ${want[i]}`).toBeLessThanOrEqual(12);
      if (want[i]![3]! > 200) expect(near(px, want[i]!), `${POINTS[i]}: ${px} vs ${want[i]}`).toBe(true);
    });
  });

  test("PNG output in Russian", async ({ page }) => {
    await page.goto("/ru/tools/batch-image-converter/");
    await page.getByTestId("file-input").setInputFiles(fixture("photo-landscape.jpg"));
    await page.getByLabel("PNG").check();
    await page.getByRole("button", { name: "Преобразовать изображения" }).click();
    const { path, name } = await downloadResult(page, "out.png");
    expect(name).toBe("photo-landscape.png");
    expect(imageSize(new Uint8Array(await readFile(path)))).toEqual({ width: 64, height: 48 });
  });
});
