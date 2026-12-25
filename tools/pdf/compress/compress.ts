/**
 * Compress PDF (unit-tested; pdf-lib 1.17.1, MIT, and fflate). Pure: the
 * image re-encoding is passed in (`Recompress`), done by the browser's canvas
 * in the worker, and a stub in Node tests.
 *
 * What it does, in order:
 * 1. Photos: JPEG (DCTDecode) and 8-bit Flate images in gray or RGB are
 *    scaled down to the level's longest side and saved as JPEG at the level's
 *    quality; if the smaller copy is not smaller in bytes (sharp graphics),
 *    the full size is tried. An image is replaced only when the new one is at
 *    least 10% smaller. Masks, images used as masks, CMYK, indexed, 16-bit and 1-bit
 *    images and images with a Decode array are left as they are.
 * 2. Streams stored without any compression (content streams, fonts…) are
 *    deflated; XMP metadata stays readable as the PDF standard recommends.
 * 3. Objects nothing points to any more, and page thumbnails, are dropped.
 * 4. The file is written with object streams.
 * If the result is not smaller than the original, the original is kept.
 */
import { unzlibSync, zlibSync } from "fflate";
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, type PDFDocument, type PDFObject } from "pdf-lib";
import { ToolError, throwIfAborted } from "@/lib/validation/errors";
import { loadPdf } from "@/tools/pdf/shared/pdf-load";

export type CompressLevel = "light" | "balanced" | "strong";
export const LEVELS: Record<CompressLevel, { maxSide: number; quality: number }> = {
  light: { maxSide: 2500, quality: 0.82 },
  balanced: { maxSide: 1800, quality: 0.7 },
  strong: { maxSide: 1200, quality: 0.55 },
};

/** An image handed to the re-encoder: JPEG bytes, or raw 8-bit samples (1 or 3 per pixel). */
export type ImageJob = { kind: "jpeg"; bytes: Uint8Array; width: number; height: number; components: 1 | 3 } | { kind: "raw"; bytes: Uint8Array; width: number; height: number; components: 1 | 3 };
export type Recompress = (img: ImageJob, target: { maxSide: number; quality: number }) => Promise<{ bytes: Uint8Array; width: number; height: number } | null>;

export interface CompressResult {
  bytes: Uint8Array;
  before: number;
  after: number;
  /** Photos found that could be re-encoded, and how many were replaced. */
  images: number;
  recompressed: number;
  /** True when no smaller file could be made and the original is returned. */
  unchanged: boolean;
}

/** Images smaller than this are not worth re-encoding. */
const MIN_PIXELS = 150 * 150;
const MAX_PIXELS = 50_000_000;
const N = (s: string) => PDFName.of(s);

function filters(dict: PDFDict): string[] {
  const f = dict.lookup(N("Filter"));
  if (f instanceof PDFName) return [f.decodeText()];
  if (f instanceof PDFArray) return f.asArray().map((x) => (x instanceof PDFName ? x.decodeText() : "?"));
  return [];
}

/** Components of a gray or RGB colour space, or null for anything else. */
function components(doc: PDFDocument, cs: PDFObject | undefined): 1 | 3 | null {
  const v = cs instanceof PDFRef ? doc.context.lookup(cs) : cs;
  if (v instanceof PDFName) return v === N("DeviceRGB") ? 3 : v === N("DeviceGray") ? 1 : null;
  if (v instanceof PDFArray && v.size() >= 1) {
    const kind = v.lookup(0);
    if (kind === N("CalRGB")) return 3;
    if (kind === N("CalGray")) return 1;
    if (kind === N("ICCBased")) {
      const icc = v.lookup(1);
      const n = icc instanceof PDFStream ? icc.dict.lookup(N("N")) : undefined;
      return n instanceof PDFNumber ? (n.asNumber() === 3 ? 3 : n.asNumber() === 1 ? 1 : null) : null;
    }
  }
  return null;
}

const num = (d: PDFDict, key: string) => {
  const v = d.lookup(N(key));
  return v instanceof PDFNumber ? v.asNumber() : undefined;
};

/** Undo the PNG row predictors (Predictor ≥ 10) of 8-bit samples. */
export function unpredictPng(data: Uint8Array, width: number, height: number, bpp: number): Uint8Array | null {
  const row = width * bpp;
  if (data.length < (row + 1) * height) return null;
  const out = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    const type = data[y * (row + 1)]!;
    const src = y * (row + 1) + 1;
    const dst = y * row;
    for (let x = 0; x < row; x++) {
      const raw = data[src + x]!;
      const a = x >= bpp ? out[dst + x - bpp]! : 0;
      const b = y ? out[dst - row + x]! : 0;
      const c = x >= bpp && y ? out[dst - row + x - bpp]! : 0;
      let v: number;
      if (type === 0) v = raw;
      else if (type === 1) v = raw + a;
      else if (type === 2) v = raw + b;
      else if (type === 3) v = raw + ((a + b) >> 1);
      else if (type === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v = raw + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      } else return null;
      out[dst + x] = v & 255;
    }
  }
  return out;
}

/** The image as the re-encoder takes it, or null when it is left alone. */
export function imageJob(doc: PDFDocument, stream: PDFRawStream): ImageJob | null {
  const d = stream.dict;
  const width = num(d, "Width") ?? 0;
  const height = num(d, "Height") ?? 0;
  if (width * height < MIN_PIXELS || width * height > MAX_PIXELS) return null;
  if (d.lookup(N("ImageMask"))?.toString() === "true" || d.has(N("Decode")) || d.has(N("Mask"))) return null;
  const comps = components(doc, d.get(N("ColorSpace")));
  if (!comps) return null;
  const f = filters(d);
  // Raw 8-bit samples stored without any filter are re-encoded too.
  if (!f.length && num(d, "BitsPerComponent") === 8) {
    const raw = stream.getContents();
    return raw.length >= width * height * comps ? { kind: "raw", bytes: raw.subarray(0, width * height * comps), width, height, components: comps } : null;
  }
  if (f.length !== 1) return null;
  if (f[0] === "DCTDecode") {
    if (d.has(N("DecodeParms"))) return null;
    return { kind: "jpeg", bytes: stream.getContents(), width, height, components: comps };
  }
  if (f[0] !== "FlateDecode" || num(d, "BitsPerComponent") !== 8) return null;
  let raw: Uint8Array;
  try {
    raw = unzlibSync(stream.getContents());
  } catch {
    return null;
  }
  const parms = d.lookup(N("DecodeParms"));
  const predictor = parms instanceof PDFDict ? (num(parms, "Predictor") ?? 1) : 1;
  if (predictor >= 10) {
    const p = parms as PDFDict;
    if ((num(p, "Colors") ?? 1) !== comps || (num(p, "BitsPerComponent") ?? 8) !== 8 || (num(p, "Columns") ?? 1) !== width) return null;
    const un = unpredictPng(raw, width, height, comps);
    if (!un) return null;
    raw = un;
  } else if (predictor !== 1) return null;
  if (raw.length < width * height * comps) return null;
  return { kind: "raw", bytes: raw.subarray(0, width * height * comps), width, height, components: comps };
}

/** Every object reachable from the trailer. */
function reachable(doc: PDFDocument): Set<PDFRef> {
  const seen = new Set<PDFRef>();
  const stack: PDFObject[] = [];
  const t = doc.context.trailerInfo;
  for (const v of [t.Root, t.Info, t.Encrypt]) if (v) stack.push(v as PDFObject);
  while (stack.length) {
    const o = stack.pop()!;
    if (o instanceof PDFRef) {
      if (seen.has(o)) continue;
      seen.add(o);
      const v = doc.context.lookup(o);
      if (v) stack.push(v);
    } else if (o instanceof PDFDict) for (const [, v] of o.entries()) stack.push(v);
    else if (o instanceof PDFArray) for (const v of o.asArray()) stack.push(v);
    else if (o instanceof PDFStream) stack.push(o.dict);
  }
  return seen;
}

export async function compressPdf(bytes: Uint8Array, level: CompressLevel, recompress: Recompress, onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<CompressResult> {
  const doc = await loadPdf(bytes);
  const target = LEVELS[level];
  if (!target) throw new ToolError("unknown", { detail: `unknown level ${level}` });

  // Page thumbnails are redundant: readers draw their own.
  for (const page of doc.getPages()) page.node.delete(N("Thumb"));

  // Images used as masks keep their exact pixels.
  const masks = new Set<PDFRef>();
  for (const [, o] of doc.context.enumerateIndirectObjects()) {
    if (!(o instanceof PDFStream)) continue;
    const s = o.dict.get(N("SMask"));
    if (s instanceof PDFRef) masks.add(s);
  }
  const live = reachable(doc);
  const candidates: [PDFRef, PDFRawStream][] = [];
  for (const [ref, o] of doc.context.enumerateIndirectObjects()) {
    if (live.has(ref) && o instanceof PDFRawStream && o.dict.lookup(N("Subtype")) === N("Image") && !masks.has(ref)) candidates.push([ref, o]);
  }

  let images = 0;
  let recompressed = 0;
  for (const [i, [ref, stream]] of candidates.entries()) {
    throwIfAborted(signal);
    onProgress?.(i, candidates.length);
    const job = imageJob(doc, stream);
    if (!job) continue;
    images++;
    const limit = stream.getContents().length * 0.9;
    let out = await recompress(job, target);
    // Sharp-edged graphics can grow when scaled; then try the full size at the level's quality.
    const side = Math.max(job.width, job.height);
    if ((!out || out.bytes.length > limit) && side > target.maxSide) out = await recompress(job, { maxSide: side, quality: target.quality });
    if (!out || out.bytes.length > limit) continue;
    const dict = stream.dict.clone(doc.context);
    dict.set(N("Filter"), N("DCTDecode"));
    dict.delete(N("DecodeParms"));
    dict.set(N("Width"), PDFNumber.of(out.width));
    dict.set(N("Height"), PDFNumber.of(out.height));
    dict.set(N("BitsPerComponent"), PDFNumber.of(8));
    // Canvas JPEGs always have three channels.
    if (job.components === 1) dict.set(N("ColorSpace"), N("DeviceRGB"));
    doc.context.assign(ref, PDFRawStream.of(dict, out.bytes));
    recompressed++;
  }
  onProgress?.(candidates.length, candidates.length);

  // Deflate streams stored without compression.
  for (const [ref, o] of doc.context.enumerateIndirectObjects()) {
    if (!(o instanceof PDFRawStream) || o.dict.has(N("Filter")) || o.dict.lookup(N("Type")) === N("Metadata") || o.dict.lookup(N("Type")) === N("XRef")) continue;
    const raw = o.getContents();
    if (raw.length < 64) continue;
    const z = zlibSync(raw, { level: 9 });
    if (z.length >= raw.length) continue;
    const dict = o.dict.clone(doc.context);
    dict.set(N("Filter"), N("FlateDecode"));
    doc.context.assign(ref, PDFRawStream.of(dict, z));
  }

  // Drop what nothing points to (old revisions, replaced images, thumbnails).
  const keep = reachable(doc);
  for (const [ref] of doc.context.enumerateIndirectObjects()) if (!keep.has(ref)) doc.context.delete(ref);

  throwIfAborted(signal);
  const out = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
  const unchanged = out.length >= bytes.length;
  return { bytes: unchanged ? bytes : out, before: bytes.length, after: unchanged ? bytes.length : out.length, images, recompressed, unchanged };
}
