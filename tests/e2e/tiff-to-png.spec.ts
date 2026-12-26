import { readFile } from "node:fs/promises";
import { unzipSync } from "fflate";
import { expect, test, type Page } from "@playwright/test";
import { BILEVEL, RGB, RGBA } from "../helpers/tiff-pixels";
import { assertNoFileUpload, downloadResult, fixture, recordRequests } from "./helpers";

/** Pixels of a PNG as the browser itself decodes it. */
async function pixels(page: Page, bytes: Buffer, points: [number, number][]) {
  return page.evaluate(
    async ({ data, points }) => {
      const bmp = await createImageBitmap(new Blob([new Uint8Array(data)]), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = c.getContext("2d")!;
      ctx.drawImage(bmp, 0, 0);
      return { width: bmp.width, height: bmp.height, at: points.map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data)) };
    },
    { data: Array.from(bytes), points },
  );
}

/** Resolution from a PNG's pHYs chunk, in dots per inch. */
function pngDpi(png: Buffer): number | null {
  const at = png.indexOf("pHYs");
  return at < 0 ? null : Math.round(png.readUInt32BE(at + 4) * 0.0254);
}

test.describe("TIFF to PNG", () => {
  test("converts an LZW TIFF exactly, in a worker, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/tiff-to-png/");
    await page.getByTestId("file-input").setInputFiles(fixture("tiff/rgb-lzw-predictor.tif"));
    await expect(page.getByTestId("tiff-count")).toHaveText("rgb-lzw-predictor.tif converted to PNG.");
    await expect(page.getByTestId("tiff-details")).toHaveText("8-bit × 3 · LZW");
    const { path, name } = await downloadResult(page, "rgb.png");
    expect(name).toBe("rgb-lzw-predictor.png");
    const png = await readFile(path);
    const pts: [number, number][] = [[0, 0], [10, 20], [63, 47], [31, 5]];
    const px = await pixels(page, png, pts);
    expect([px.width, px.height]).toEqual([RGB.width, RGB.height]);
    expect(px.at).toEqual(pts.map(([x, y]) => RGB.at(x, y)));
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("converts each page of a multi-page file and a JPEG-compressed TIFF", async ({ page }) => {
    await page.goto("/en/tools/tiff-to-png/");
    await page.getByTestId("file-input").setInputFiles(fixture("tiff/two-pages.tif"));
    await expect(page.getByTestId("tiff-count")).toHaveText("All 2 pages of two-pages.tif converted to PNG.");
    await expect(page.getByTestId("tiff-page")).toHaveCount(2);
    await expect(page.getByTestId("tiff-page").nth(1)).toContainText("Page 2 · 200 × 80");
    await expect(page.getByTestId("tiff-page").nth(1)).toContainText("CCITT Group 4");
    await expect(page.getByTestId("tiff-page").nth(1)).toContainText("black and white");
    const { path, name } = await downloadResult(page, "pages.zip", "zip-link");
    expect(name).toBe("two-pages-png.zip");
    const zip = unzipSync(new Uint8Array(await readFile(path)));
    expect(Object.keys(zip).sort()).toEqual(["two-pages-page-1.png", "two-pages-page-2.png"]);
    const fax = Buffer.from(zip["two-pages-page-2.png"]!);
    // A 1-bit PNG: colour type 0 at depth 1.
    expect([fax[24], fax[25]]).toEqual([1, 0]);
    const pts: [number, number][] = [[0, 0], [5, 5], [10, 15], [21, 41], [24, 41], [130, 47]];
    const px = await pixels(page, fax, pts);
    expect(px.at).toEqual(pts.map(([x, y]) => (BILEVEL.black(x, y) ? [0, 0, 0, 255] : [255, 255, 255, 255])));

    // JPEG strips are decoded by the browser: close to the source, not exact.
    await page.getByTestId("file-input").setInputFiles(fixture("tiff/rgb-jpeg.tif"));
    await expect(page.getByTestId("tiff-details")).toHaveText("8-bit × 3 · JPEG");
    const jpeg = await pixels(page, await readFile((await downloadResult(page, "jpeg.png")).path), [[20, 20], [50, 30]]);
    for (const [i, [x, y]] of [[20, 20], [50, 30]].entries()) {
      const want = RGB.at(x!, y!);
      for (let c = 0; c < 3; c++) expect(Math.abs(jpeg.at[i]![c]! - want[c]!)).toBeLessThan(16);
    }
  });

  test("keeps transparency and resolution, turns pictures upright, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/tiff-to-png/");
    await page.getByTestId("file-input").setInputFiles(fixture("tiff/rgba-deflate.tif"));
    await expect(page.getByTestId("tiff-count")).toHaveText("rgba-deflate.tif PNG'ye dönüştürüldü.");
    await expect(page.getByTestId("tiff-details")).toHaveText("8 bit × 4 · Deflate · 300 dpi");
    await expect(page.getByTestId("tiff-result")).toContainText("saydamlıklı renkli");
    const png = await readFile((await downloadResult(page, "alpha.png")).path);
    expect(pngDpi(png)).toBe(300);
    const pts: [number, number][] = [[0, 0], [10, 5], [30, 29]];
    const px = await pixels(page, png, pts);
    // A canvas stores colours premultiplied, so half-transparent ones read back within 1.
    pts.forEach(([x, y], i) => RGBA.at(x, y).forEach((v, c) => expect(Math.abs(px.at[i]![c]! - v)).toBeLessThanOrEqual(1)));

    await page.getByTestId("file-input").setInputFiles(fixture("tiff/rgb-orientation6.tif"));
    await expect(page.getByTestId("tiff-size")).toHaveText("48 × 64");
  });

  test("refuses other files and names compressions it can't read", async ({ page }) => {
    await page.goto("/en/tools/tiff-to-png/");
    await page.getByTestId("file-input").setInputFiles({ name: "scan.tif", mimeType: "image/tiff", buffer: await readFile(fixture("graphic.png")) });
    await expect(page.getByTestId("tiff-error")).toHaveText("scan.tif isn't a TIFF file.");
    // The same file with its compression number changed to JPEG 2000 (34712).
    const b = Buffer.from(await readFile(fixture("tiff/rgb-none.tif")));
    const ifd = b.readUInt32LE(4);
    for (let k = 0; k < b.readUInt16LE(ifd); k++) {
      const e = ifd + 2 + k * 12;
      if (b.readUInt16LE(e) === 259) {
        b.writeUInt16LE(4, e + 2);
        b.writeUInt32LE(34712, e + 8);
      }
    }
    await page.getByTestId("file-input").setInputFiles({ name: "j2k.tif", mimeType: "image/tiff", buffer: b });
    await expect(page.getByTestId("tiff-error")).toHaveText("No page of j2k.tif could be converted: It uses JPEG 2000 compression, which this tool can't read.");
    // Two pages, the second one damaged: the first still comes out.
    const two = Buffer.from(await readFile(fixture("tiff/two-pages.tif")));
    const first = two.readUInt32LE(4);
    const second = two.readUInt32LE(first + 2 + two.readUInt16LE(first) * 12);
    for (let k = 0; k < two.readUInt16LE(second); k++) {
      const e = second + 2 + k * 12;
      if (two.readUInt16LE(e) === 273) two.fill(0, two.readUInt32LE(e + 8), two.readUInt32LE(e + 8) + 40);
    }
    await page.getByTestId("file-input").setInputFiles({ name: "partly.tif", mimeType: "image/tiff", buffer: two });
    await expect(page.getByTestId("tiff-count")).toHaveText("1 of 2 pages of partly.tif converted to PNG.");
    await expect(page.getByTestId("tiff-page-error")).toHaveText("Its data is damaged.");
  });
});
