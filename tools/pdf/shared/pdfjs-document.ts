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
import { extractLayoutPage, type ExtractedPage } from "@/tools/pdf/convert/layout-extract";
import { pageText, type TextRun } from "@/tools/pdf/convert/text";

export interface Thumbnail {
  url: string;
  /** Rendered size at the page's own /Rotate (CSS pixels before scaling). */
  width: number;
  height: number;
  /** Size of the page as shown, in points. */
  widthPt?: number;
  heightPt?: number;
}

/** A piece of page text and its box as shares (0–1) of the shown page, from the top-left. */
export interface PageTextItem {
  str: string;
  hasEOL?: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  vertical?: boolean;
  /** Where each character starts, as shares of the piece's width (characters + 1 entries, 0 to 1). */
  offsets?: number[];
  /** Horizontal padding per side for a redaction box, as a share of the page width. */
  padX?: number;
}

/** Relative character widths for `str` in a generic CSS family, scaled to shares 0–1 (kerning ignored). */
function charOffsets(str: string, family: string): number[] | undefined {
  const chars = Array.from(str);
  if (chars.length < 2 || typeof document === "undefined") return undefined;
  const ctx = (charOffsets.ctx ??= document.createElement("canvas").getContext("2d"));
  if (!ctx) return undefined;
  ctx.font = `100px ${/^[\w-]+$/.test(family) ? family : "sans-serif"}`;
  const widths = chars.map((c) => Math.max(ctx.measureText(c).width, 1));
  const total = widths.reduce((a, b) => a + b, 0);
  const out = [0];
  for (const w of widths) out.push(out[out.length - 1] + w / total);
  out[out.length - 1] = 1;
  return out;
}
charOffsets.ctx = undefined as CanvasRenderingContext2D | null | undefined;

export interface PageImage extends RenderPlan {
  blob: Blob;
  /** The shown page size in points (after /Rotate), before rounding to pixels. */
  widthPt?: number;
  heightPt?: number;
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
      const { base, viewport } = await this.draw(index, canvas, (w, h) => {
        const scale = (size * dpr) / Math.max(w, h);
        return { scale, width: Math.max(1, Math.floor(w * scale)), height: Math.max(1, Math.floor(h * scale)) };
      });
      if (this.destroyed) return null;
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
      if (!blob || this.destroyed) return null;
      const url = URL.createObjectURL(blob);
      this.urls.add(url);
      return { url, width: viewport.width / dpr, height: viewport.height / dpr, widthPt: base.width, heightPt: base.height };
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
  renderImage(index: number, dpi: number, type: "image/png" | "image/jpeg", paint?: (ctx: CanvasRenderingContext2D, width: number, height: number) => void): Promise<PageImage | null> {
    return this.enqueue(async () => {
      const canvas = document.createElement("canvas");
      let plan: RenderPlan | undefined;
      try {
        const { base } = await this.draw(index, canvas, (w, h) => (plan = planRender(w, h, dpi)));
        // Drawn over the rendered page before encoding (Redact PDF paints its boxes here).
        if (paint) paint(canvas.getContext("2d", { alpha: false })!, canvas.width, canvas.height);
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, type === "image/jpeg" ? 0.92 : undefined));
        if (!blob) throw new Error(`${type} encoding failed`);
        return { ...plan!, blob, widthPt: base.width, heightPt: base.height };
      } finally {
        // Release the pixel buffer right away; full-page canvases are large.
        canvas.width = canvas.height = 0;
      }
    });
  }

  /**
   * Page `index` (0-based) rendered at `dpi` for a slide. With `text` false, horizontal text (what
   * the layout reads) isn't drawn: where it would have been and its colour are returned instead,
   * in points from the top left. Rotated text is drawn as usual. With `encode` false only the
   * glyphs are returned. Returns null once destroyed.
   */
  renderSlide(index: number, dpi: number, o: { text: boolean; encode: boolean }): Promise<{ blob: Blob | null; glyphs: { x: number; y: number; color: string }[]; widthPt: number; heightPt: number } | null> {
    return this.enqueue(async () => {
      const canvas = document.createElement("canvas");
      const glyphs: { x: number; y: number; color: string }[] = [];
      let plan: RenderPlan | undefined;
      try {
        const ctx = canvas.getContext("2d", { alpha: false });
        if (!ctx) throw new Error("canvas 2d context unavailable");
        const fill = ctx.fillText.bind(ctx);
        const stroke = ctx.strokeText.bind(ctx);
        const colour = (style: unknown) => {
          if (typeof style !== "string") return "";
          const m = /^#([0-9a-f]{6})$/i.exec(style) ?? /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(style);
          if (!m) return "";
          return m.length === 2 ? m[1]!.toUpperCase() : [m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, "0")).join("").toUpperCase();
        };
        const intercept = (draw: typeof fill, style: () => unknown) => (text: string, x: number, y: number, maxWidth?: number) => {
          const m = ctx.getTransform();
          // Horizontal left-to-right text in device space, as the layout reads it.
          const horizontal = m.a > 0 && Math.abs(m.b) <= m.a * 0.18;
          if (horizontal && plan) {
            const k = plan.scale;
            glyphs.push({ x: (m.a * x + m.c * y + m.e) / k, y: (m.b * x + m.d * y + m.f) / k, color: colour(style()) });
            if (!o.text) return;
          }
          if (maxWidth === undefined) draw(text, x, y);
          else draw(text, x, y, maxWidth);
        };
        ctx.fillText = intercept(fill, () => ctx.fillStyle);
        ctx.strokeText = intercept(stroke, () => ctx.strokeStyle);
        const { base } = await this.draw(index, canvas, (w, h) => (plan = planRender(w, h, o.encode ? dpi : Math.min(dpi, 36))));
        if (this.destroyed) return null;
        const blob = o.encode ? await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88)) : null;
        return { blob, glyphs, widthPt: base.width, heightPt: base.height };
      } finally {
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

  /**
   * Text pieces of page `index` (0-based), each with its box as shares of the shown page (after
   * /Rotate) from the top-left, for search-and-redact. Boxes are generous: from a quarter of the
   * font size below the baseline to a full font size above it.
   */
  textItems(index: number): Promise<PageTextItem[] | null> {
    return this.enqueue(async () => {
      const page = await this.doc.getPage(index + 1);
      try {
        const viewport = page.getViewport({ scale: 1 });
        const content = await page.getTextContent();
        const out: PageTextItem[] = [];
        for (const it of content.items) {
          if (!("str" in it)) continue;
          const [a, b, c, d, e, f] = it.transform as number[];
          const lx = Math.hypot(a, b) || 1;
          const ly = Math.hypot(c, d) || 1;
          const ux = [a / lx, b / lx];
          const uy = [c / ly, d / ly];
          const size = it.height || ly;
          const up = [uy[0] * size, uy[1] * size];
          const down = [uy[0] * size * 0.25, uy[1] * size * 0.25];
          const run = [ux[0] * it.width, ux[1] * it.width];
          const corners = [
            [e - down[0], f - down[1]],
            [e - down[0] + run[0], f - down[1] + run[1]],
            [e + up[0], f + up[1]],
            [e + up[0] + run[0], f + up[1] + run[1]],
          ].map(([x, y]) => viewport.convertToViewportPoint(x, y) as [number, number]);
          const xs = corners.map((p) => p[0]);
          const ys = corners.map((p) => p[1]);
          const [dx, dy] = viewport.convertToViewportPoint(e + run[0], f + run[1]).map((v, i) => v - viewport.convertToViewportPoint(e, f)[i]);
          out.push({
            str: it.str,
            hasEOL: it.hasEOL,
            x: Math.min(...xs) / viewport.width,
            y: Math.min(...ys) / viewport.height,
            w: (Math.max(...xs) - Math.min(...xs)) / viewport.width,
            h: (Math.max(...ys) - Math.min(...ys)) / viewport.height,
            vertical: Math.abs(dy) > Math.abs(dx),
            offsets: charOffsets(it.str, content.styles[it.fontName]?.fontFamily ?? "sans-serif"),
            padX: (size * 0.12) / viewport.width,
          });
        }
        return out;
      } finally {
        page.cleanup();
      }
    });
  }

  /**
   * Text pieces, picture boxes and small shapes of page `index` (0-based), for layout
   * reconstruction. With `pictures`, also the decoded pictures at least 16 pt on each side, except
   * a full-page one under text; the canvases are the caller's to free.
   */
  layoutPage(index: number, pictures = false): Promise<(ExtractedPage & { canvases: Map<string, HTMLCanvasElement> }) | null> {
    return this.enqueue(async () => {
      const { OPS } = await import("pdfjs-dist");
      const page = await this.doc.getPage(index + 1);
      try {
        const r = await extractLayoutPage(page, OPS);
        const canvases = new Map<string, HTMLCanvasElement>();
        if (pictures) {
          const { width, height, runs, images } = r.layout;
          const hasText = runs.some((x) => x.str.trim());
          const ops = await page.getOperatorList();
          for (const im of images) {
            if (im.w < 16 || im.h < 16 || (hasText && im.w * im.h >= width * height * 0.8)) continue;
            const o = r.objects.get(im.key);
            if (!o) continue;
            const data = o.id ? await objectOf(o.id.startsWith("g_") ? page.commonObjs : page.objs, o.id) : ops.argsArray[o.op]?.[0];
            const canvas = imageCanvas(data);
            if (canvas) canvases.set(im.key, canvas);
          }
        }
        return { ...r, canvases };
      } finally {
        page.cleanup();
      }
    });
  }

  /** Title and author from the document information. */
  info(): Promise<{ title?: string; author?: string } | null> {
    return this.enqueue(async () => {
      const meta = await this.doc.getMetadata().catch(() => null);
      const info = (meta?.info ?? {}) as { Title?: unknown; Author?: unknown };
      const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
      return { title: str(info.Title), author: str(info.Author) };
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
