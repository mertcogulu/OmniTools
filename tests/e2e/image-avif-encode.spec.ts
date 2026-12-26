import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { unzipSync } from "fflate";
import { assertNoFileUpload, downloadResult, fixture, near, pixels, recordRequests } from "./helpers";

const RED = [220, 30, 30];
const BLUE = [20, 60, 220];

/** Width and height of an image as this browser decodes it. */
const decodedSize = (page: Page, bytes: Uint8Array) =>
  page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(data)], { type: "image/avif" }));
    return { width: bitmap.width, height: bitmap.height };
  }, Array.from(bytes));

const brand = (bytes: Uint8Array) => Buffer.from(bytes.subarray(4, 12)).toString("latin1");

test.describe("JPG and PNG to AVIF", () => {
  test("JPG to AVIF converts photos upright into one ZIP, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/jpg-to-avif/");
    await page.getByTestId("file-input").setInputFiles([fixture("photo-landscape.jpg"), fixture("photo-exif-rotated.jpg")]);
    await expect(page.getByTestId("image-item")).toHaveCount(2);
    await expect(page.getByText(/Saving AVIF uses your browser's AV1 encoder/)).toBeVisible();
    await expect(page.getByRole("slider", { name: "Quality: 65" })).toBeVisible();
    await page.getByRole("button", { name: "Convert to AVIF (2)" }).click();
    await expect(page.getByRole("heading", { name: "Your AVIF images are ready" })).toBeFocused();
    const { path, name } = await downloadResult(page, "out.zip");
    expect(name).toBe("avif-images.zip");
    const entries = unzipSync(new Uint8Array(await readFile(path)));
    expect(Object.keys(entries).sort()).toEqual(["photo-exif-rotated.avif", "photo-landscape.avif"]);
    const landscape = entries["photo-landscape.avif"]!;
    expect(brand(landscape)).toBe("ftypavif");
    expect(await decodedSize(page, landscape)).toEqual({ width: 64, height: 48 });
    const points: [number, number][] = [[8, 8], [56, 8], [8, 40], [56, 40]];
    const want = await pixels(page, new Uint8Array(await readFile(fixture("photo-landscape.jpg"))), points);
    const got = await pixels(page, landscape, points);
    got.forEach((px, i) => expect(near(px, want[i]!), `${points[i]}: ${px} vs ${want[i]}`).toBe(true));
    const rotated = entries["photo-exif-rotated.avif"]!;
    expect(await decodedSize(page, rotated)).toEqual({ width: 48, height: 64 });
    const [tl, tr] = await pixels(page, rotated, [[5, 5], [40, 5]]);
    expect(near(tl, BLUE), `top-left ${tl}`).toBe(true);
    expect(near(tr, RED), `top-right ${tr}`).toBe(true);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("PNG to AVIF keeps transparency, in Turkish, and refuses other files", async ({ page }) => {
    await page.goto("/tr/tools/png-to-avif/");
    await page.getByTestId("file-input").setInputFiles(fixture("photo-landscape.jpg"));
    await expect(page.getByTestId("image-item")).toContainText(/PNG/);
    await page.reload();
    await page.getByTestId("file-input").setInputFiles(fixture("graphic-alpha.png"));
    await page.getByRole("button", { name: "AVIF biçimine dönüştür" }).click();
    await expect(page.getByRole("heading", { name: "AVIF görselleriniz hazır" })).toBeFocused();
    const { path, name } = await downloadResult(page, "out.avif");
    expect(name).toBe("graphic-alpha.avif");
    const bytes = new Uint8Array(await readFile(path));
    expect(brand(bytes)).toBe("ftypavif");
    expect(Buffer.from(bytes).includes(Buffer.from("urn:mpeg:mpegB:cicp:systems:auxiliary:alpha"))).toBe(true);
    expect(await decodedSize(page, bytes)).toEqual({ width: 40, height: 40 });
    const points: [number, number][] = [[5, 5], [34, 5], [5, 34], [34, 34], [20, 20]];
    const want = await pixels(page, new Uint8Array(await readFile(fixture("graphic-alpha.png"))), points);
    const got = await pixels(page, bytes, points);
    got.forEach((px, i) => {
      // Colour only counts where the pixel is visible; alpha must match everywhere.
      expect(Math.abs(px[3]! - want[i]![3]!), `alpha at ${points[i]}: ${px} vs ${want[i]}`).toBeLessThanOrEqual(12);
      if (want[i]![3]! > 200) expect(near(px, want[i]!), `${points[i]}: ${px} vs ${want[i]}`).toBe(true);
    });
    expect(Math.min(...want.map((p) => p[3]!))).toBeLessThan(20);
  });
});
