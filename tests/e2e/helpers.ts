import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { expect, test, type Page, type Request } from "@playwright/test";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export const fixture = (name: string) => `tests/fixtures/${name}`;
/** A fixture as an in-memory upload, for mixing with generated files in one setInputFiles call. */
export const asPayload = (name: string, mimeType: string) => ({ name: name.split("/").pop()!, mimeType, buffer: readFileSync(fixture(name)) });

/**
 * Records every request the page (and its workers) makes, so tests can prove
 * that no file data leaves the device.
 */
export function recordRequests(page: Page): Request[] {
  const requests: Request[] = [];
  page.context().on("request", (r) => requests.push(r));
  return requests;
}

export function assertNoFileUpload(requests: Request[], origin: string): void {
  for (const r of requests) {
    const url = new URL(r.url());
    const allowed = url.origin === origin || url.protocol === "blob:" || url.protocol === "data:";
    if (!allowed) throw new Error(`Unexpected off-origin request: ${r.method()} ${r.url()}`);
    if (!["GET", "HEAD"].includes(r.method())) throw new Error(`Unexpected ${r.method()} request: ${r.url()}`);
    if (r.postDataBuffer()?.length) throw new Error(`Request with a body: ${r.url()}`);
  }
}

export async function readPdf(path: string): Promise<{ pageCount: number; pageTexts: string[]; rotations: number[] }> {
  return readPdfBytes(new Uint8Array(await readFile(path)));
}

export async function readPdfBytes(data: Uint8Array): Promise<{ pageCount: number; pageTexts: string[]; rotations: number[] }> {
  if (new TextDecoder().decode(data.slice(0, 5)) !== "%PDF-") throw new Error("Downloaded file is not a PDF");
  const task = getDocument({ data, verbosity: 0, disableFontFace: true });
  const doc = await task.promise;
  const pageTexts: string[] = [];
  const rotations: number[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    pageTexts.push(content.items.map((it) => ("str" in it ? it.str : "")).join("").trim());
    rotations.push(page.rotate);
  }
  const pageCount = doc.numPages;
  await task.destroy();
  return { pageCount, pageTexts, rotations };
}

/** Upload one fixture into a single-file page tool and wait until its pages are listed. */
export async function loadIntoPageTool(page: Page, url: string, name: string, pages: number): Promise<void> {
  await page.goto(url);
  await page.getByTestId("file-input").setInputFiles(fixture(name));
  await expect(page.getByTestId("page")).toHaveCount(pages);
}

/** Click the download link and return the saved file's path and suggested name. */
export async function downloadResult(page: Page, file: string, testId = "download-link"): Promise<{ path: string; name: string }> {
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId(testId).click()]);
  const path = test.info().outputPath(file);
  await download.saveAs(path);
  return { path, name: download.suggestedFilename() };
}

/** Width and height stored in a PNG or JPEG file's header. */
export function imageSize(bytes: Uint8Array): { width: number; height: number } {
  if (bytes[0] === 0x89) {
    const v = new DataView(bytes.buffer, bytes.byteOffset);
    return { width: v.getUint32(16), height: v.getUint32(20) };
  }
  for (let i = 2; i + 9 < bytes.length; ) {
    if (bytes[i] !== 0xff) throw new Error("Not a JPEG");
    const marker = bytes[i + 1];
    const length = (bytes[i + 2] << 8) | bytes[i + 3];
    if (marker >= 0xc0 && marker <= 0xc3) return { height: (bytes[i + 5] << 8) | bytes[i + 6], width: (bytes[i + 7] << 8) | bytes[i + 8] };
    i += 2 + length;
  }
  throw new Error("No JPEG frame header");
}

/** Decode an image in the browser and read the RGBA value of pixels. */
export async function pixels(page: Page, bytes: Uint8Array, points: [number, number][]): Promise<number[][]> {
  return page.evaluate(
    async ({ data, points }) => {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(data)]));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      return points.map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data));
    },
    { data: Array.from(bytes), points },
  );
}

/** True when two colours are within `tolerance` per channel (lossy formats). */
export function near(actual: number[], expected: number[], tolerance = 40): boolean {
  return expected.every((v, i) => Math.abs(actual[i] - v) <= tolerance);
}

/** Prints the page as the browser would (print CSS, @page size) and returns page sizes in points and page texts. */
export async function printToPdf(page: Page): Promise<{ sizes: number[][]; texts: string[] }> {
  const bytes = new Uint8Array(await page.pdf({ preferCSSPageSize: true, printBackground: true }));
  const { PDFDocument } = await import("pdf-lib");
  const doc = await PDFDocument.load(bytes);
  const sizes = doc.getPages().map((p) => {
    const { width, height } = p.getSize();
    return [Math.round(width), Math.round(height)];
  });
  const { pageTexts } = await readPdfBytes(bytes);
  // Some system fonts map Cyrillic "к" to the look-alike "ĸ" in the PDF text layer; the printed glyph is right.
  return { sizes, texts: pageTexts.map((t) => t.replace(/\s+/g, " ").replace(/ĸ/g, "к")) };
}
