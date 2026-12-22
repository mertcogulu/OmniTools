/**
 * Reads what Images to PDF needs from a JPEG or PNG header: pixel size and,
 * for JPEG, the EXIF orientation (phones store photos sideways and record
 * how to turn them). Pure and environment-agnostic; never decodes pixels.
 */
import type { FileKind } from "@/lib/registry/types";

/** EXIF orientation 1–8 (1 = as stored). */
export type Orientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export interface ImageInfo {
  kind: "jpeg" | "png";
  /** Stored pixel size. */
  width: number;
  height: number;
  orientation: Orientation;
}

/**
 * PNGs are decoded to RGBA by pdf-lib, so their size is bounded to keep memory
 * use safe in the browser (50 MP ≈ 200 MB of pixels). JPEGs are embedded
 * without decoding and have no such limit.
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

/**
 * Read size and orientation from the start of an image file.
 * Returns null if more bytes are needed; throws on malformed headers.
 */
export function readImageInfo(bytes: Uint8Array, kind: FileKind): ImageInfo | null {
  if (kind === "jpeg") return readJpeg(bytes);
  if (kind === "png") return readPng(bytes);
  throw new Error(`unsupported image kind ${kind}`);
}
