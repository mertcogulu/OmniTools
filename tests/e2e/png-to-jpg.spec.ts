import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, downloadResult, fixture, imageSize, near, pixels, recordRequests } from "./helpers";

const TOOL = "/en/tools/png-to-jpg/";

test.describe("PNG to JPG", () => {
  test("fills transparency with the chosen colour", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles(fixture("graphic-alpha.png"));
    await expect(page.getByTestId("image-item")).toContainText("40 × 40 px");
    await page.getByLabel(/^Background/).fill("#000000");
    await page.getByRole("button", { name: "Convert to JPG" }).click();

    const { path, name } = await downloadResult(page, "out.jpg");
    expect(name).toBe("graphic-alpha.jpg");
    const bytes = new Uint8Array(await readFile(path));
    expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
    expect(imageSize(bytes)).toEqual({ width: 40, height: 40 });
    const [opaque, transparent] = await pixels(page, bytes, [[5, 5], [35, 5]]);
    expect(near(opaque, [220, 30, 30]), `left ${opaque}`).toBe(true);
    expect(near(transparent, [0, 0, 0]), `right ${transparent}`).toBe(true);
    await expect(page.getByTestId("result-summary")).toContainText("1 file");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("refuses a JPG", async ({ page }) => {
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles(fixture("photo-landscape.jpg"));
    await expect(page.getByTestId("image-item")).toContainText("isn't a PNG image");
  });
});
