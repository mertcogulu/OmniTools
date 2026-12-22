/**
 * Images to PDF engine (JPG to PDF, PNG to PDF).
 *
 * Pure, environment-agnostic logic (Web Worker, main-thread fallback, Node
 * tests). Library: pdf-lib 1.17.1 (MIT). JPEGs are embedded as they are
 * (no recompression, no quality loss); PNGs are embedded losslessly, with
 * transparency kept as a soft mask. One image becomes one page.
 *
 * pdf-lib ignores EXIF orientation, so each image is drawn with its own
 * transformation matrix: a phone photo stored sideways appears upright, as
 * it does in a photo viewer.
 */
import { concatTransformationMatrix, drawObject, PDFDocument, popGraphicsState, pushGraphicsState, type PDFImage } from "pdf-lib";
import type { FileKind } from "@/lib/registry/types";
import { ToolError, throwIfAborted } from "@/lib/validation/errors";
import { detectFileKind } from "@/lib/validation/signatures";
import { MAX_PNG_PIXELS, readImageInfo, swapsAxes, type ImageInfo, type Orientation } from "./image-info";

export type PageSize = "fit" | "a4" | "letter";
export type PageOrientation = "auto" | "portrait" | "landscape";
export type Margin = "none" | "small" | "large";

export interface LayoutOptions {
  pageSize: PageSize;
  orientation: PageOrientation;
  margin: Margin;
}

export const DEFAULT_LAYOUT: LayoutOptions = { pageSize: "a4", orientation: "auto", margin: "none" };

/** Portrait page sizes in points (1/72 inch). */
export const PAGE_SIZES: Record<Exclude<PageSize, "fit">, [number, number]> = {
  a4: [595.28, 841.89],
  letter: [612, 792],
};

/** Margins in points: none, 10 mm, 20 mm. */
export const MARGINS: Record<Margin, number> = { none: 0, small: 28.35, large: 56.69 };

/**
 * Natural size of a pixel in points. Most images carry no reliable DPI, so
 * they are treated as 96 DPI, the size they appear on screen at 100 % zoom.
 */
export const POINTS_PER_PIXEL = 0.75;

export interface ImageSource {
  /** Display name; used only for error reporting, never written to output. */
  name: string;
  bytes: Uint8Array;
}

export interface ImagesToPdfOptions extends Partial<LayoutOptions> {
  /** Kinds this tool accepts (JPG to PDF: jpeg; PNG to PDF: png). */
  accept: readonly ("jpeg" | "png")[];
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

export interface ImagesToPdfResult {
  bytes: Uint8Array;
  pageCount: number;
}

export interface Placement {
  pageWidth: number;
  pageHeight: number;
  /** Rectangle the upright image occupies on the page. */
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Where an image of `displayWidth × displayHeight` pixels (already upright)
 * goes on its page. Images are scaled down to fit the area inside the margins
 * and centred; they are never enlarged beyond their natural size.
 */
export function placeImage(displayWidth: number, displayHeight: number, layout: LayoutOptions): Placement {
  const m = MARGINS[layout.margin];
  const naturalW = displayWidth * POINTS_PER_PIXEL;
  const naturalH = displayHeight * POINTS_PER_PIXEL;
  if (layout.pageSize === "fit") {
    return { pageWidth: naturalW + 2 * m, pageHeight: naturalH + 2 * m, x: m, y: m, width: naturalW, height: naturalH };
  }
  const [short, long] = PAGE_SIZES[layout.pageSize];
  const landscape = layout.orientation === "landscape" || (layout.orientation === "auto" && displayWidth > displayHeight);
  const pageWidth = landscape ? long : short;
  const pageHeight = landscape ? short : long;
  const boxW = pageWidth - 2 * m;
  const boxH = pageHeight - 2 * m;
  const scale = Math.min(boxW / naturalW, boxH / naturalH, 1);
  const width = naturalW * scale;
  const height = naturalH * scale;
  return { pageWidth, pageHeight, x: (pageWidth - width) / 2, y: (pageHeight - height) / 2, width, height };
}

/**
 * Matrix [a b c d e f] that draws a stored image (PDF unit square, row 0 at
 * the top) upright into the rectangle (x, y, width, height) for an EXIF
 * orientation. Derived per orientation from where the stored top-left corner
 * must end up; see tests/unit/images-to-pdf.engine.test.ts.
 */
export function orientationMatrix(orientation: Orientation, x: number, y: number, width: number, height: number): [number, number, number, number, number, number] {
  // Unit-square mapping (u, v) → (X, Y) in the upright rectangle, normalized.
  const unit: Record<Orientation, [number, number, number, number, number, number]> = {
    1: [1, 0, 0, 1, 0, 0],
    2: [-1, 0, 0, 1, 1, 0], // mirrored horizontally
    3: [-1, 0, 0, -1, 1, 1], // rotated 180°
    4: [1, 0, 0, -1, 0, 1], // mirrored vertically
    5: [0, -1, -1, 0, 1, 1], // transposed
    6: [0, -1, 1, 0, 0, 1], // rotate 90° clockwise to view
    7: [0, 1, 1, 0, 0, 0], // transversed
    8: [0, 1, -1, 0, 1, 0], // rotate 90° counter-clockwise to view
  };
  const [a, b, c, d, e, f] = unit[orientation];
  return [a * width, b * height, c * width, d * height, e * width + x, f * height + y];
}

/** Identify, size-check and describe one input image. */
export function describeImage(bytes: Uint8Array, accept: readonly FileKind[], fileIndex = 0): ImageInfo {
  if (bytes.byteLength === 0) throw new ToolError("empty_file", { fileIndex });
  const kind = detectFileKind(bytes);
  if (!kind || !accept.includes(kind)) throw new ToolError("wrong_format", { fileIndex });
  let info: ImageInfo | null;
  try {
    info = readImageInfo(bytes, kind);
  } catch (err) {
    throw new ToolError("corrupt_image", { fileIndex, detail: err instanceof Error ? err.message : String(err) });
  }
  if (!info) throw new ToolError("corrupt_image", { fileIndex, detail: "truncated header" });
  if (info.kind === "png" && info.width * info.height > MAX_PNG_PIXELS) throw new ToolError("image_too_large", { fileIndex });
  return info;
}

/** Convert images to one PDF, one page per image, in the given order. */
export async function imagesToPdf(sources: readonly ImageSource[], options: ImagesToPdfOptions): Promise<ImagesToPdfResult> {
  const { signal, onProgress, accept } = options;
  const layout: LayoutOptions = {
    pageSize: options.pageSize ?? DEFAULT_LAYOUT.pageSize,
    orientation: options.orientation ?? DEFAULT_LAYOUT.orientation,
    margin: options.margin ?? DEFAULT_LAYOUT.margin,
  };
  if (sources.length < 1) throw new ToolError("too_few_files");

  const total = sources.length + 1;
  const pdf = await PDFDocument.create({ updateMetadata: false });
  onProgress?.(0, total);

  for (let i = 0; i < sources.length; i++) {
    throwIfAborted(signal);
    const { bytes } = sources[i];
    const info = describeImage(bytes, accept, i);
    let image: PDFImage;
    try {
      image = info.kind === "jpeg" ? await pdf.embedJpg(bytes) : await pdf.embedPng(bytes);
    } catch (err) {
      if (err instanceof RangeError) throw ToolError.from(err);
      throw new ToolError("corrupt_image", { fileIndex: i, detail: err instanceof Error ? err.message : String(err) });
    }
    const swap = swapsAxes(info.orientation);
    const displayW = swap ? image.height : image.width;
    const displayH = swap ? image.width : image.height;
    const place = placeImage(displayW, displayH, layout);
    const page = pdf.addPage([place.pageWidth, place.pageHeight]);
    const name = page.node.newXObject("Image", image.ref);
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(...orientationMatrix(info.orientation, place.x, place.y, place.width, place.height)),
      drawObject(name),
      popGraphicsState(),
    );
    onProgress?.(i + 1, total);
  }

  throwIfAborted(signal);
  const now = new Date();
  pdf.setProducer("Tulyra Images to PDF (pdf-lib)");
  pdf.setCreator("Tulyra");
  pdf.setCreationDate(now);
  pdf.setModificationDate(now);

  let bytes: Uint8Array;
  try {
    bytes = await pdf.save({ useObjectStreams: true });
  } catch (err) {
    throw ToolError.from(err);
  }
  throwIfAborted(signal);
  onProgress?.(total, total);
  return { bytes, pageCount: pdf.getPageCount() };
}
