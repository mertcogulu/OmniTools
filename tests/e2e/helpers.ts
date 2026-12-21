import { readFile } from "node:fs/promises";
import type { Page, Request } from "@playwright/test";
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

export async function readPdf(path: string): Promise<{ pageCount: number; pageTexts: string[] }> {
  const data = new Uint8Array(await readFile(path));
  if (new TextDecoder().decode(data.slice(0, 5)) !== "%PDF-") throw new Error("Downloaded file is not a PDF");
  const task = getDocument({ data, verbosity: 0, disableFontFace: true });
  const doc = await task.promise;
  const pageTexts: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    pageTexts.push(content.items.map((it) => ("str" in it ? it.str : "")).join("").trim());
  }
  const pageCount = doc.numPages;
  await task.destroy();
  return { pageCount, pageTexts };
}
