/**
 * The browser side of Compress PDF: decode an image (JPEG bytes or raw
 * samples), scale it so its longer side is at most `maxSide`, and save it as
 * JPEG at `quality`. Uses OffscreenCanvas (worker or main thread) and falls
 * back to a DOM canvas. Colour values are kept as stored: no colour-profile
 * conversion, because the PDF keeps the image's own colour space.
 */
import type { Recompress } from "./compress";

function surface(width: number, height: number) {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height);
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  return c;
}

async function toJpeg(canvas: OffscreenCanvas | HTMLCanvasElement, quality: number): Promise<Blob | null> {
  if ("convertToBlob" in canvas) return canvas.convertToBlob({ type: "image/jpeg", quality });
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

export const canvasRecompress: Recompress = async (img, { maxSide, quality }) => {
  let source: ImageBitmap;
  try {
    if (img.kind === "jpeg") source = await createImageBitmap(new Blob([img.bytes as BlobPart], { type: "image/jpeg" }), { colorSpaceConversion: "none" });
    else {
      const n = img.width * img.height;
      const rgba = new Uint8ClampedArray(n * 4);
      const s = img.bytes;
      for (let i = 0, j = 0; i < n; i++, j += 4) {
        if (img.components === 3) {
          rgba[j] = s[i * 3]!;
          rgba[j + 1] = s[i * 3 + 1]!;
          rgba[j + 2] = s[i * 3 + 2]!;
        } else rgba[j] = rgba[j + 1] = rgba[j + 2] = s[i]!;
        rgba[j + 3] = 255;
      }
      source = await createImageBitmap(new ImageData(rgba, img.width, img.height));
    }
  } catch {
    return null;
  }
  try {
    // A JPEG whose real size differs from what the PDF says is left alone.
    if (source.width !== img.width || source.height !== img.height) return null;
    const k = Math.min(1, maxSide / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * k));
    const height = Math.max(1, Math.round(img.height * k));
    const canvas = surface(width, height);
    const ctx = canvas.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, width, height);
    const blob = await toJpeg(canvas, quality);
    canvas.width = canvas.height = 0;
    return blob ? { bytes: new Uint8Array(await blob.arrayBuffer()), width, height } : null;
  } catch {
    return null;
  } finally {
    source.close();
  }
};
