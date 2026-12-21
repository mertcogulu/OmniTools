/**
 * Page thumbnails rendered locally with PDF.js 6.5 (Apache-2.0), Mozilla's PDF
 * renderer. Parsing runs in PDF.js's own Web Worker; drawing uses one reusable
 * canvas, and each thumbnail is kept as a small JPEG object URL so hundreds of
 * pages don't hold hundreds of canvases in memory.
 *
 * Privacy/offline: PDF.js is given the document bytes directly and no asset
 * URLs (fonts, CMaps, wasm), so it never makes a network request. Missing
 * standard fonts fall back to system fonts, which is fine for previews.
 */
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFWorker } from "pdfjs-dist";

export interface Thumbnail {
  url: string;
  /** Rendered size at the page's own /Rotate (CSS pixels before scaling). */
  width: number;
  height: number;
}

export class PdfThumbnailer {
  private queue: Promise<unknown> = Promise.resolve();
  private destroyed = false;
  private canvas: HTMLCanvasElement | null = null;
  private readonly urls = new Set<string>();

  private constructor(
    private readonly doc: PDFDocumentProxy,
    private readonly task: PDFDocumentLoadingTask,
    private readonly pdfWorker: PDFWorker,
  ) {}

  /** Open a document for previews. `data` is copied; the caller keeps its buffer. */
  static async open(data: ArrayBuffer): Promise<PdfThumbnailer> {
    const pdfjs = await import("pdfjs-dist");
    const port = new Worker(new URL("./pdfjs.worker.ts", import.meta.url), { type: "module", name: "pdfjs" });
    const pdfWorker = pdfjs.PDFWorker.create({ port });
    const task = pdfjs.getDocument({
      data: new Uint8Array(data.slice(0)),
      worker: pdfWorker,
      useWasm: false,
      enableXfa: false,
      verbosity: 0,
    });
    try {
      return new PdfThumbnailer(await task.promise, task, pdfWorker);
    } catch (err) {
      await task.destroy().catch(() => {});
      pdfWorker.destroy();
      port.terminate();
      throw err;
    }
  }

  get pageCount(): number {
    return this.doc.numPages;
  }

  /**
   * Render page `index` (0-based) so its longer side is `size` CSS pixels.
   * Calls run one at a time; returns null once destroyed.
   */
  render(index: number, size: number): Promise<Thumbnail | null> {
    const run = async (): Promise<Thumbnail | null> => {
      if (this.destroyed) return null;
      const page = await this.doc.getPage(index + 1);
      const base = page.getViewport({ scale: 1 });
      const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
      const scale = (size * dpr) / Math.max(base.width, base.height);
      const viewport = page.getViewport({ scale });
      const canvas = (this.canvas ??= document.createElement("canvas"));
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) return null;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport, background: "#ffffff" }).promise;
      page.cleanup();
      if (this.destroyed) return null;
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
      if (!blob || this.destroyed) return null;
      const url = URL.createObjectURL(blob);
      this.urls.add(url);
      return { url, width: viewport.width / dpr, height: viewport.height / dpr };
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const url of this.urls) URL.revokeObjectURL(url);
    this.urls.clear();
    if (this.canvas) {
      this.canvas.width = this.canvas.height = 0;
      this.canvas = null;
    }
    await this.task.destroy().catch(() => {});
    this.pdfWorker.destroy();
  }
}
