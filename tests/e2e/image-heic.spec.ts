import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { assertNoFileUpload, downloadResult, fixture, imageSize, near, pixels, recordRequests } from "./helpers";

const RED = [220, 30, 30];
const GREEN = [30, 180, 30];
const BLUE = [20, 60, 220];
const WHITE = [255, 255, 255];

/** Whether this browser decodes the HEVC in the test photos (Playwright's headless Chromium doesn't; Chrome on most Macs and PCs does). */
const hasHevc = (page: Page) =>
  page.evaluate(async () => typeof VideoDecoder !== "undefined" && (await VideoDecoder.isConfigSupported({ codec: "hvc1.1.6.L90.B0" })).supported === true);

test.describe("HEIC converters", () => {
  test("HEIC to JPG: tiles assembled and turned upright, or a clear message without HEVC; nothing uploaded", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/heic-to-jpg/");
    await page.getByTestId("file-input").setInputFiles(fixture("photo-grid.heic"));
    const item = page.getByTestId("image-item");
    await expect(page.getByText(/HEIC photos are decoded by your browser/)).toBeVisible();
    if (!(await hasHevc(page))) {
      await expect(item).toContainText("This browser can't decode HEIC photos");
      await expect(page.getByRole("button", { name: /Convert to JPG/ })).toBeDisabled();
      assertNoFileUpload(requests, new URL(baseURL!).origin);
      return;
    }
    await expect(item).toContainText("100 × 120 px");
    await page.getByRole("button", { name: "Convert to JPG" }).click();
    await expect(page.getByRole("heading", { name: "Your JPG photos are ready" })).toBeFocused();
    const { path, name } = await downloadResult(page, "out.jpg");
    expect(name).toBe("photo-grid.jpg");
    const bytes = new Uint8Array(await readFile(path));
    expect(imageSize(bytes)).toEqual({ width: 100, height: 120 });
    // A quarter turn anti-clockwise: green top left, white top right, red bottom left, blue bottom right.
    const got = await pixels(page, bytes, [[10, 10], [90, 10], [10, 110], [90, 110]]);
    [GREEN, WHITE, RED, BLUE].forEach((want, i) => expect(near(got[i]!, want), `${i}: ${got[i]}`).toBe(true));
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("HEIC to PNG keeps transparency and the mirror, in Turkish, and refuses other files", async ({ page }) => {
    await page.goto("/tr/tools/heic-to-png/");
    await page.getByTestId("file-input").setInputFiles(fixture("photo-landscape.jpg"));
    await expect(page.getByTestId("image-item")).toContainText(/HEIC/);
    await page.reload();
    await page.getByTestId("file-input").setInputFiles(fixture("photo-alpha.heic"));
    if (!(await hasHevc(page))) {
      await expect(page.getByTestId("image-item")).toContainText("Bu tarayıcı HEIC fotoğrafları çözemiyor");
      return;
    }
    await page.getByRole("button", { name: "PNG'ye dönüştür" }).click();
    const { path, name } = await downloadResult(page, "out.png");
    expect(name).toBe("photo-alpha.png");
    const bytes = new Uint8Array(await readFile(path));
    expect(imageSize(bytes)).toEqual({ width: 48, height: 32 });
    const [tl, tr, bl] = await pixels(page, bytes, [[5, 5], [43, 5], [5, 27]]);
    expect(near(tl!, [...BLUE, 255]), `top-left ${tl}`).toBe(true);
    expect(near(tr!, [...RED, 255]), `top-right ${tr}`).toBe(true);
    expect(bl![3]).toBeLessThan(20);
  });
});
