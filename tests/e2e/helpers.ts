import { readFile } from "node:fs/promises";
import { expect, test, type Page, type Request } from "@playwright/test";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export const fixture = (name: string) => `tests/fixtures/${name}`;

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
export async function downloadResult(page: Page, file: string): Promise<{ path: string; name: string }> {
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("download-link").click()]);
  const path = test.info().outputPath(file);
  await download.saveAs(path);
  return { path, name: download.suggestedFilename() };
}
