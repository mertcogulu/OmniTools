import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { unzipSync } from "fflate";
import { assertNoFileUpload, downloadResult, fixture, imageSize, recordRequests } from "./helpers";

const TOOL = "/en/tools/resize-image/";

test.describe("Resize image", () => {
  test("resizes JPG and PNG by width, keeping each format", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles([fixture("photo-landscape.jpg"), fixture("graphic.png")]);
    await expect(page.getByTestId("image-item")).toHaveCount(2);
    await page.getByLabel("Width", { exact: true }).first().check();
    await page.getByRole("spinbutton", { name: "Width" }).fill("32");
    await expect(page.getByTestId("image-item").nth(0)).toContainText("64 × 48 px → 32 × 24 px");
    await page.getByRole("button", { name: "Resize (2)" }).click();

    const { path, name } = await downloadResult(page, "out.zip");
    expect(name).toBe("resized-images.zip");
    const entries = unzipSync(new Uint8Array(await readFile(path)));
    expect(Object.keys(entries).sort()).toEqual(["graphic-resized.png", "photo-landscape-resized.jpg"]);
    expect(imageSize(entries["photo-landscape-resized.jpg"])).toEqual({ width: 32, height: 24 });
    expect(imageSize(entries["graphic-resized.png"])).toEqual({ width: 32, height: 26 });
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("blocks sizes browsers can't draw", async ({ page }) => {
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles(fixture("photo-portrait.jpg"));
    await expect(page.getByTestId("image-item")).toContainText("48 × 64 px");
    await page.getByRole("spinbutton", { name: "Scale" }).fill("1000");
    await expect(page.getByRole("button", { name: "Resize" })).toBeEnabled();
    await page.getByLabel("Exact size").check();
    await page.getByRole("spinbutton", { name: "Width" }).fill("16000");
    await page.getByRole("spinbutton", { name: "Height" }).fill("16000");
    await expect(page.getByText(/too large to draw/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Resize" })).toBeDisabled();
  });
});
