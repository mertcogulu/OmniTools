/**
 * Browser WebP decoder for Images to PDF. PDF can't hold WebP, so each one is
 * decoded with createImageBitmap and re-encoded on a canvas:
 *
 * - lossy WebP without transparency → JPEG at quality 0.92 (it was lossy
 *   already, and JPEG keeps the PDF small);
 * - lossless WebP, or any WebP with transparency → PNG (exact pixels,
 *   transparency kept).
 *
 * Animated WebPs give their first frame. Runs in the worker (OffscreenCanvas)
 * or on the main thread.
 */
import { ToolError } from "@/lib/validation/errors";
import type { ImageInfo } from "./image-info";
import type { DecodedWebp } from "./engine";

/** JPEG quality for lossy WebPs. */
export const WEBP_JPEG_QUALITY = 0.92;

/** How a WebP is re-encoded for the PDF. */
export const webpTarget = (info: ImageInfo): "jpeg" | "png" => (info.webp?.lossy && !info.webp.alpha ? "jpeg" : "png");

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;

function makeCanvas(width: number, height: number): AnyCanvas {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** Whether this environment can decode WebP for the PDF. */
export function canDecodeWebp(): boolean {
  return typeof createImageBitmap === "function" && (typeof OffscreenCanvas !== "undefined" || typeof document !== "undefined");
}

export async function decodeWebp(bytes: Uint8Array, info: ImageInfo): Promise<DecodedWebp> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/webp" }));
  } catch (err) {
    throw new ToolError("corrupt_image", { detail: String(err) });
  }
  const kind = webpTarget(info);
  const canvas = makeCanvas(bitmap.width, bitmap.height);
  try {
    const ctx = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
    if (!ctx) throw new ToolError("out_of_memory", { detail: "2d context unavailable" });
    ctx.drawImage(bitmap, 0, 0);
    const type = kind === "jpeg" ? "image/jpeg" : "image/png";
    const quality = kind === "jpeg" ? WEBP_JPEG_QUALITY : undefined;
    const blob =
      "convertToBlob" in canvas
        ? await canvas.convertToBlob({ type, quality })
        : await new Promise<Blob | null>((resolve) => (canvas as HTMLCanvasElement).toBlob(resolve, type, quality));
    if (!blob || blob.type !== type) throw new ToolError("out_of_memory", { detail: `canvas gave ${blob?.type ?? "nothing"}` });
    return { kind, bytes: new Uint8Array(await blob.arrayBuffer()) };
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 0;
  }
}
