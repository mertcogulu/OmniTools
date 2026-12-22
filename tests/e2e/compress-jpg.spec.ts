import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { unzipSync } from "fflate";
import { assertNoFileUpload, downloadResult, fixture, imageSize, recordRequests } from "./helpers";

const TOOL = "/en/tools/compress-jpg/";

test.describe("Compress JPG", () => {
  test("shrinks a photo and never enlarges one", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles([fixture("photo-large.jpg"), fixture("photo-landscape.jpg")]);
    await expect(page.getByTestId("image-item")).toHaveCount(2);
    await expect(page.getByTestId("image-item").nth(0)).toContainText("1600 × 1200 px");
    await page.getByRole("button", { name: "Compress (2)" }).click();

    await expect(page.getByTestId("result-summary")).toContainText("smaller");
    await expect(page.getByTestId("result-list")).toContainText("original kept");
    const { path, name } = await downloadResult(page, "out.zip");
    expect(name).toBe("compressed-photos.zip");
    const entries = unzipSync(new Uint8Array(await readFile(path)));
    const large = entries["photo-large-compressed.jpg"];
    expect(imageSize(large)).toEqual({ width: 1600, height: 1200 });
    expect(large.byteLength).toBeLessThan((await readFile(fixture("photo-large.jpg"))).byteLength * 0.9);
    // The tiny photo couldn't get smaller, so its original bytes are kept.
    expect(Buffer.from(entries["photo-landscape-compressed.jpg"]).equals(await readFile(fixture("photo-landscape.jpg")))).toBe(true);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("can also limit the longest side", async ({ page }) => {
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles(fixture("photo-large.jpg"));
    await page.getByLabel("1280 px").check();
    await expect(page.getByTestId("image-item")).toContainText("→ 1280 × 960 px");
    await page.getByRole("button", { name: "Compress" }).click();
    const { path } = await downloadResult(page, "out.jpg");
    expect(imageSize(new Uint8Array(await readFile(path)))).toEqual({ width: 1280, height: 960 });
  });
});
