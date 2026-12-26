/**
 * Decodes a HEIF/HEIC photo to a canvas: each HEVC tile goes through the browser's video decoder
 * (WebCodecs), the tiles are drawn into place, the alpha picture (if any) becomes transparency,
 * and the file's crop, rotation and mirroring are applied, in the order the file lists them.
 */
import { ToolError } from "@/lib/validation/errors";
import { hevcCodec } from "@/tools/video/remux/codec-string";
import { clapRect, HeifError, readHeif, type HeifImage, type HeifPicture } from "./heif";

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;
type Ctx = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
export type CanvasFactory = (width: number, height: number) => AnyCanvas;

const ctxOf = (c: AnyCanvas) => {
  const ctx = c.getContext("2d") as Ctx | null;
  if (!ctx) throw new ToolError("out_of_memory", { detail: "2d context unavailable" });
  return ctx;
};

// Newer values (bt2020, smpte432, pq, hlg) are missing from TypeScript's DOM types: plain strings, cast where used.
const PRIMARIES: Record<number, string> = { 1: "bt709", 5: "bt470bg", 6: "smpte170m", 9: "bt2020", 12: "smpte432" };
const TRANSFER: Record<number, string> = { 1: "bt709", 6: "smpte170m", 8: "linear", 13: "iec61966-2-1", 16: "pq", 18: "hlg" };
const MATRIX: Record<number, string> = { 0: "rgb", 1: "bt709", 5: "bt470bg", 6: "smpte170m", 9: "bt2020-ncl" };

/** Whether an ICC profile describes Display P3 (as iPhones tag their photos). */
export function isDisplayP3(icc: Uint8Array | undefined): boolean {
  if (!icc) return false;
  const text = String.fromCharCode(...icc.subarray(0, Math.min(icc.length, 4096)).filter((b) => b !== 0));
  return /Display P3/.test(text);
}

/** Colour description for the decoder: the file's nclx, else Display P3 from its ICC profile. */
export function colorSpaceOf(img: HeifImage): VideoColorSpaceInit | undefined {
  const n = img.nclx;
  if (n) {
    return {
      primaries: (PRIMARIES[n.primaries] ?? null) as VideoColorPrimaries | null,
      transfer: (TRANSFER[n.transfer] ?? null) as VideoTransferCharacteristics | null,
      matrix: (MATRIX[n.matrix] ?? null) as VideoMatrixCoefficients | null,
      fullRange: n.fullRange,
    };
  }
  if (isDisplayP3(img.icc)) return { primaries: "smpte432" as VideoColorPrimaries, transfer: "iec61966-2-1" };
  return undefined;
}

/** Whether this browser's video decoder takes this file's HEVC. */
export async function canDecode(hvcC: Uint8Array): Promise<boolean> {
  if (typeof VideoDecoder === "undefined") return false;
  try {
    return (await VideoDecoder.isConfigSupported({ codec: hevcCodec(hvcC), description: hvcC })).supported === true;
  } catch {
    return false;
  }
}

async function drawPicture(pic: HeifPicture, make: CanvasFactory, colorSpace?: VideoColorSpaceInit): Promise<AnyCanvas> {
  if (!(await canDecode(pic.hvcC))) throw new ToolError("heic_unsupported", { detail: hevcCodec(pic.hvcC) });
  const canvas = make(pic.width, pic.height);
  const ctx = ctxOf(canvas);
  let failure: unknown = null;
  let drawn = 0;
  const decoder = new VideoDecoder({
    output: (frame) => {
      const i = Math.round(frame.timestamp / 1000);
      try {
        ctx.drawImage(frame, (i % pic.columns) * pic.tileWidth, Math.floor(i / pic.columns) * pic.tileHeight, pic.tileWidth, pic.tileHeight);
        drawn++;
      } finally {
        frame.close();
      }
    },
    error: (e) => (failure ??= e),
  });
  try {
    decoder.configure({ codec: hevcCodec(pic.hvcC), description: pic.hvcC, optimizeForLatency: true, ...(colorSpace ? { colorSpace } : {}) } as VideoDecoderConfig);
    pic.tiles.forEach((data, i) => decoder.decode(new EncodedVideoChunk({ type: "key", timestamp: i * 1000, data })));
    await decoder.flush();
  } catch (e) {
    failure ??= e;
  } finally {
    if (decoder.state !== "closed") decoder.close();
  }
  if (failure || drawn !== pic.tiles.length) throw new ToolError("corrupt_image", { detail: failure instanceof Error ? failure.message : `${drawn} of ${pic.tiles.length} tiles` });
  return canvas;
}

function transformed(src: AnyCanvas, img: HeifImage, make: CanvasFactory): AnyCanvas {
  let cur = src;
  for (const t of img.transforms) {
    let next: AnyCanvas;
    if (t.kind === "clap") {
      const r = clapRect(t, cur.width, cur.height);
      next = make(r.width, r.height);
      ctxOf(next).drawImage(cur, r.x, r.y, r.width, r.height, 0, 0, r.width, r.height);
    } else if (t.kind === "irot") {
      if (!t.turns) continue;
      const swap = t.turns % 2 === 1;
      next = make(swap ? cur.height : cur.width, swap ? cur.width : cur.height);
      const ctx = ctxOf(next);
      // Anti-clockwise quarter turns.
      ctx.translate(next.width / 2, next.height / 2);
      ctx.rotate((-t.turns * Math.PI) / 2);
      ctx.drawImage(cur, -cur.width / 2, -cur.height / 2);
    } else {
      next = make(cur.width, cur.height);
      const ctx = ctxOf(next);
      // Axis 0 is vertical (left and right swap), axis 1 horizontal (top and bottom swap).
      if (t.axis === 0) ctx.setTransform(-1, 0, 0, 1, cur.width, 0);
      else ctx.setTransform(1, 0, 0, -1, 0, cur.height);
      ctx.drawImage(cur, 0, 0);
    }
    if (cur !== src) cur.width = cur.height = 0;
    cur = next;
  }
  return cur;
}

export function heifToolError(err: unknown): ToolError {
  if (err instanceof HeifError) return new ToolError(err.reason === "not_heif" ? "wrong_format" : "corrupt_image", { detail: err.message });
  return ToolError.from(err);
}

/** Size of a HEIF photo after its transforms, read from the file without decoding. */
export function heifSize(bytes: Uint8Array): { width: number; height: number } {
  try {
    const img = readHeif(bytes);
    return { width: img.width, height: img.height };
  } catch (err) {
    throw heifToolError(err);
  }
}

/** The photo, upright, as a canvas made by `make`. */
export async function decodeHeif(bytes: Uint8Array, make: CanvasFactory): Promise<AnyCanvas> {
  let img: HeifImage;
  try {
    img = readHeif(bytes);
  } catch (err) {
    throw heifToolError(err);
  }
  const colorSpace = colorSpaceOf(img);
  const color = await drawPicture(img.color, make, colorSpace);
  if (img.alpha && img.alpha.width === img.color.width && img.alpha.height === img.color.height) {
    try {
      const alpha = await drawPicture(img.alpha, make, { matrix: "bt709", fullRange: true });
      const cctx = ctxOf(color);
      const px = cctx.getImageData(0, 0, color.width, color.height);
      const a = ctxOf(alpha).getImageData(0, 0, alpha.width, alpha.height).data;
      for (let i = 3; i < px.data.length; i += 4) px.data[i] = a[i - 3]!;
      cctx.putImageData(px, 0, 0);
      alpha.width = alpha.height = 0;
    } catch (err) {
      // A photo without its transparency is still the photo; only a decoder we lack is reported.
      if (ToolError.from(err).code === "heic_unsupported") throw err;
    }
  }
  const out = transformed(color, img, make);
  if (out !== color) color.width = color.height = 0;
  return out;
}
