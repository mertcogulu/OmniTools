/**
 * Decode → (crop) → (resize) → encode, with the browser's own image codecs.
 * Runs in the image worker (OffscreenCanvas) or, where workers can't draw,
 * on the main thread with the same code. Never touches the network.
 *
 * - Decoding applies EXIF orientation (createImageBitmap "from-image"), so
 *   phone photos are processed upright.
 * - Re-encoding writes only pixels: camera data and GPS location are not
 *   copied to the output.
 * - Downscaling halves the image in steps when shrinking by more than 2×,
 *   which avoids the aliasing a single large step causes in some browsers.
 */
import { ToolError } from "@/lib/validation/errors";
import { applyAdjustment, applyFilter, cornerRadius, framedSize, frameRects, orientMatrix, rotatedSize, type Adjustment, type PixelFilter, type Rotation } from "./filters";
import { fitsCanvas, MAX_INPUT_PIXELS, MIME, type OutputFormat, type Rect, type Size } from "./geometry";
import { encodeAvif } from "../avif/encode";
import { canDecode, decodeHeif, heifToolError } from "../heic/decode";
import { readHeif } from "../heic/heif";

export interface ImageJob {
  /** Encoded input file. */
  buffer: ArrayBuffer;
  mime: string;
  format: OutputFormat;
  /** 0–1 for JPEG and WebP. */
  quality?: number;
  /** Fill behind transparent pixels (JPEG has no transparency). CSS colour. */
  background?: string;
  /** Region of the upright image to keep. */
  crop?: Rect;
  /** Output size before rotating; defaults to the (cropped) image size. */
  size?: Size;
  /** Quarter turns clockwise, after cropping and resizing. */
  rotate?: Rotation;
  /** Mirror left–right / top–bottom (before rotating). */
  flipX?: boolean;
  flipY?: boolean;
  /** Colour change applied to the finished pixels. */
  filter?: PixelFilter;
  /** Slider edit (brightness, blur…) applied to the finished pixels. */
  adjust?: Adjustment;
  /** Where blur or pixelate apply, in pixels of the finished image; the whole image when absent. */
  areas?: Rect[];
  /** Round the corners: radius as a percentage of the shorter side (corners become transparent). */
  corners?: number;
  /** Add a solid frame around the image. */
  border?: { width: number; color: string };
}

export interface ImageResult {
  buffer: ArrayBuffer;
  width: number;
  height: number;
  mime: string;
}

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;
type Ctx = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

function makeCanvas(width: number, height: number): AnyCanvas {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function context(canvas: AnyCanvas): Ctx {
  const ctx = canvas.getContext("2d") as Ctx | null;
  if (!ctx) throw new ToolError("out_of_memory", { detail: "2d context unavailable" });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  return ctx;
}

async function encode(canvas: AnyCanvas, format: OutputFormat, quality?: number): Promise<Blob> {
  const type = MIME[format];
  // Browsers' canvases can't write AVIF: our own writer around the browser's AV1 encoder does.
  if (format === "avif") {
    const pixels = context(canvas).getImageData(0, 0, canvas.width, canvas.height);
    return new Blob([(await encodeAvif(pixels, quality ?? 0.65)) as Uint8Array<ArrayBuffer>], { type });
  }
  const blob =
    "convertToBlob" in canvas
      ? await canvas.convertToBlob({ type, quality })
      : await new Promise<Blob | null>((resolve) => (canvas as HTMLCanvasElement).toBlob(resolve, type, quality));
  // Browsers fall back to PNG for types they can't encode (e.g. WebP in old Safari).
  if (!blob || blob.type !== type) throw new ToolError("unsupported_output", { detail: `${type} → ${blob?.type}` });
  return blob;
}

/**
 * The upright picture. HEIC, which only some browsers decode as an image (Safari), is decoded
 * from its HEVC tiles with the browser's video decoder elsewhere.
 */
async function decodeImage(buffer: ArrayBuffer, mime: string): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(new Blob([buffer], { type: mime }), { imageOrientation: "from-image" });
  } catch (err) {
    if (mime !== MIME_HEIC) throw new ToolError("corrupt_image", { detail: String(err) });
  }
  const canvas = await decodeHeif(new Uint8Array(buffer), makeCanvas);
  try {
    return await createImageBitmap(canvas);
  } finally {
    canvas.width = canvas.height = 0;
  }
}

const MIME_HEIC = "image/heic";

/** Size of an image file after orientation, without keeping its pixels. */
export async function probeImage(buffer: ArrayBuffer, mime: string): Promise<Size> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([buffer], { type: mime }), { imageOrientation: "from-image" });
  } catch (err) {
    if (mime !== MIME_HEIC) throw new ToolError("corrupt_image", { detail: String(err) });
    // Read the size from the file, and find out now whether the photo can be decoded here.
    let size: Size;
    let hvcC: Uint8Array;
    try {
      const img = readHeif(new Uint8Array(buffer));
      size = { width: img.width, height: img.height };
      hvcC = img.color.hvcC;
    } catch (e) {
      throw heifToolError(e);
    }
    if (!(await canDecode(hvcC))) throw new ToolError("heic_unsupported");
    return size;
  }
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return size;
}

export async function processImage(job: ImageJob): Promise<ImageResult> {
  const bitmap = await decodeImage(job.buffer, job.mime);
  try {
    if (bitmap.width * bitmap.height > MAX_INPUT_PIXELS) throw new ToolError("image_too_large");
    const crop = job.crop ?? { x: 0, y: 0, width: bitmap.width, height: bitmap.height };
    const target = job.size ?? { width: crop.width, height: crop.height };
    const rotate = job.rotate ?? 0;
    const final = rotatedSize(target, rotate);
    if (!fitsCanvas(job.border ? framedSize(final, job.border.width) : final)) throw new ToolError("output_too_large");

    // Step down by halves while the remaining factor is above 2.
    let source: CanvasImageSource = bitmap;
    let sx = crop.x;
    let sy = crop.y;
    let sw = crop.width;
    let sh = crop.height;
    let step: AnyCanvas | null = null;
    while (sw / 2 >= target.width && sh / 2 >= target.height) {
      const w = Math.max(target.width, Math.round(sw / 2));
      const h = Math.max(target.height, Math.round(sh / 2));
      const next = makeCanvas(w, h);
      context(next).drawImage(source, sx, sy, sw, sh, 0, 0, w, h);
      if (step) step.width = step.height = 0;
      step = next;
      source = next;
      [sx, sy, sw, sh] = [0, 0, w, h];
    }

    const out = makeCanvas(final.width, final.height);
    const ctx = context(out);
    if (job.format === "jpeg" || job.background) {
      ctx.fillStyle = job.background ?? "#ffffff";
      ctx.fillRect(0, 0, final.width, final.height);
    }
    if (rotate || job.flipX || job.flipY) ctx.setTransform(...orientMatrix(target, rotate, !!job.flipX, !!job.flipY));
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, target.width, target.height);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (step) step.width = step.height = 0;
    if (job.filter || job.adjust) {
      const pixels = ctx.getImageData(0, 0, final.width, final.height);
      if (job.filter) applyFilter(pixels.data, job.filter);
      if (job.adjust) applyAdjustment(pixels, job.adjust, job.areas);
      ctx.putImageData(pixels, 0, 0);
    }

    if (job.corners) {
      const r = cornerRadius(final, job.corners);
      ctx.globalCompositeOperation = "destination-in";
      ctx.beginPath();
      roundedRect(ctx, final.width, final.height, r);
      ctx.fill();
      ctx.globalCompositeOperation = "source-over";
    }
    let result = out;
    if (job.border) {
      const framed = framedSize(final, job.border.width);
      result = makeCanvas(framed.width, framed.height);
      const fctx = context(result);
      fctx.fillStyle = job.border.color;
      for (const rect of frameRects(final, job.border.width)) fctx.fillRect(...rect);
      fctx.drawImage(out, Math.round(job.border.width), Math.round(job.border.width));
      out.width = out.height = 0;
    }
    const blob = await encode(result, job.format, job.format === "png" ? undefined : job.quality);
    const size = { width: result.width, height: result.height };
    result.width = result.height = 0;
    return { buffer: await blob.arrayBuffer(), ...size, mime: blob.type };
  } finally {
    bitmap.close();
  }
}

/** True when this context can decode and draw images off the main thread. */
export function canProcessHere(): boolean {
  return typeof createImageBitmap === "function" && typeof OffscreenCanvas !== "undefined" && "convertToBlob" in OffscreenCanvas.prototype;
}

/** A rectangle at the origin with circular corners of radius `r`. */
function roundedRect(ctx: { moveTo(x: number, y: number): void; arcTo(x1: number, y1: number, x2: number, y2: number, r: number): void; closePath(): void }, w: number, h: number, r: number): void {
  ctx.moveTo(r, 0);
  ctx.arcTo(w, 0, w, h, r);
  ctx.arcTo(w, h, 0, h, r);
  ctx.arcTo(0, h, 0, 0, r);
  ctx.arcTo(0, 0, w, 0, r);
  ctx.closePath();
}
