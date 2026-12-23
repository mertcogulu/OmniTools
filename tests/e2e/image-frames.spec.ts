import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { assertNoFileUpload, downloadResult, fixture, imageSize, pixels, recordRequests } from "./helpers";

const file = (name: string, bytes: Uint8Array) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });

/** Encode a `w`×`h` image in the browser: random noise (hard to compress) or blue left half on transparent. */
async function make(page: Page, kind: "noise" | "half", type: string, w: number, h: number, quality = 1): Promise<Uint8Array> {
  const data = await page.evaluate(
    async ({ kind, type, w, h, quality }) => {
      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext("2d")!;
      if (kind === "noise") {
        const img = ctx.createImageData(w, h);
        let seed = 7;
        // The low bits of this generator repeat quickly; use the high ones.
        for (let i = 0; i < img.data.length; i++) img.data[i] = i % 4 === 3 ? 255 : ((seed = (seed * 1103515245 + 12345) % 2147483648) >>> 16) & 255;
        ctx.putImageData(img, 0, 0);
      } else {
        ctx.fillStyle = "#0000ff";
        ctx.fillRect(0, 0, w / 2, h);
      }
      const blob = await canvas.convertToBlob({ type, quality });
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    },
    { kind, type, w, h, quality },
  );
  return new Uint8Array(data);
}

async function run(page: Page, action: string, ext: string) {
  await page.getByRole("button", { name: action }).click();
  const { path, name } = await downloadResult(page, `out${ext}`);
  return { bytes: new Uint8Array(await readFile(path)), name };
}

test.describe("Image frames and compression", () => {
  test("compress WebP makes the file smaller, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/compress-webp/");
    const original = await make(page, "noise", "image/webp", 200, 150, 1);
    await page.getByTestId("file-input").setInputFiles(file("noise.webp", original));
    await expect(page.getByText("Quality: 75")).toBeVisible();
    const { bytes, name } = await run(page, "Compress", ".webp");
    expect(name).toBe("noise-compressed.webp");
    expect(Buffer.from(bytes.subarray(8, 12)).toString()).toBe("WEBP");
    expect(bytes.byteLength).toBeLessThan(original.byteLength);
    await expect(page.getByText(/· \d+% smaller/)).toBeVisible();
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("grayscale PNG from a JPG, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/image-to-grayscale-png/");
    await page.getByTestId("file-input").setInputFiles(fixture("photo-landscape.jpg"));
    const { bytes, name } = await run(page, "Gri tonlamalı PNG'ye dönüştür", ".png");
    expect(name).toBe("photo-landscape-gri.png");
    expect(imageSize(bytes)).toEqual({ width: 64, height: 48 });
    for (const [r, g, b] of await pixels(page, bytes, [[5, 5], [32, 24], [60, 44]])) {
      expect(r).toBe(g);
      expect(g).toBe(b);
    }
  });

  test("round corners turns a JPG into a PNG with transparent corners", async ({ page }) => {
    await page.goto("/en/tools/round-image-corners/");
    await page.getByTestId("file-input").setInputFiles(fixture("photo-landscape.jpg"));
    await expect(page.getByText("JPG images are saved as PNG")).toBeVisible();
    await page.getByRole("slider", { name: /Corner radius/ }).fill("50");
    await expect(page.getByTestId("adjust-value")).toHaveText("50%");
    const { bytes, name } = await run(page, "Round corners", ".png");
    expect(name).toBe("photo-landscape-rounded.png");
    expect(imageSize(bytes)).toEqual({ width: 64, height: 48 });
    const [corner, edgeMiddle, centre, otherCorner] = await pixels(page, bytes, [[0, 0], [32, 0], [32, 24], [63, 47]]);
    expect(corner![3]).toBe(0);
    expect(otherCorner![3]).toBe(0);
    expect(edgeMiddle![3]).toBe(255);
    expect(centre![3]).toBe(255);
  });

  test("border adds a frame outside and keeps transparency inside, in Russian", async ({ page }) => {
    await page.goto("/ru/tools/image-border-maker/");
    await page.getByTestId("file-input").setInputFiles(file("лого.png", await make(page, "half", "image/png", 30, 20)));
    await page.getByRole("slider", { name: /Ширина рамки/ }).fill("5");
    await page.getByLabel("Цвет рамки").fill("#ff0000");
    await expect(page.getByTestId("image-item")).toContainText("30 × 20 px → 40 × 30 px");
    const { bytes, name } = await run(page, "Добавить рамку", ".png");
    expect(name).toBe("лого-ramka.png");
    expect(imageSize(bytes)).toEqual({ width: 40, height: 30 });
    const [frame, frameRight, inside, transparent] = await pixels(page, bytes, [[0, 0], [39, 15], [7, 15], [30, 15]]);
    expect(frame).toEqual([255, 0, 0, 255]);
    expect(frameRight).toEqual([255, 0, 0, 255]);
    expect(inside).toEqual([0, 0, 255, 255]);
    expect(transparent![3]).toBe(0);
  });

  test("compress WebP only accepts WebP files", async ({ page }) => {
    await page.goto("/en/tools/compress-webp/");
    await page.getByTestId("file-input").setInputFiles(fixture("graphic.png"));
    await expect(page.getByTestId("image-item")).toContainText("isn't a WebP file");
  });
});
