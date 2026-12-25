import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import { unzipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import { assertNoFileUpload, downloadResult, fixture, imageSize, loadIntoPageTool, recordRequests } from "./helpers";

/** A fixture in its own buffer (Node pools small files, and pdf-lib ignores the byte offset). */
const bytesOf = (name: string) => new Uint8Array(readFileSync(fixture(name)));

/** A solid red RGB PNG of w × h pixels. */
function solidPng(w: number, h: number): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const out = Buffer.alloc(8 + data.length + 4);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body) >>> 0, 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw[y * (1 + w * 3) + 1 + x * 3] = 255;
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}

/** A PDF with a logo on both pages, one photo, and a 10 × 10 dot. */
async function pdfWithImages(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const logo = await doc.embedPng(bytesOf("graphic-alpha.png"));
  const photo = await doc.embedJpg(bytesOf("photo-landscape.jpg"));
  const dot = await doc.embedPng(solidPng(10, 10));
  for (let i = 0; i < 2; i++) {
    const page = doc.addPage([400, 400]);
    // Two separate image objects with the same pixels, so only "skip duplicates" can merge them.
    page.drawImage(i === 0 ? logo : await doc.embedPng(bytesOf("graphic-alpha.png")), { x: 10, y: 300, width: 80, height: 80 });
    if (i === 1) page.drawImage(photo, { x: 10, y: 10, width: 300, height: 200 });
  }
  doc.getPages()[0]!.drawImage(dot, { x: 200, y: 200, width: 5, height: 5 });
  return Buffer.from(await doc.save());
}

const jpegSize = (b: Uint8Array) => imageSize(b);

test.describe("PDF to JPG, text search, thumbnails and image extraction", () => {
  test("PDF to JPG converts chosen pages, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await loadIntoPageTool(page, "/en/tools/pdf-to-jpg/", "b-3-pages.pdf", 3);
    await page.getByLabel(/^Screen — 72 DPI/).check();
    await page.getByRole("button", { name: /^Convert to JPG/ }).click();
    await expect(page.getByRole("heading", { name: "Your images are ready" })).toBeFocused();
    const zip = await downloadResult(page, "pages.zip");
    expect(zip.name).toBe("b-3-pages-images.zip");
    const entries = unzipSync(new Uint8Array(await readFile(zip.path)));
    expect(Object.keys(entries).sort()).toEqual(["b-3-pages-images-1.jpg", "b-3-pages-images-2.jpg", "b-3-pages-images-3.jpg"]);
    const first = entries["b-3-pages-images-1.jpg"]!;
    expect([...first.slice(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    expect(jpegSize(first)).toEqual({ width: 400, height: 200 });
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("text search finds words by page and line and exports CSV", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/pdf-text-search/");
    await page.getByTestId("file-input").setInputFiles(fixture("d-10-pages.pdf"));
    await expect(page.getByTestId("pi-query")).toBeVisible();
    await page.getByTestId("pi-query").fill("d-1");
    await expect(page.getByTestId("pi-summary")).toHaveText("2 matches on 2 pages");
    await expect(page.getByTestId("pi-pages")).toHaveText("Pages: 1 (1), 10 (1)");
    await page.getByTestId("pi-word").check();
    await expect(page.getByTestId("pi-summary")).toHaveText("1 matches on 1 pages");
    await page.getByTestId("pi-case").check();
    await expect(page.getByTestId("pi-summary")).toHaveText("No matches.");
    await page.getByTestId("pi-case").uncheck();
    const csv = await downloadResult(page, "search.csv");
    expect(csv.name).toBe("d-10-pages-search.csv");
    expect(await readFile(csv.path, "utf8")).toBe("\ufeffPage,Line,Match,Context\n1,1,D-1,D-1\n");
    await page.getByTestId("file-input").setInputFiles(fixture("image-only.pdf"));
    await expect(page.getByTestId("pi-no-text")).toBeVisible();
    await page.getByTestId("file-input").setInputFiles(fixture("encrypted.pdf"));
    await expect(page.getByTestId("pi-error")).toBeVisible();
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("page thumbnails make one sheet or a ZIP of sheets", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/tr/tools/pdf-page-thumbnails/");
    await page.getByTestId("file-input").setInputFiles(fixture("d-10-pages.pdf"));
    await page.getByTestId("pi-columns").selectOption("5");
    await page.getByTestId("pi-size").selectOption("160");
    await page.getByTestId("pi-make").click();
    await expect(page.getByTestId("pi-result")).toBeVisible();
    const one = await downloadResult(page, "sheet.png");
    expect(one.name).toBe("d-10-pages-thumbnails.png");
    const size = imageSize(new Uint8Array(await readFile(one.path)));
    // 5 columns of 160 px cells with 13 px gaps; 2 rows with labels and a header.
    expect(size.width).toBe(13 + 5 * 173);
    expect(size.height).toBe(48 + 13 + 2 * (160 + 27 + 13));
    await page.getByTestId("pi-per-sheet").selectOption("12");
    await page.getByTestId("pi-columns").selectOption("2");
    await page.getByTestId("pi-format").selectOption("jpg");
    await page.getByTestId("pi-make").click();
    await expect(page.getByTestId("pi-result")).toBeVisible();
    // 10 pages fit on one 12-page sheet.
    const jpg = await downloadResult(page, "sheet.jpg");
    expect(jpg.name).toBe("d-10-pages-thumbnails.jpg");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("extracts images once each, skipping tiny ones", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/extract-pdf-images/");
    await page.getByTestId("file-input").setInputFiles({ name: "images.pdf", mimeType: "application/pdf", buffer: await pdfWithImages() });
    await page.getByTestId("pi-extract").click();
    await expect(page.getByTestId("pi-count")).toHaveText("2 images found");
    const zip = await downloadResult(page, "images.zip");
    expect(zip.name).toBe("images-images.zip");
    const entries = unzipSync(new Uint8Array(await readFile(zip.path)));
    expect(Object.keys(entries).sort()).toEqual(["images-p1-1.png", "images-p2-1.png"]);
    const photo = imageSize(entries["images-p2-1.png"]!);
    const src = imageSize(bytesOf("photo-landscape.jpg"));
    expect(photo).toEqual(src);
    await page.getByTestId("pi-unique").uncheck();
    await page.getByTestId("pi-skip-small").uncheck();
    await page.getByTestId("pi-extract").click();
    await expect(page.getByTestId("pi-count")).toHaveText("4 images found");
    await page.getByTestId("file-input").setInputFiles(fixture("b-3-pages.pdf"));
    await page.getByTestId("pi-extract").click();
    await expect(page.getByTestId("pi-count")).toHaveText("No images found in this PDF.");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });
});
