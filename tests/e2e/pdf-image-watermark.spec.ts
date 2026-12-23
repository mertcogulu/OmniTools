import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { PDFDict, PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import { assertNoFileUpload, downloadResult, fixture, readPdf, recordRequests } from "./helpers";

const TOOL = "/en/tools/add-pdf-image-watermark/";

/** For each page, how many distinct XObjects its resources point to; and the images stored in the file. */
async function imageUse(path: string) {
  const doc = await PDFDocument.load(readFileSync(path), { updateMetadata: false });
  const perPage = doc.getPages().map((p) => {
    const xo = p.node.Resources()?.lookupMaybe(PDFName.of("XObject"), PDFDict);
    // Repeated draws get names of their own; count the distinct objects they point to.
    return xo ? new Set(xo.keys().map((k) => String(xo.get(k)))).size : 0;
  });
  const images = doc.context
    .enumerateIndirectObjects()
    .map(([, o]) => o)
    .filter((o): o is PDFRawStream => o instanceof PDFRawStream && o.dict.get(PDFName.of("Subtype")) === PDFName.of("Image"));
  return { perPage, images: images.map((s) => ({ width: Number(String(s.dict.get(PDFName.of("Width")))), height: Number(String(s.dict.get(PDFName.of("Height")))), filter: String(s.dict.get(PDFName.of("Filter")) ?? ""), mask: s.dict.has(PDFName.of("SMask")) })) };
}

test.describe("Add PDF image watermark", () => {
  test("puts a transparent PNG in a corner of chosen pages, shows a preview and uploads nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles(fixture("b-3-pages.pdf"));
    await expect(page.getByTestId("watermark-file")).toContainText("3 pages");
    await expect(page.getByTestId("watermark-run")).toBeDisabled();
    await page.getByTestId("watermark-image-input").setInputFiles(fixture("graphic-alpha.png"));
    await expect(page.getByTestId("watermark-image-info")).toContainText("40 × 40 px");
    await expect(page.getByTestId("watermark-image-info")).not.toContainText("converted");
    await page.getByRole("radio", { name: "Bottom right" }).locator("..").click();
    await expect(page.getByTestId("watermark-position")).toHaveText("Bottom right");
    await page.getByTestId("watermark-some-pages").check();
    await page.getByTestId("watermark-pages").fill("2-");
    await page.getByTestId("watermark-run").click();
    await expect(page.getByRole("heading", { name: "Watermark added" })).toBeFocused();
    await expect(page.getByTestId("result-summary")).toContainText("2 of 3 pages watermarked");
    await expect(page.getByTestId("watermark-preview")).toHaveAttribute("alt", "Page 2 of the new PDF");

    const { path, name } = await downloadResult(page, "img.pdf");
    expect(name).toBe("b-3-pages-watermarked.pdf");
    expect((await readPdf(path)).pageTexts).toEqual(["B-1", "B-2", "B-3"]);
    const use = await imageUse(path);
    expect(use.perPage).toEqual([0, 1, 1]);
    // Stored once, at its own size, with its transparency.
    const marks = use.images.filter((i) => i.width === 40 && i.height === 40);
    expect(marks.filter((i) => i.mask)).toHaveLength(1);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("embeds an upright JPEG as it is, and turns a sideways JPEG and an AVIF into upright PNGs", async ({ page }) => {
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles(fixture("b-3-pages.pdf"));
    await page.getByTestId("watermark-image-input").setInputFiles(fixture("photo-landscape.jpg"));
    await expect(page.getByTestId("watermark-image-info")).not.toContainText("converted");
    await page.getByLabel("Repeated across the page").check();
    await page.getByTestId("watermark-run").click();
    const { path } = await downloadResult(page, "jpg.pdf");
    const use = await imageUse(path);
    expect(use.perPage).toEqual([1, 1, 1]);
    expect(use.images.some((i) => i.filter === "/DCTDecode")).toBe(true);

    await page.getByRole("button", { name: "Change settings" }).click();
    await page.getByTestId("watermark-image-input").setInputFiles(fixture("photo-exif-rotated.jpg"));
    await expect(page.getByTestId("watermark-image-info")).toContainText("converted to PNG");
    const info = await page.getByTestId("watermark-image-info").textContent();
    const [w, h] = /(\d+) × (\d+) px/.exec(info!)!.slice(1).map(Number);
    expect(h).toBeGreaterThan(w!); // stored landscape, shown portrait

    await page.getByTestId("watermark-image-input").setInputFiles(fixture("graphic-alpha.avif"));
    await expect(page.getByTestId("watermark-image-info")).toContainText("converted to PNG");
    await page.getByTestId("watermark-image-input").setInputFiles(fixture("corrupt.jpg"));
    await expect(page.getByTestId("watermark-image-error")).toBeVisible();
    await page.getByTestId("watermark-image-input").setInputFiles(fixture("b-3-pages.pdf"));
    await expect(page.getByTestId("watermark-image-error")).toContainText("PNG, JPG, WebP, GIF, BMP, AVIF");
  });

  test("works in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/add-pdf-image-watermark/");
    await page.getByTestId("file-input").setInputFiles(fixture("b-3-pages.pdf"));
    await page.getByTestId("watermark-image-input").setInputFiles(fixture("graphic.png"));
    await page.getByTestId("watermark-angle").selectOption({ label: "Çapraz, yükselen" });
    await page.getByTestId("watermark-run").click();
    await expect(page.getByTestId("result-summary")).toContainText("3 sayfanın 3 tanesine filigran eklendi");
    const { name } = await downloadResult(page, "tr.pdf");
    expect(name).toBe("b-3-pages-filigranli.pdf");
  });
});
