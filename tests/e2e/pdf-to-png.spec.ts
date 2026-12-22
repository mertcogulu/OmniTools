import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { unzipSync } from "fflate";
import { assertNoFileUpload, downloadResult, loadIntoPageTool, recordRequests } from "./helpers";

const TOOL = "/en/tools/pdf-to-png/";

/** Width and height from a PNG's IHDR chunk, after checking the signature. */
function pngSize(bytes: Uint8Array): [number, number] {
  expect([...bytes.slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  return [view.getUint32(16), view.getUint32(20)];
}

test.describe("PDF to PNG", () => {
  test("converts every page into a PNG inside one ZIP, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await loadIntoPageTool(page, TOOL, "b-3-pages.pdf", 3);
    await expect(page.getByTestId("selection-count")).toHaveText("3 of 3 selected");
    await page.getByLabel(/^Screen — 72 DPI/).check();
    await page.getByRole("button", { name: /^Convert to PNG/ }).click();

    await expect(page.getByRole("heading", { name: "Your images are ready" })).toBeFocused();
    const { path, name } = await downloadResult(page, "pages.zip");
    expect(name).toBe("b-3-pages-images.zip");
    const entries = unzipSync(new Uint8Array(await readFile(path)));
    expect(Object.keys(entries).sort()).toEqual(["b-3-pages-images-1.png", "b-3-pages-images-2.png", "b-3-pages-images-3.png"]);
    // At 72 DPI a page is as many pixels as it is points: widths 400, 401, 402.
    expect(pngSize(entries["b-3-pages-images-1.png"])).toEqual([400, 200]);
    expect(pngSize(entries["b-3-pages-images-3.png"])).toEqual([402, 200]);

    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("downloads one chosen page as a single PNG at the chosen resolution", async ({ page }) => {
    await loadIntoPageTool(page, TOOL, "b-3-pages.pdf", 3);
    await page.getByLabel("Pages", { exact: true }).fill("2");
    await expect(page.getByTestId("selection-count")).toHaveText("1 of 3 selected");
    await page.getByLabel(/^Print — 300 DPI/).check();
    await page.getByRole("button", { name: /^Convert to PNG/ }).click();
    const { path, name } = await downloadResult(page, "page.png");
    expect(name).toBe("b-3-pages-images.png");
    // 401 × 200 points at 300 DPI.
    expect(pngSize(new Uint8Array(await readFile(path)))).toEqual([1671, 833]);
  });
});
