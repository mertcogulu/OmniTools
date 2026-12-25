/**
 * A PDF opened locally with PDF.js 6.5 (Apache-2.0), Mozilla's PDF renderer:
 * page thumbnails for the page tools, full-resolution page images for PDF to
 * PNG and PDF to JPG, and text for PDF to text.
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

/** An image drawn on a page, decoded by PDF.js, on a canvas the caller must free. */
export interface EmbeddedImage {
  /** PDF.js object id, or `inline-<op>` for inline images; unique within a page. */
  key: string;
  width: number;
  height: number;
  canvas: HTMLCanvasElement;
}

const MAX_IMAGE_PIXELS = 50_000_000;

/** Image data as PDF.js hands it to its canvas code: an ImageBitmap, or raw pixels with a kind. */
function imageCanvas(data: unknown): HTMLCanvasElement | null {
  const d = data as { width?: number; height?: number; bitmap?: ImageBitmap; data?: Uint8Array | Uint8ClampedArray; kind?: number } | null;
  if (!d || !d.width || !d.height || d.width * d.height > MAX_IMAGE_PIXELS) return null;
  const { width, height } = d;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  if (d.bitmap) {
    ctx.drawImage(d.bitmap, 0, 0);
    return canvas;
  }
  const src = d.data;
  if (!src) return null;
  const out = ctx.createImageData(width, height);
  const dst = out.data;
  if (d.kind === 3 && src.length >= width * height * 4) dst.set(src.subarray(0, width * height * 4));
  else if (d.kind === 2 && src.length >= width * height * 3) {
    for (let i = 0, j = 0; j < dst.length; i += 3, j += 4) {
      dst[j] = src[i]!;
      dst[j + 1] = src[i + 1]!;
      dst[j + 2] = src[i + 2]!;
      dst[j + 3] = 255;
    }
  } else if (d.kind === 1) {
    // 1 bit per pixel, rows padded to whole bytes; a set bit is white (as PDF.js draws it).
    const rowBytes = (width + 7) >> 3;
    if (src.length < rowBytes * height) return null;
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const v = src[y * rowBytes + (x >> 3)]! & (128 >> (x & 7)) ? 255 : 0;
        const j = (y * width + x) * 4;
        dst[j] = dst[j + 1] = dst[j + 2] = v;
        dst[j + 3] = 255;
      }
  } else return null;
  ctx.putImageData(out, 0, 0);
  return canvas;
}

/** Waits for a PDF.js object (images arrive from the worker on their own), giving up after `ms`. */
function objectOf(objs: { get(id: string, cb: (data: unknown) => void, err?: (e: unknown) => void): unknown }, id: string, ms = 10_000): Promise<unknown> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    const done = (v: unknown) => {
      clearTimeout(timer);
      resolve(v);
    };
    try {
      objs.get(id, done, () => done(null));
    } catch {
      done(null);
    }
  });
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
    return this.renderImage(index, dpi, "image/png");
  }

  /**
   * Render page `index` (0-based) as a PNG or a JPEG (quality 0.92, on white) at `dpi`, scaled down
   * only if the browser couldn't allocate the canvas (see planRender).
   */
  renderImage(index: number, dpi: number, type: "image/png" | "image/jpeg"): Promise<PageImage | null> {
    return this.enqueue(async () => {
      const canvas = document.createElement("canvas");
      let plan: RenderPlan | undefined;
      try {
        await this.draw(index, canvas, (w, h) => (plan = planRender(w, h, dpi)));
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, type === "image/jpeg" ? 0.92 : undefined));
        if (!blob) throw new Error(`${type} encoding failed`);
        return { ...plan!, blob };
      } finally {
        // Release the pixel buffer right away; full-page canvases are large.
        canvas.width = canvas.height = 0;
      }
    });
  }

  /**
   * Page `index` (0-based) drawn on white so its longer side is `size` pixels. The caller owns the
   * canvas and should free it (width = height = 0) when done.
   */
  canvas(index: number, size: number): Promise<HTMLCanvasElement | null> {
    return this.enqueue(async () => {
      const canvas = document.createElement("canvas");
      await this.draw(index, canvas, (w, h) => {
        const scale = size / Math.max(w, h);
        return { scale, width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
      });
      return canvas;
    });
  }

  /**
   * Images drawn on page `index` (0-based), each once, decoded by PDF.js at their own pixel size
   * (soft masks applied as transparency). Images PDF.js can't hand over are skipped.
   */
  images(index: number): Promise<EmbeddedImage[] | null> {
    return this.enqueue(async () => {
      const { OPS } = await import("pdfjs-dist");
      const page = await this.doc.getPage(index + 1);
      try {
        const ops = await page.getOperatorList();
        const out: EmbeddedImage[] = [];
        const seen = new Set<string>();
        for (let i = 0; i < ops.fnArray.length; i++) {
          const fn = ops.fnArray[i];
          let data: unknown;
          let key: string;
          if (fn === OPS.paintImageXObject || fn === OPS.paintImageXObjectRepeat) {
            key = String(ops.argsArray[i]?.[0]);
            if (seen.has(key)) continue;
            seen.add(key);
            data = await objectOf(key.startsWith("g_") ? page.commonObjs : page.objs, key);
          } else if (fn === OPS.paintInlineImageXObject) {
            key = `inline-${i}`;
            data = ops.argsArray[i]?.[0];
          } else continue;
          const canvas = imageCanvas(data);
          if (canvas) out.push({ key, width: canvas.width, height: canvas.height, canvas });
        }
        return out;
      } finally {
        page.cleanup();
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
