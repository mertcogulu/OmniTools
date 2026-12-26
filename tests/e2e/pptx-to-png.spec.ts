import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { unzipSync } from "fflate";
import { writeCfb } from "@/tools/office/cfb";
import { buildSampleOdp } from "../unit/odp-builder";
import { buildSamplePptx } from "../unit/pptx-builder";
import { assertNoFileUpload, downloadResult, imageSize, near, pixels, recordRequests } from "./helpers";

const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
/** A point of the 10 × 7.5 inch sample slide (in EMU) as a pixel of a picture `width` wide. */
const at = (x: number, y: number, width: number): [number, number] => [Math.round((x * width) / 9144000), Math.round((y * width) / 9144000)];
const WHITE = [255, 255, 255];

test.describe("PPTX to PNG", () => {
  test("draws every slide with its background, shapes, table and picture, and zips them", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/pptx-to-png/");
    await page.getByTestId("file-input").setInputFiles({ name: "review.pptx", mimeType: PPTX_MIME, buffer: Buffer.from(buildSamplePptx()) });
    await expect(page.getByTestId("ppt-stats")).toHaveText("4 slides · pictures 1920 × 1440 px");
    await expect(page.getByTestId("ppt-previews").locator("li")).toHaveCount(4);
    await expect(page.getByTestId("ppt-thumb")).toHaveCount(4);
    await expect(page.getByTestId("ppt-skipped")).toHaveText("Charts left out: 1.");
    // The hidden fourth slide stays out unless asked for.
    await expect(page.getByTestId("download-link")).toHaveText("Download 3 slides as ZIP");

    const saved = await downloadResult(page, "review-slides.zip");
    expect(saved.name).toBe("review-slides.zip");
    const files = unzipSync(new Uint8Array(await readFile(saved.path)));
    expect(Object.keys(files)).toEqual(["review-slide-1.png", "review-slide-2.png", "review-slide-3.png"]);
    for (const png of Object.values(files)) expect(imageSize(png)).toEqual({ width: 1920, height: 1440 });

    const [background, footer, badge, circle, picture, header] = await pixels(page, files["review-slide-3.png"]!, [
      at(100000, 1500000, 1920), // the slide's own light blue background
      at(4572000, 6629400, 1920), // the master's footer bar
      at(6858000, 2057400, 1920), // the rotated rounded rectangle's centre
      at(1828800, 3657600, 1920), // the ellipse in the group
      at(7315200, 4800600, 1920), // the cropped red picture
      at(657200, 1700200, 1920), // the table's header row
    ]);
    expect(near(background!, [0xdc, 0xe6, 0xf2], 8)).toBe(true);
    expect(near(footer!, [0x4f, 0x81, 0xbd], 8)).toBe(true);
    expect(near(badge!, [0xc0, 0x50, 0x4d], 8)).toBe(true);
    expect(near(circle!, [0x9b, 0xbb, 0x59], 8)).toBe(true);
    expect(near(picture!, [255, 0, 0], 8)).toBe(true);
    expect(near(header!, [0x4f, 0x81, 0xbd], 8)).toBe(true);
    // The title slide's text is drawn: some dark pixels in its title's box.
    const title = await page.evaluate(async (data) => {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(data)]));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      const d = ctx.getImageData(150, 450, 1620, 300).data;
      let dark = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i]! < 128) dark++;
      return dark;
    }, Array.from(files["review-slide-1.png"]!));
    expect(title).toBeGreaterThan(500);

    // One slide at another width: the hidden one, with its SmartArt and freeform.
    await page.getByTestId("ppt-width").selectOption("1280");
    await expect(page.getByTestId("ppt-stats")).toHaveText("4 slides · pictures 1280 × 960 px");
    const one = await downloadResult(page, "review-slide-4.png", "ppt-save-4");
    expect(one.name).toBe("review-slide-4.png");
    const png = new Uint8Array(await readFile(one.path));
    expect(imageSize(png)).toEqual({ width: 1280, height: 960 });
    const [smart, inside, cutOut] = await pixels(page, png, [at(1371600, 1214400, 1280), [896, 576], [896, 678]]);
    expect(near(smart!, [0x4f, 0x81, 0xbd], 8)).toBe(true);
    expect(near(inside!, [0xc0, 0x50, 0x4d], 8)).toBe(true);
    expect(near(cutOut!, WHITE, 8)).toBe(true);

    await page.getByTestId("ppt-hidden").check();
    await expect(page.getByTestId("download-link")).toHaveText("Download 4 slides as ZIP");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("explains files it can't read", async ({ page }) => {
    await page.goto("/en/tools/pptx-to-png/");
    await page.getByTestId("file-input").setInputFiles({ name: "deck.pptx", mimeType: PPTX_MIME, buffer: Buffer.from(buildSampleOdp()) });
    await expect(page.getByTestId("ppt-error")).toHaveText("deck.pptx isn't a PPTX file.");
    await page.getByTestId("file-input").setInputFiles({ name: "old.pptx", mimeType: PPTX_MIME, buffer: Buffer.from(writeCfb([{ name: "PowerPoint Document", data: new Uint8Array(600) }])) });
    await expect(page.getByTestId("ppt-error")).toHaveText("old.pptx is an old binary PowerPoint 97–2003 (.ppt) file, which can't be read here. Save it as .pptx first.");
    const locked = writeCfb([{ name: "EncryptionInfo", data: new Uint8Array(600) }, { name: "EncryptedPackage", data: new Uint8Array(600) }]);
    await page.getByTestId("file-input").setInputFiles({ name: "locked.pptx", mimeType: PPTX_MIME, buffer: Buffer.from(locked) });
    await expect(page.getByTestId("ppt-error")).toHaveText("locked.pptx is password-protected. Remove the password first.");
  });
});
