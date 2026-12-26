/**
 * TIFF to PNG, page by page: shared by the worker and by the page itself where workers are
 * unavailable. Reduced-size previews are listed but not converted.
 */
import { encodePng, pngColourFor, type PngColour } from "./png-write";
import { COMPRESSIONS, decodePage, readTiff, TiffError, type Rgba } from "./tiff";

export interface TiffPageResult {
  index: number;
  width: number;
  height: number;
  bits: number;
  samples: number;
  /** Compression number and, where read, its name. */
  compression: number;
  compressionName: string | null;
  dpi: number | null;
  /** A reduced-size copy (preview) of another page: listed, not converted. */
  reduced: boolean;
  png?: ArrayBuffer;
  /** Pixel size after the Orientation tag. */
  outWidth?: number;
  outHeight?: number;
  colour?: PngColour;
  /** Why the page couldn't be converted: "unsupported: …", "corrupt: …" or "out_of_memory". */
  error?: string;
}

export interface TiffConversion {
  big: boolean;
  littleEndian: boolean;
  pages: TiffPageResult[];
}

/** JPEG-compressed strips and tiles are decoded by the browser's own JPEG decoder. */
export async function decodeJpeg(jpeg: Uint8Array): Promise<Rgba> {
  const bitmap = await createImageBitmap(new Blob([jpeg as Uint8Array<ArrayBuffer>], { type: "image/jpeg" }));
  const canvas = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(bitmap.width, bitmap.height) : Object.assign(document.createElement("canvas"), { width: bitmap.width, height: bitmap.height });
  const ctx = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return { width: canvas.width, height: canvas.height, data: ctx.getImageData(0, 0, canvas.width, canvas.height).data };
}

/** Converts every full-size page; `progress` is told after each one. */
export async function convertTiff(bytes: Uint8Array, progress: (done: number, total: number) => void = () => {}): Promise<TiffConversion> {
  const file = readTiff(bytes);
  const pages: TiffPageResult[] = [];
  const total = file.pages.filter((x) => !x.reduced).length;
  let done = 0;
  for (const [index, page] of file.pages.entries()) {
    const info: TiffPageResult = {
      index,
      width: page.width,
      height: page.height,
      bits: page.bits,
      samples: page.samples,
      compression: page.compression,
      compressionName: COMPRESSIONS[page.compression] ?? null,
      dpi: page.dpi,
      reduced: page.reduced,
    };
    pages.push(info);
    if (page.reduced) continue;
    try {
      const img = await decodePage(bytes, file, page, decodeJpeg);
      const colour = pngColourFor(img.data);
      const png = encodePng(img.data, img.width, img.height, { dpi: page.dpi, colour });
      Object.assign(info, { png: png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer, outWidth: img.width, outHeight: img.height, colour });
    } catch (e) {
      if (e instanceof TiffError) info.error = e.message;
      else if (e instanceof RangeError) info.error = "out_of_memory";
      else info.error = "corrupt";
    }
    progress(++done, total);
  }
  return { big: file.big, littleEndian: file.littleEndian, pages };
}
