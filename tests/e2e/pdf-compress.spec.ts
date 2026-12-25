import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import { assertNoFileUpload, downloadResult, fixture, readPdf, recordRequests } from "./helpers";

const TOOL = "/en/tools/compress-pdf/";

/** A photo-like 2000 × 1500 JPEG (soft gradients and grain) at quality 0.95, made by the browser. */
async function photoJpeg(page: Page) {
  const b64 = await page.evaluate(async () => {
    const c = new OffscreenCanvas(2000, 1500);
    const x = c.getContext("2d")!;
    const g = x.createRadialGradient(700, 600, 50, 1000, 750, 1300);
    g.addColorStop(0, "#f6d365");
    g.addColorStop(0.5, "#5a8dee");
    g.addColorStop(1, "#1b2a49");
    x.fillStyle = g;
    x.fillRect(0, 0, 2000, 1500);
    const img = x.getImageData(0, 0, 2000, 1500);
    let seed = 1;
    for (let i = 0; i < img.data.length; i += 4) {
      seed = (seed * 1103515245 + 12345) >>> 0;
      const n = ((seed >>> 24) % 17) - 8;
      img.data[i] += n;
      img.data[i + 1] += n;
      img.data[i + 2] += n;
    }
    x.putImageData(img, 0, 0);
    const bytes = new Uint8Array(await (await c.convertToBlob({ type: "image/jpeg", quality: 0.95 })).arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  });
  return Buffer.from(b64, "base64");
}

/** A two-page PDF with text and the same photo on both pages. */
async function photoPdf(page: Page) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont("Helvetica");
  const jpg = await doc.embedJpg(await photoJpeg(page));
  for (const n of [1, 2]) {
    const page = doc.addPage([600, 800]);
    page.drawText(`Page ${n}`, { x: 50, y: 750, size: 24, font });
    page.drawImage(jpg, { x: 50, y: 300, width: 500, height: 375 });
  }
  return Buffer.from(await doc.save());
}

const jpegs = (doc: PDFDocument) =>
  doc.context
    .enumerateIndirectObjects()
    .map(([, o]) => o)
    .filter((o): o is PDFRawStream => o instanceof PDFRawStream && o.dict.get(PDFName.of("Filter")) === PDFName.of("DCTDecode"))
    .map((s) => [Number(String(s.dict.get(PDFName.of("Width")))), Number(String(s.dict.get(PDFName.of("Height"))))]);

test.describe("Compress PDF", () => {
  test("re-saves the photo smaller, keeps the text and uploads nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto(TOOL);
    const original = await photoPdf(page);
    await page.getByTestId("file-input").setInputFiles({ name: "report.pdf", mimeType: "application/pdf", buffer: original });
    await expect(page.getByTestId("compress-file")).toContainText("report.pdf");
    await page.getByTestId("compress-level-strong").check();
    await page.getByTestId("compress-run").click();
    await expect(page.getByRole("heading", { name: "Your PDF is smaller" })).toBeFocused();
    await expect(page.getByTestId("compress-saved")).toContainText("smaller");
    await expect(page.getByTestId("compress-images")).toContainText("1 of 1 photos re-saved");
    const { path, name } = await downloadResult(page, "small.pdf");
    expect(name).toBe("report-compressed.pdf");
    const out = readFileSync(path);
    expect(out.length).toBeLessThan(original.length * 0.6);
    expect((await readPdf(path)).pageTexts).toEqual(["Page 1", "Page 2"]);
    // The photo is stored once, scaled from 2000 × 1500 to the strong level's 1200 px.
    expect(jpegs(await PDFDocument.load(out))).toEqual([[1200, 900]]);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("says so when a PDF is already compact, and explains broken files", async ({ page }) => {
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles(fixture("c-1-page.pdf"));
    await page.getByTestId("compress-run").click();
    await expect(page.getByRole("heading", { name: "This PDF is already compact" })).toBeFocused();
    await expect(page.getByTestId("download-link")).toHaveCount(0);
    await page.getByTestId("compress-again").click();
    await expect(page.getByTestId("compress-level-balanced")).toBeChecked();
    await page.getByTestId("file-input").setInputFiles(fixture("encrypted.pdf"));
    await page.getByTestId("compress-run").click();
    await expect(page.getByTestId("compress-error")).toBeVisible();
  });
});
