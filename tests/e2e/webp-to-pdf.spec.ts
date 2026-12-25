import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { PDFDict, PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import { assertNoFileUpload, downloadResult, fixture, recordRequests } from "./helpers";

const TOOL = "/en/tools/webp-to-pdf/";

/** Has the browser encode a WebP: an opaque photo-like gradient, or a shape on a transparent background. */
async function makeWebp(page: Page, width: number, height: number, transparent: boolean): Promise<Buffer> {
  const base64 = await page.evaluate(
    ({ width, height, transparent }) => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d")!;
      if (transparent) {
        ctx.fillStyle = "#1d4ed8";
        ctx.beginPath();
        ctx.arc(width / 2, height / 2, Math.min(width, height) / 3, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const g = ctx.createLinearGradient(0, 0, width, height);
        g.addColorStop(0, "#f97316");
        g.addColorStop(1, "#0ea5e9");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, width, height);
      }
      return canvas.toDataURL("image/webp", 0.8).split(",")[1];
    },
    { width, height, transparent },
  );
  return Buffer.from(base64, "base64");
}

/** Filter and soft-mask presence of each image in the PDF, in object order. */
function images(doc: PDFDocument) {
  const out: { filter: string; smask: boolean; width: number }[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || obj.dict.get(PDFName.of("Subtype")) !== PDFName.of("Image")) continue;
    const dict: PDFDict = obj.dict;
    // Soft masks are images too; report them through their parent.
    if (dict.get(PDFName.of("SMask")) === undefined && dict.get(PDFName.of("ColorSpace")) === PDFName.of("DeviceGray")) continue;
    out.push({ filter: String(dict.get(PDFName.of("Filter"))), smask: dict.get(PDFName.of("SMask")) !== undefined, width: Number(String(dict.get(PDFName.of("Width")))) });
  }
  return out.sort((a, b) => b.width - a.width);
}

test.describe("WebP to PDF", () => {
  test("turns lossy WebPs into JPEG pages and keeps transparency as PNG", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto(TOOL);
    const photo = await makeWebp(page, 160, 100, false);
    const logo = await makeWebp(page, 64, 64, true);
    // Both are lossy; only the logo has an alpha channel.
    expect(photo.includes("VP8 ") && !photo.includes("ALPH")).toBe(true);
    expect(logo.includes("VP8 ") && logo.includes("ALPH")).toBe(true);

    await page.getByTestId("file-input").setInputFiles([
      { name: "photo.webp", mimeType: "image/webp", buffer: photo },
      { name: "logo.webp", mimeType: "image/webp", buffer: logo },
    ]);
    await expect(page.getByTestId("image-item")).toHaveCount(2);
    await expect(page.getByTestId("image-item").first()).toContainText("160 × 100 px");
    await page.getByLabel("File name").fill("webp-pages");
    await page.getByRole("button", { name: "Create PDF" }).click();

    await expect(page.getByRole("heading", { name: "Your PDF is ready" })).toBeFocused();
    const { path, name } = await downloadResult(page, "webp-pages.pdf");
    expect(name).toBe("webp-pages.pdf");
    const doc = await PDFDocument.load(await readFile(path));
    expect(doc.getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())])).toEqual([
      [842, 595], // wide image → landscape A4
      [595, 842], // square image → portrait A4
    ]);
    expect(images(doc)).toEqual([
      { filter: "/DCTDecode", smask: false, width: 160 },
      { filter: "/FlateDecode", smask: true, width: 64 },
    ]);

    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("rejects PNGs by content, whatever their name", async ({ page }) => {
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles({ name: "graphic.webp", mimeType: "image/webp", buffer: await readFile(fixture("graphic.png")) });
    await expect(page.getByTestId("image-item")).toContainText("isn't a WebP file");
  });
});
