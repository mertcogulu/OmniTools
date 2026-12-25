/**
 * Reads what Images to PDF needs from a JPEG, PNG or WebP header: pixel size,
 * for JPEG the EXIF orientation (phones store photos sideways and record how
 * to turn them), and for WebP how it is compressed. Pure and
 * environment-agnostic; never decodes pixels.
 */
import type { FileKind } from "@/lib/registry/types";

/** EXIF orientation 1–8 (1 = as stored). */
export type Orientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export interface WebpInfo {
  /** Lossy (VP8) image data, as opposed to lossless (VP8L). */
  lossy: boolean;
  /** Has an alpha channel. */
  alpha: boolean;
  /** Animated; only the first frame is used. */
  animated: boolean;
}

export interface ImageInfo {
  kind: "jpeg" | "png" | "webp";
  /** Stored pixel size. */
  width: number;
  height: number;
  orientation: Orientation;
  /** Set for WebP only. */
  webp?: WebpInfo;
}

/**
 * PNGs are decoded to RGBA by pdf-lib (and WebPs by the browser), so their
 * size is bounded to keep memory use safe in the browser (50 MP ≈ 200 MB of
 * pixels). JPEGs are embedded without decoding and have no such limit.
 */
export const MAX_PNG_PIXELS = 50_000_000;

/** Orientations 5–8 turn the image by 90°, swapping width and height. */
export const swapsAxes = (o: Orientation) => o >= 5;

function u16(b: Uint8Array, i: number, little = false): number {
  return little ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1];
}

function u32(b: Uint8Array, i: number, little = false): number {
  return little
    ? (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0
    : ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
}

/** EXIF orientation from an APP1 payload starting at `start` ("Exif\0\0"). */
function exifOrientation(b: Uint8Array, start: number, end: number): Orientation {
  const tiff = start + 6;
  if (end - tiff < 8) return 1;
  const little = b[tiff] === 0x49 && b[tiff + 1] === 0x49; // "II"
  if (!little && !(b[tiff] === 0x4d && b[tiff + 1] === 0x4d)) return 1; // "MM"
  if (u16(b, tiff + 2, little) !== 42) return 1;
  const ifd = tiff + u32(b, tiff + 4, little);
  if (ifd + 2 > end) return 1;
  const count = u16(b, ifd, little);
  for (let n = 0; n < count; n++) {
    const entry = ifd + 2 + n * 12;
    if (entry + 12 > end) return 1;
    if (u16(b, entry, little) === 0x0112) {
      const value = u16(b, entry + 8, little);
      return value >= 1 && value <= 8 ? (value as Orientation) : 1;
    }
  }
  return 1;
}

/** Start-of-frame markers that carry the image size (not DHT/JPG/DAC). */
const isSof = (m: number) => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;

/**
 * Parse a JPEG's size and orientation. Returns null when the bytes end before
 * the frame header (read more of the file), throws for malformed data.
 */
function readJpeg(b: Uint8Array): ImageInfo | null {
  let orientation: Orientation = 1;
  let i = 2; // after SOI
  while (i + 2 <= b.length) {
    if (b[i] !== 0xff) throw new Error("JPEG marker expected");
    const marker = b[i + 1];
    if (marker === 0xff) {
      i++; // fill byte
      continue;
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) throw new Error("JPEG has no frame header");
    if (i + 4 > b.length) return null;
    const length = u16(b, i + 2);
    if (length < 2) throw new Error("bad JPEG segment length");
    const end = i + 2 + length;
    if (isSof(marker)) {
      if (i + 9 > b.length) return null;
      const height = u16(b, i + 5);
      const width = u16(b, i + 7);
      if (!width || !height) throw new Error("JPEG has no size");
      return { kind: "jpeg", width, height, orientation };
    }
    if (marker === 0xe1 && end <= b.length && length >= 8) {
      const isExif = b[i + 4] === 0x45 && b[i + 5] === 0x78 && b[i + 6] === 0x69 && b[i + 7] === 0x66 && b[i + 8] === 0 && b[i + 9] === 0;
      if (isExif) orientation = exifOrientation(b, i + 4, end);
    }
    i = end;
  }
  return null;
}

function readPng(b: Uint8Array): ImageInfo | null {
  if (b.length < 24) return null;
  // IHDR must be the first chunk.
  if (!(b[12] === 0x49 && b[13] === 0x48 && b[14] === 0x44 && b[15] === 0x52)) throw new Error("PNG without IHDR");
  const width = u32(b, 16);
  const height = u32(b, 20);
  if (!width || !height) throw new Error("PNG has no size");
  return { kind: "png", width, height, orientation: 1 };
}

const fourcc = (b: Uint8Array, i: number) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
const u24le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);

/**
 * Parse a WebP's size and compression from its first chunk: "VP8 " (lossy),
 * "VP8L" (lossless) or "VP8X" (extended: canvas size and flags, then the
 * image chunks). WebP has no orientation of its own here.
 */
function readWebp(b: Uint8Array): ImageInfo | null {
  if (b.length < 30) return null;
  const chunk = fourcc(b, 12);
  if (chunk === "VP8 ") {
    // Frame tag (3 bytes), start code 9d 01 2a, then 14-bit width and height.
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) throw new Error("bad VP8 start code");
    const width = u16(b, 26, true) & 0x3fff;
    const height = u16(b, 28, true) & 0x3fff;
    if (!width || !height) throw new Error("WebP has no size");
    return { kind: "webp", width, height, orientation: 1, webp: { lossy: true, alpha: false, animated: false } };
  }
  if (chunk === "VP8L") {
    if (b[20] !== 0x2f) throw new Error("bad VP8L signature");
    const bits = u32(b, 21, true);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >>> 14) & 0x3fff) + 1;
    const alpha = ((bits >>> 28) & 1) === 1;
    return { kind: "webp", width, height, orientation: 1, webp: { lossy: false, alpha, animated: false } };
  }
  if (chunk === "VP8X") {
    const flags = b[20];
    const width = u24le(b, 24) + 1;
    const height = u24le(b, 27) + 1;
    const animated = (flags & 0x02) !== 0;
    const alpha = (flags & 0x10) !== 0;
    // Whether the image data is lossy is only known from a later chunk; find it if it is here.
    let lossy = true;
    for (let i = 30; i + 8 <= b.length; ) {
      const id = fourcc(b, i);
      if (id === "VP8L") {
        lossy = false;
        break;
      }
      if (id === "VP8 " || id === "ANMF") break;
      i += 8 + u32(b, i + 4, true) + (u32(b, i + 4, true) & 1);
    }
    return { kind: "webp", width, height, orientation: 1, webp: { lossy, alpha, animated } };
  }
  throw new Error(`unknown WebP chunk ${JSON.stringify(chunk)}`);
}

/**
 * Read size and orientation from the start of an image file.
 * Returns null if more bytes are needed; throws on malformed headers.
 */
export function readImageInfo(bytes: Uint8Array, kind: FileKind): ImageInfo | null {
  if (kind === "jpeg") return readJpeg(bytes);
  if (kind === "png") return readPng(bytes);
  if (kind === "webp") return readWebp(bytes);
  throw new Error(`unsupported image kind ${kind}`);
}
