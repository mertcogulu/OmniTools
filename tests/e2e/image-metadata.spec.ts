import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { assertNoFileUpload, downloadResult, fixture, recordRequests } from "./helpers";

const file = (name: string, bytes: Uint8Array) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });

/** Big-endian TIFF: IFD0 (Make, Model, Orientation 6, pointers), EXIF IFD (serial number), GPS IFD (41.01 N, 2.15 W). */
function exifTiff(): Buffer {
  const b = Buffer.alloc(512);
  b.write("MM", 0, "latin1");
  b.writeUInt16BE(42, 2);
  b.writeUInt32BE(8, 4);
  let data = 300;
  const ifd = (at: number, entries: [number, number, number, number | string | number[]][]) => {
    b.writeUInt16BE(entries.length, at);
    entries.forEach(([tag, type, count, value], i) => {
      const o = at + 2 + i * 12;
      b.writeUInt16BE(tag, o);
      b.writeUInt16BE(type, o + 2);
      b.writeUInt32BE(count, o + 4);
      if (typeof value === "string") {
        if (count <= 4) b.write(value, o + 8, "latin1");
        else {
          b.writeUInt32BE(data, o + 8);
          b.write(`${value}\0`, data, "latin1");
          data += count + (count & 1);
        }
      } else if (Array.isArray(value)) {
        b.writeUInt32BE(data, o + 8);
        value.forEach((v, k) => b.writeUInt32BE(v, data + k * 4));
        data += value.length * 4;
      } else if (type === 3) b.writeUInt16BE(value, o + 8);
      else b.writeUInt32BE(value, o + 8);
    });
    b.writeUInt32BE(0, at + 2 + entries.length * 12);
  };
  ifd(8, [
    [0x10f, 2, 7, "Google"],
    [0x110, 2, 8, "Pixel 9"],
    [0x112, 3, 1, 6],
    [0x8769, 4, 1, 120],
    [0x8825, 4, 1, 160],
  ]);
  ifd(120, [[0xa431, 2, 9, "SN-98765"]]);
  ifd(160, [
    [1, 2, 2, "N"],
    [2, 5, 3, [41, 1, 0, 1, 3600, 100]],
    [3, 2, 2, "W"],
    [4, 5, 3, [2, 1, 9, 1, 0, 1]],
  ]);
  return b.subarray(0, data);
}

/** photo-landscape.jpg with an EXIF segment and a comment added after APP0. */
async function richJpeg(): Promise<Buffer> {
  const jpg = await readFile(fixture("photo-landscape.jpg"));
  const app0End = 4 + jpg.readUInt16BE(4);
  const payload = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), exifTiff()]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, (payload.length + 2) >> 8, (payload.length + 2) & 0xff]), payload]);
  const com = Buffer.concat([Buffer.from([0xff, 0xfe, 0, 12]), Buffer.from("holiday!!!", "latin1")]);
  return Buffer.concat([jpg.subarray(0, app0End), app1, com, jpg.subarray(app0End)]);
}

async function decodedSize(page: Page, bytes: Buffer) {
  return page.evaluate(async (data) => {
    const bmp = await createImageBitmap(new Blob([new Uint8Array(data)]));
    return { width: bmp.width, height: bmp.height };
  }, Array.from(bytes));
}

const scanOf = (b: Buffer) => b.subarray(b.indexOf(Buffer.from([0xff, 0xda])));

test.describe("View EXIF metadata", () => {
  test("shows camera, serial, location and the privacy summary, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/view-exif-metadata/");
    await page.getByTestId("file-input").setInputFiles(file("trip.jpg", await richJpeg()));
    await expect(page.getByTestId("meta-contains")).toHaveText("Contains: EXIF, comments, GPS location");
    await expect(page.getByTestId("meta-risks")).toContainText("where the photo was taken");
    await expect(page.getByTestId("meta-risks")).toContainText("serial numbers");
    await expect(page.getByTestId("meta-coords")).toHaveText("41.010000, -2.150000");
    await expect(page.locator('[data-tag="Model"]')).toHaveText("Pixel 9");
    await expect(page.locator('[data-tag="BodySerialNumber"]')).toHaveText("SN-98765");
    await expect(page.locator('[data-tag="Orientation"]')).toHaveText("6 · rotated 90° clockwise");
    await expect(page.getByTestId("meta-comments")).toContainText("holiday!!!");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("says when there's nothing, in Turkish, and refuses other files", async ({ page }) => {
    await page.goto("/tr/tools/view-exif-metadata/");
    await page.getByTestId("file-input").setInputFiles(fixture("photo-landscape.jpg"));
    await expect(page.getByTestId("meta-none")).toHaveText("Meta veri bulunamadı.");
    await page.getByTestId("file-input").setInputFiles(fixture("pdf-named-as.jpg"));
    await expect(page.getByTestId("meta-error")).toContainText("Yalnızca JPG, PNG ve WebP");
  });
});

test.describe("Remove EXIF metadata", () => {
  test("removes everything personal, keeps orientation and the image data byte for byte", async ({ page }) => {
    await page.goto("/en/tools/remove-exif-metadata/");
    const rich = await richJpeg();
    await page.getByTestId("file-input").setInputFiles(file("trip.jpg", rich));
    await expect(page.getByTestId("meta-item")).toContainText("Contains: EXIF, comments, GPS location");
    await page.getByRole("button", { name: "Remove metadata" }).click();
    await expect(page.getByRole("heading", { name: "Your cleaned photos are ready" })).toBeFocused();
    await expect(page.getByTestId("meta-item")).toContainText("Removed: EXIF, comments, GPS location");
    const { path, name } = await downloadResult(page, "out.jpg");
    expect(name).toBe("trip-clean.jpg");
    const out = await readFile(path);
    for (const secret of ["Pixel 9", "SN-98765", "holiday", "Google"]) expect(out.includes(Buffer.from(secret, "latin1")), secret).toBe(false);
    expect(Buffer.compare(scanOf(out), scanOf(rich))).toBe(0);
    // Orientation 6 kept: the browser shows it upright.
    expect(await decodedSize(page, out)).toEqual({ width: 48, height: 64 });
  });

  test("can drop orientation too, and handles a batch with a bad file, in Russian", async ({ page }) => {
    await page.goto("/ru/tools/remove-exif-metadata/");
    await page.getByTestId("file-input").setInputFiles([file("a.jpg", await richJpeg()), file("graphic.png", await readFile(fixture("graphic.png"))), file("pdf-named-as.jpg", await readFile(fixture("pdf-named-as.jpg")))]);
    await expect(page.getByTestId("meta-item")).toHaveCount(3);
    await expect(page.getByTestId("meta-item").nth(2)).toContainText("Поддерживаются только");
    await page.getByLabel("Сохранить ориентацию").uncheck();
    await page.getByRole("button", { name: "Удалить метаданные (2)" }).click();
    await expect(page.getByTestId("download-link")).toHaveText(/ZIP/);
    const [one] = await Promise.all([page.waitForEvent("download"), page.getByTestId("item-download").first().click()]);
    const out = await readFile((await one.path())!);
    expect(out.includes(Buffer.from("Exif\0\0", "latin1"))).toBe(false);
    expect(await decodedSize(page, out)).toEqual({ width: 64, height: 48 });
  });
});
