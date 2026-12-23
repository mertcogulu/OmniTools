/**
 * Prepare the watermark image in the browser. PNGs and upright JPEGs go into
 * the PDF exactly as they are (no recompression). Everything else the browser
 * can decode — WebP, GIF (first frame), BMP, AVIF, and JPEGs whose EXIF says
 * they are stored sideways — is drawn upright on a canvas and saved as PNG,
 * which keeps transparency. Large converted images are scaled so the longer
 * side is at most MAX_CONVERTED_SIDE pixels: plenty for a watermark.
 */
import type { FileKind } from "@/lib/registry/types";
import { ToolError } from "@/lib/validation/errors";
import { detectFileKind } from "@/lib/validation/signatures";
import { MAX_INPUT_PIXELS } from "@/tools/image/shared/geometry";
import { MAX_PNG_PIXELS, readImageInfo } from "@/tools/pdf/images-to-pdf/image-info";
import type { WatermarkImage } from "./image-watermark";

export const WATERMARK_IMAGE_KINDS: FileKind[] = ["png", "jpeg", "webp", "gif", "bmp", "avif"];
export const WATERMARK_IMAGE_FORMATS = "PNG, JPG, WebP, GIF, BMP, AVIF";
export const MAX_WATERMARK_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_CONVERTED_SIDE = 4096;

export interface PreparedImage extends WatermarkImage {
  width: number;
  height: number;
  /** Whether the file was turned into PNG. */
  converted: boolean;
}

export async function prepareWatermarkImage(file: File): Promise<PreparedImage> {
  if (file.size === 0) throw new ToolError("empty_file");
  if (file.size > MAX_WATERMARK_IMAGE_BYTES) throw new ToolError("file_too_large");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = detectFileKind(bytes.subarray(0, 1024));
  if (!kind || !WATERMARK_IMAGE_KINDS.includes(kind)) throw new ToolError("wrong_format");
  if (kind === "png" || kind === "jpeg") {
    const info = readImageInfo(bytes, kind);
    if (!info) throw new ToolError("corrupt_image");
    if (kind === "png" && info.width * info.height > MAX_PNG_PIXELS) throw new ToolError("image_too_large");
    if (info.orientation === 1) return { bytes, kind, width: info.width, height: info.height, converted: false };
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new ToolError("corrupt_image");
  }
  try {
    if (bitmap.width * bitmap.height > MAX_INPUT_PIXELS) throw new ToolError("image_too_large");
    const k = Math.min(1, MAX_CONVERTED_SIDE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * k));
    const height = Math.max(1, Math.round(bitmap.height * k));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new ToolError("out_of_memory");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    canvas.width = canvas.height = 0;
    if (!blob) throw new ToolError("out_of_memory");
    return { bytes: new Uint8Array(await blob.arrayBuffer()), kind: "png", width, height, converted: true };
  } finally {
    bitmap.close();
  }
}
