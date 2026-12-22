import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { unzipSync } from "fflate";
import { assertNoFileUpload, downloadResult, fixture, imageSize, near, pixels, recordRequests } from "./helpers";

const TOOL = "/en/tools/jpg-to-png/";
const RED = [220, 30, 30];
const BLUE = [20, 60, 220];

test.describe("JPG to PNG", () => {
  test("converts several photos, upright, into one ZIP without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles([fixture("photo-landscape.jpg"), fixture("photo-exif-rotated.jpg")]);
    const items = page.getByTestId("image-item");
    await expect(items).toHaveCount(2);
    await expect(items.nth(1)).toContainText("48 × 64 px");
    await page.getByRole("button", { name: "Convert to PNG (2)" }).click();

    await expect(page.getByRole("heading", { name: "Your PNG images are ready" })).toBeFocused();
    const { path, name } = await downloadResult(page, "out.zip");
    expect(name).toBe("png-images.zip");
    const entries = unzipSync(new Uint8Array(await readFile(path)));
    expect(Object.keys(entries).sort()).toEqual(["photo-exif-rotated.png", "photo-landscape.png"]);
    expect(imageSize(entries["photo-landscape.png"])).toEqual({ width: 64, height: 48 });
    const rotated = entries["photo-exif-rotated.png"];
    expect(imageSize(rotated)).toEqual({ width: 48, height: 64 });
    // Upright: the stored bottom-left (blue) quadrant is now top-left.
    const [tl, tr] = await pixels(page, rotated, [[5, 5], [40, 5]]);
    expect(near(tl, BLUE), `top-left ${tl}`).toBe(true);
    expect(near(tr, RED), `top-right ${tr}`).toBe(true);

    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("refuses files that aren't JPG by content", async ({ page }) => {
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles([fixture("graphic.png"), fixture("pdf-named-as.jpg"), fixture("corrupt.jpg")]);
    const items = page.getByTestId("image-item");
    await expect(items.nth(0)).toContainText("isn't a JPG image");
    await expect(items.nth(1)).toContainText("isn't a JPG image");
    await expect(items.nth(2)).toContainText("damaged");
    await expect(page.getByRole("button", { name: /Convert to PNG/ })).toBeDisabled();
  });
});
