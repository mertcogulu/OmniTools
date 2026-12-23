import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { assertNoFileUpload, downloadResult, fixture, recordRequests } from "./helpers";

/** Hand-built icon images, independent of the app's own encoder. */
function dib32(size: number, rgba: [number, number, number, number]): Buffer {
  const xor = size * 4 * size;
  const andStride = Math.ceil(size / 32) * 4;
  const d = Buffer.alloc(40 + xor + andStride * size);
  d.writeUInt32LE(40, 0);
  d.writeInt32LE(size, 4);
  d.writeInt32LE(size * 2, 8);
  d.writeUInt16LE(1, 12);
  d.writeUInt16LE(32, 14);
  for (let i = 0; i < size * size; i++) d.set([rgba[2], rgba[1], rgba[0], rgba[3]], 40 + i * 4);
  return d;
}
function dib1(size: number): Buffer {
  // 1-bit, palette [black, white], all white, AND mask hides the left half.
  const stride = Math.ceil(size / 32) * 4;
  const d = Buffer.alloc(40 + 8 + stride * size * 2);
  d.writeUInt32LE(40, 0);
  d.writeInt32LE(size, 4);
  d.writeInt32LE(size * 2, 8);
  d.writeUInt16LE(1, 12);
  d.writeUInt16LE(1, 14);
  d.set([255, 255, 255, 0], 44);
  for (let y = 0; y < size; y++) {
    for (let b = 0; b < stride; b++) d[48 + y * stride + b] = 0xff;
    for (let x = 0; x < size / 2; x++) d[48 + stride * size + y * stride + (x >> 3)]! |= 0x80 >> (x & 7);
  }
  return d;
}
function ico(images: { size: number; data: Buffer }[]): Buffer {
  const head = Buffer.alloc(6 + images.length * 16);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach((img, i) => {
    const o = 6 + i * 16;
    head[o] = img.size >= 256 ? 0 : img.size;
    head[o + 1] = head[o]!;
    head.writeUInt16LE(1, o + 4);
    head.writeUInt16LE(32, o + 6);
    head.writeUInt32LE(img.data.length, o + 8);
    head.writeUInt32LE(offset, o + 12);
    offset += img.data.length;
  });
  return Buffer.concat([head, ...images.map((i) => i.data)]);
}

async function pixels(page: Page, bytes: Buffer, points: [number, number][]) {
  return page.evaluate(
    async ({ data, points }) => {
      const bmp = await createImageBitmap(new Blob([new Uint8Array(data)]));
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = c.getContext("2d")!;
      ctx.drawImage(bmp, 0, 0);
      return { width: bmp.width, height: bmp.height, at: points.map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data)) };
    },
    { data: Array.from(bytes), points },
  );
}

test.describe("ICO to PNG", () => {
  test("extracts PNG entries unchanged and decodes bitmap ones with their mask, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    const png = await readFile(fixture("graphic.png"));
    const file = ico([
      { size: 16, data: dib1(16) },
      { size: 32, data: dib32(32, [255, 0, 0, 128]) },
      { size: 64, data: png },
    ]);
    await page.goto("/en/tools/ico-to-png/");
    await page.getByTestId("file-input").setInputFiles({ name: "favicon.ico", mimeType: "image/x-icon", buffer: file });
    await expect(page.getByTestId("ico-count")).toHaveText("3 images in favicon.ico");
    await expect(page.getByTestId("ico-image")).toHaveCount(3);
    await expect(page.getByTestId("ico-image").last()).toContainText("16 × 16");
    // The largest is the embedded PNG, byte for byte.
    const { path, name } = await downloadResult(page, "big.png");
    expect(name).toMatch(/^favicon-\d+x\d+\.png$/);
    expect(Buffer.compare(await readFile(path), png)).toBe(0);
    const [small] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download: favicon-16x16.png" }).click()]);
    const px = await pixels(page, await readFile((await small.path())!), [[2, 2], [12, 2]]);
    expect(px.at[0]![3]).toBe(0);
    expect(px.at[1]).toEqual([255, 255, 255, 255]);
    const [mid] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download: favicon-32x32.png" }).click()]);
    const red = await pixels(page, await readFile((await mid.path())!), [[5, 5]]);
    expect(red.at[0]![0]).toBe(255);
    expect(red.at[0]![3]).toBe(128);
    await expect(page.getByTestId("zip-link")).toBeVisible();
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("refuses files that aren't icons, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/ico-to-png/");
    await page.getByTestId("file-input").setInputFiles({ name: "fake.ico", mimeType: "image/x-icon", buffer: await readFile(fixture("graphic.png")) });
    await expect(page.getByTestId("ico-error")).toHaveText("Bu bir ICO dosyası değil.");
  });
});

test.describe("PNG to ICO", () => {
  test("builds an icon with the chosen sizes that reads back correctly", async ({ page }) => {
    await page.goto("/en/tools/png-to-ico/");
    await page.getByTestId("file-input").setInputFiles(fixture("photo-landscape.jpg"));
    await expect(page.getByTestId("ico-source")).toHaveText("64 × 48 px");
    await page.getByLabel("Crop to a square").check();
    await page.getByLabel("48 × 48").uncheck();
    await page.getByLabel("24 × 24").check();
    await expect(page.getByText("may look soft: 256")).toBeVisible();
    await page.getByRole("button", { name: "Create ICO" }).click();
    await expect(page.getByRole("heading", { name: "Your icon is ready" })).toBeFocused();
    await expect(page.getByTestId("ico-previews").locator("li")).toHaveCount(4);
    const { path, name } = await downloadResult(page, "out.ico");
    expect(name).toBe("photo-landscape.ico");
    const bytes = await readFile(path);
    expect([bytes.readUInt16LE(2), bytes.readUInt16LE(4)]).toEqual([1, 4]);
    const sizes = [0, 1, 2, 3].map((i) => bytes[6 + i * 16]);
    expect(sizes).toEqual([16, 24, 32, 0]);
    // The 256 entry is a PNG; the browser decodes the whole icon.
    const last = bytes.readUInt32LE(6 + 3 * 16 + 12);
    expect(bytes.subarray(last, last + 4).toString("latin1")).toBe("\x89PNG");
    const px = await pixels(page, bytes, [[8, 8]]);
    expect(px.at[0]![3]).toBe(255);
  });

  test("keeps transparency, fits non-square images, in Russian", async ({ page }) => {
    await page.goto("/ru/tools/png-to-ico/");
    await page.getByTestId("file-input").setInputFiles(fixture("photo-landscape.jpg"));
    for (const s of [16, 48, 256]) await page.getByLabel(`${s} × ${s}`).uncheck();
    await page.getByRole("button", { name: "Создать ICO" }).click();
    const { path } = await downloadResult(page, "out.ico");
    const bytes = await readFile(path);
    expect(bytes.readUInt16LE(4)).toBe(1);
    // 32-bit bitmap, 64 × 48 fitted into 32 × 32: rows 0–3 are transparent margin.
    const offset = bytes.readUInt32LE(6 + 12);
    const dib = bytes.subarray(offset);
    expect(dib.readInt32LE(4)).toBe(32);
    const topRow = 40 + 31 * 32 * 4; // bottom-up
    expect(dib[topRow + 3]).toBe(0);
    const middle = 40 + 16 * 32 * 4 + 16 * 4;
    expect(dib[middle + 3]).toBe(255);
  });
});
