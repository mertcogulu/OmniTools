/**
 * A PDF opened locally with PDF.js 6.5 (Apache-2.0), Mozilla's PDF renderer:
 * page thumbnails for the page tools, full-resolution page images for PDF to
 * PNG, and text for PDF to text.
 *
 * Parsing runs in PDF.js's own Web Worker; drawing uses reusable canvases on
 * the main thread. Thumbnails are kept as small JPEG object URLs so hundreds
 * of pages don't hold hundreds of canvases in memory. Calls run one at a time.
 *
 * Privacy/offline: PDF.js gets the document bytes directly. The only URLs it
 * is given are this site's own copies of its CMaps and standard fonts
 * (public/vendor/pdfjs, D-015), fetched only for documents that need them and
 * only from this origin (CSP connect-src 'self'). No wasm is used.
 */
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFWorker } from "pdfjs-dist";
import { planRender, type RenderPlan } from "@/tools/pdf/convert/render-scale";
import { pageText, type TextRun } from "@/tools/pdf/convert/text";

export interface Thumbnail {
  url: string;
  /** Rendered size at the page's own /Rotate (CSS pixels before scaling). */
  width: number;
  height: number;
}

export interface PageImage extends RenderPlan {
  blob: Blob;
}

const assetUrl = (path: string) => new URL(`/vendor/pdfjs/${path}`, globalThis.location?.href).href;

export class PdfJsDocument {
  private queue: Promise<unknown> = Promise.resolve();
  private destroyed = false;
  private thumbCanvas: HTMLCanvasElement | null = null;
  private readonly urls = new Set<string>();

  private constructor(
    private readonly doc: PDFDocumentProxy,
    private readonly task: PDFDocumentLoadingTask,
    private readonly pdfWorker: PDFWorker,
  ) {}

  /** Open a document. `data` is copied; the caller keeps its buffer. */
  static async open(data: ArrayBuffer): Promise<PdfJsDocument> {
    const pdfjs = await import("pdfjs-dist");
    const port = new Worker(new URL("./pdfjs.worker.ts", import.meta.url), { type: "module", name: "pdfjs" });
    const pdfWorker = pdfjs.PDFWorker.create({ port });
    const task = pdfjs.getDocument({
      data: new Uint8Array(data.slice(0)),
      worker: pdfWorker,
      useWasm: false,
      enableXfa: false,
      cMapUrl: assetUrl("cmaps/"),
      cMapPacked: true,
      standardFontDataUrl: assetUrl("standard_fonts/"),
      verbosity: 0,
    });
    try {
      return new PdfJsDocument(await task.promise, task, pdfWorker);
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

  /** Run `fn` after every earlier call has settled; null once destroyed. */
  private enqueue<T>(fn: () => Promise<T | null>): Promise<T | null> {
    const run = () => (this.destroyed ? Promise.resolve(null) : fn());
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }

  /** Draw page `index` (0-based) on `canvas` at `scale`, on white. */
  private async draw(index: number, canvas: HTMLCanvasElement, plan: (w: number, h: number) => { scale: number; width: number; height: number }) {
    const page = await this.doc.getPage(index + 1);
    const base = page.getViewport({ scale: 1 });
    const { scale, width, height } = plan(base.width, base.height);
    const viewport = page.getViewport({ scale });
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("canvas 2d context unavailable");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    try {
      await page.render({ canvas, canvasContext: ctx, viewport, background: "#ffffff" }).promise;
    } finally {
      page.cleanup();
    }
    return { base, viewport };
  }

  /**
   * Render page `index` (0-based) so its longer side is `size` CSS pixels.
   * Returns null once destroyed.
   */
  render(index: number, size: number): Promise<Thumbnail | null> {
    return this.enqueue(async () => {
      const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
      const canvas = (this.thumbCanvas ??= document.createElement("canvas"));
      const { viewport } = await this.draw(index, canvas, (w, h) => {
        const scale = (size * dpr) / Math.max(w, h);
        return { scale, width: Math.max(1, Math.floor(w * scale)), height: Math.max(1, Math.floor(h * scale)) };
      });
      if (this.destroyed) return null;
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
      if (!blob || this.destroyed) return null;
      const url = URL.createObjectURL(blob);
      this.urls.add(url);
      return { url, width: viewport.width / dpr, height: viewport.height / dpr };
    });
  }

  /**
   * Render page `index` (0-based) as a PNG at `dpi`, scaled down only if the
   * browser couldn't allocate the canvas (see planRender).
   */
  renderPng(index: number, dpi: number): Promise<PageImage | null> {
    return this.enqueue(async () => {
      const canvas = document.createElement("canvas");
      let plan: RenderPlan | undefined;
      try {
        await this.draw(index, canvas, (w, h) => (plan = planRender(w, h, dpi)));
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
        if (!blob) throw new Error("PNG encoding failed");
        return { ...plan!, blob };
      } finally {
        // Release the pixel buffer right away; full-page canvases are large.
        canvas.width = canvas.height = 0;
      }
    });
  }

  /** Plain text of page `index` (0-based), lines joined with "\n". */
  text(index: number): Promise<string | null> {
    return this.enqueue(async () => {
      const page = await this.doc.getPage(index + 1);
      try {
        const content = await page.getTextContent();
        return pageText(content.items.filter((it): it is TextRun & typeof it => "str" in it));
      } finally {
        page.cleanup();
      }
    });
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const url of this.urls) URL.revokeObjectURL(url);
    this.urls.clear();
    if (this.thumbCanvas) {
      this.thumbCanvas.width = this.thumbCanvas.height = 0;
      this.thumbCanvas = null;
    }
    await this.task.destroy().catch(() => {});
    this.pdfWorker.destroy();
  }
}
