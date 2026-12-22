import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, downloadResult, fixture, imageSize, near, pixels, recordRequests } from "./helpers";

const TOOL = "/en/tools/crop-image/";

test.describe("Crop image", () => {
  test("crops to a square moved with the keyboard", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles(fixture("photo-landscape.jpg"));
    const frame = page.getByTestId("crop-frame");
    await expect(frame).toHaveAccessibleName("Crop area: 64 × 48 pixels at 0, 0");
    await page.getByRole("button", { name: "1:1" }).click();
    await expect(frame).toHaveAccessibleName("Crop area: 48 × 48 pixels at 8, 0");
    await frame.focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Shift+ArrowLeft");
    await expect(frame).toHaveAccessibleName("Crop area: 48 × 48 pixels at 0, 0");
    await page.getByRole("button", { name: "Crop" }).click();

    const { path, name } = await downloadResult(page, "out.jpg");
    expect(name).toBe("photo-landscape-cropped.jpg");
    const bytes = new Uint8Array(await readFile(path));
    expect(imageSize(bytes)).toEqual({ width: 48, height: 48 });
    const [tl, tr, bl] = await pixels(page, bytes, [[5, 5], [42, 5], [5, 42]]);
    expect(near(tl, [220, 30, 30]), `tl ${tl}`).toBe(true);
    expect(near(tr, [20, 170, 60]), `tr ${tr}`).toBe(true);
    expect(near(bl, [20, 60, 220]), `bl ${bl}`).toBe(true);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("takes exact pixel numbers", async ({ page }) => {
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles(fixture("graphic.png"));
    await page.getByRole("spinbutton", { name: "Width" }).fill("20");
    await page.getByRole("spinbutton", { name: "Left" }).fill("40");
    await expect(page.getByTestId("crop-frame")).toHaveAccessibleName("Crop area: 20 × 40 pixels at 30, 0");
    await page.getByRole("button", { name: "Crop" }).click();
    const { path, name } = await downloadResult(page, "out.png");
    expect(name).toBe("graphic-cropped.png");
    expect(imageSize(new Uint8Array(await readFile(path)))).toEqual({ width: 20, height: 40 });
  });
});
