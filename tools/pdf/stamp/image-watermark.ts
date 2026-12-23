/**
 * Add an image watermark (a logo, a stamp, a signature scan) to PDF pages
 * (unit-tested). Pure and environment-agnostic; library: pdf-lib 1.17.1
 * (MIT). JPEGs are embedded as they are and PNGs losslessly with their
 * transparency; the image is stored once and reused on every page. Other
 * formats are turned into PNG in the browser before they get here.
 *
 * As with the text watermark (D-075) the image is drawn over the content with
 * its own opacity, and placed on the page as shown (crop box, /Rotate).
 */
import type { PDFDocument, PDFImage } from "pdf-lib";
import { degrees } from "pdf-lib";
import { ToolError, throwIfAborted } from "@/lib/validation/errors";
import { loadPdf } from "@/tools/pdf/shared/pdf-load";
import { cropBox, shownSize, toUserSpace } from "./page-numbers";
import { rotatedBounds, tileCentres } from "./text-watermark";

export type Anchor = "top-left" | "top-center" | "top-right" | "middle-left" | "center" | "middle-right" | "bottom-left" | "bottom-center" | "bottom-right";
export const ANCHORS: Anchor[] = ["top-left", "top-center", "top-right", "middle-left", "center", "middle-right", "bottom-left", "bottom-center", "bottom-right"];

export interface ImageWatermarkOptions {
  /** One position, or repeated across the page. */
  layout: "single" | "tile";
  anchor: Anchor;
  /** Width of the image as a share of the page width (0.05–1); never taller than the page allows. */
  scale: number;
  /** Counter-clockwise degrees, as seen on the page. */
  angle: number;
  /** 0–1. */
  opacity: number;
  /** Distance from the page edge in points, for positions at an edge. */
  margin: number;
  /** 0-based page indices; null for every page. */
  pages: number[] | null;
}

export const DEFAULT_IMAGE_WATERMARK: ImageWatermarkOptions = { layout: "single", anchor: "center", scale: 0.5, angle: 0, opacity: 0.3, margin: 28, pages: null };

export interface WatermarkImage {
  bytes: Uint8Array;
  kind: "png" | "jpeg";
}

/**
 * Size of the image on a shown page: `scale` of the page width, reduced if
 * the turned image would not fit inside the margins.
 */
export function imageSize(img: { width: number; height: number }, page: { width: number; height: number }, scale: number, angle: number, margin: number) {
  const s = Math.min(1, Math.max(0.05, scale));
  let w = page.width * s;
  let h = (w * img.height) / img.width;
  const b = rotatedBounds(w, h, angle);
  const room = { width: Math.max(1, page.width - 2 * margin), height: Math.max(1, page.height - 2 * margin) };
  const shrink = Math.min(1, room.width / b.width, room.height / b.height);
  w *= shrink;
  h *= shrink;
  return { width: w, height: h };
}

/** Centre of the turned image's bounding box for an anchor, on a shown page. */
export function anchorCentre(anchor: Anchor, page: { width: number; height: number }, bounds: { width: number; height: number }, margin: number) {
  const [v, h] = anchor === "center" ? ["middle", "center"] : anchor.split("-");
  const x = h === "left" ? margin + bounds.width / 2 : h === "right" ? page.width - margin - bounds.width / 2 : page.width / 2;
  const y = v === "bottom" ? margin + bounds.height / 2 : v === "top" ? page.height - margin - bounds.height / 2 : page.height / 2;
  return { x, y };
}

export interface ImageWatermarkResult {
  bytes: Uint8Array;
  pageCount: number;
  marked: number;
}

export async function addImageWatermark(bytes: Uint8Array, image: WatermarkImage, o: ImageWatermarkOptions, signal?: AbortSignal): Promise<ImageWatermarkResult> {
  const doc = await loadPdf(bytes);
  return imageWatermarkDocument(doc, image, o, signal);
}

export async function imageWatermarkDocument(doc: PDFDocument, image: WatermarkImage, o: ImageWatermarkOptions, signal?: AbortSignal): Promise<ImageWatermarkResult> {
  const pages = doc.getPages();
  const targets = o.pages ?? pages.map((_, i) => i);
  if (!targets.length || targets.some((i) => !Number.isInteger(i) || i < 0 || i >= pages.length)) throw new ToolError("invalid_pages");
  let embedded: PDFImage;
  try {
    embedded = image.kind === "jpeg" ? await doc.embedJpg(image.bytes) : await doc.embedPng(image.bytes);
  } catch (err) {
    if (err instanceof RangeError) throw ToolError.from(err);
    throw new ToolError("corrupt_image", { detail: err instanceof Error ? err.message : String(err) });
  }
  const opacity = Math.min(1, Math.max(0.05, o.opacity));
  const rad = (o.angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  for (const [n, i] of targets.entries()) {
    if (n % 25 === 0) throwIfAborted(signal);
    const page = pages[i]!;
    const box = cropBox(page);
    const rotation = page.getRotation().angle;
    const shown = shownSize(box, rotation);
    const tile = o.layout === "tile";
    const size = imageSize(embedded, shown, tile ? Math.min(o.scale, 0.5) : o.scale, o.angle, tile ? 0 : o.margin);
    const bounds = rotatedBounds(size.width, size.height, o.angle);
    const centres = tile ? tileCentres(shown, bounds) : [anchorCentre(o.anchor, shown, bounds, o.margin)];
    for (const c of centres) {
      // The image's lower-left corner, turned about the centre.
      const dx = c.x - (size.width / 2) * cos + (size.height / 2) * sin;
      const dy = c.y - (size.width / 2) * sin - (size.height / 2) * cos;
      const p = toUserSpace(box, rotation, dx, dy);
      page.drawImage(embedded, { x: p.x, y: p.y, width: size.width, height: size.height, opacity, rotate: degrees(p.angle + o.angle) });
    }
  }
  throwIfAborted(signal);
  const out = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
  return { bytes: out, pageCount: pages.length, marked: targets.length };
}
