import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { PDFDict, PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import { assertNoFileUpload, downloadResult, fixture, readPdf, recordRequests } from "./helpers";

const TOOL = "/en/tools/add-handwritten-signature/";

/** Per page, how many XObjects it draws; and the image streams stored in the file. */
async function imageUse(path: string) {
  const doc = await PDFDocument.load(readFileSync(path), { updateMetadata: false });
  const perPage = doc.getPages().map((p) => p.node.Resources()?.lookupMaybe(PDFName.of("XObject"), PDFDict)?.keys().length ?? 0);
  const images = doc.context
    .enumerateIndirectObjects()
    .map(([, o]) => o)
    .filter((o): o is PDFRawStream => o instanceof PDFRawStream && o.dict.get(PDFName.of("Subtype")) === PDFName.of("Image") && !!o.dict.get(PDFName.of("SMask")));
  return { perPage, images: images.length };
}

async function drawSignature(page: Page) {
  const pad = page.getByTestId("signature-pad");
  await pad.scrollIntoViewIfNeeded();
  const b = (await pad.boundingBox())!;
  await page.mouse.move(b.x + b.width * 0.1, b.y + b.height * 0.6);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(b.x + b.width * (0.1 + i * 0.06), b.y + b.height * (0.6 - Math.sin(i / 2) * 0.3));
  await page.mouse.up();
}

test.describe("Add handwritten signature to PDF", () => {
  test("draws a signature, places it on the last page and uploads nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles(fixture("b-3-pages.pdf"));
    await expect(page.getByTestId("signature-file")).toContainText("3 pages");
    await expect(page.getByTestId("signature-page-number")).toHaveValue("3");
    await expect(page.getByTestId("signature-run")).toBeDisabled();
    await drawSignature(page);
    await expect(page.getByTestId("signature-run")).toBeEnabled();
    // Click the page near its top-left corner: the signature moves there.
    const sheet = page.getByTestId("signature-page");
    await sheet.scrollIntoViewIfNeeded();
    const s = (await sheet.boundingBox())!;
    await page.mouse.click(s.x + s.width * 0.3, s.y + s.height * 0.2);
    const o = (await page.getByTestId("signature-overlay").boundingBox())!;
    expect(Math.abs(o.x + o.width / 2 - (s.x + s.width * 0.3))).toBeLessThan(3);
    expect(Math.abs(o.y + o.height / 2 - (s.y + s.height * 0.2))).toBeLessThan(3);
    // Arrow keys move it too.
    await page.getByTestId("signature-overlay").focus();
    await page.keyboard.press("Shift+ArrowRight");
    const moved = (await page.getByTestId("signature-overlay").boundingBox())!;
    expect(moved.x - o.x).toBeCloseTo(s.width * 0.05, 0);

    await page.getByTestId("signature-run").click();
    await expect(page.getByRole("heading", { name: "Your PDF is signed" })).toBeFocused();
    await expect(page.getByTestId("result-summary")).toContainText("signed on 1 of 3 pages");
    await expect(page.getByTestId("signature-result-preview")).toHaveAttribute("alt", "Page 3 of the signed PDF");
    const { path, name } = await downloadResult(page, "signed.pdf");
    expect(name).toBe("b-3-pages-signed.pdf");
    expect((await readPdf(path)).pageTexts).toEqual(["B-1", "B-2", "B-3"]);
    expect(await imageUse(path)).toEqual({ perPage: [0, 0, 1], images: 1 });
    assertNoFileUpload(requests, new URL(baseURL!).origin);
    // Back to the settings, the drawing is still there and on the pad.
    await page.getByRole("button", { name: "Change signature or position" }).click();
    await expect(page.getByTestId("signature-run")).toBeEnabled();
    const inked = await page.getByTestId("signature-pad").evaluate((c: HTMLCanvasElement) => c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v > 0));
    expect(inked).toBe(true);
  });

  test("types a signature and puts it on every page", async ({ page }) => {
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles(fixture("b-3-pages.pdf"));
    await page.getByTestId("signature-mode-type").click();
    await page.getByTestId("signature-text").fill("Ayşe Yılmaz");
    await expect(page.getByTestId("signature-thumb")).toBeVisible();
    await page.getByTestId("signature-every").check();
    await page.getByTestId("signature-run").click();
    await expect(page.getByTestId("result-summary")).toContainText("signed on 3 of 3 pages");
    const { path } = await downloadResult(page, "signed.pdf");
    expect(await imageUse(path)).toEqual({ perPage: [1, 1, 1], images: 1 });
  });

  test("uses an uploaded image and explains a wrong one", async ({ page }) => {
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles(fixture("b-3-pages.pdf"));
    await page.getByTestId("signature-mode-upload").click();
    await page.getByTestId("signature-image-input").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("not an image") });
    await expect(page.getByTestId("signature-image-error")).toBeVisible();
    await page.getByTestId("signature-image-input").setInputFiles(fixture("graphic-alpha.png"));
    await expect(page.getByTestId("signature-image-info")).toContainText("40 × 40 px");
    await page.getByTestId("signature-page-number").fill("1");
    await page.getByTestId("signature-run").click();
    await expect(page.getByTestId("result-summary")).toContainText("signed on 1 of 3 pages");
    const { path } = await downloadResult(page, "signed.pdf");
    expect((await imageUse(path)).perPage).toEqual([1, 0, 0]);
  });
});
