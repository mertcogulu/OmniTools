import type { FileKind } from "@/lib/registry/types";

/**
 * Identify a file by its content signature ("magic bytes"), never by name or
 * declared MIME type alone (ARCHITECTURE.md: "Do not trust extensions alone").
 * Only the first few KB are needed; pass a slice for large files.
 */
export const SIGNATURE_PROBE_BYTES = 1024;

function startsWith(bytes: Uint8Array, sig: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) if (bytes[offset + i] !== sig[i]) return false;
  return true;
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"

/**
 * The PDF spec requires "%PDF-" at offset 0, but real-world readers (and
 * Acrobat) accept it anywhere in the first 1024 bytes, e.g. after a BOM or
 * junk prefix written by some generators. We follow the same tolerance.
 */
export function findPdfHeaderOffset(bytes: Uint8Array): number {
  const limit = Math.min(bytes.length, SIGNATURE_PROBE_BYTES) - PDF_MAGIC.length;
  for (let i = 0; i <= limit; i++) if (startsWith(bytes, PDF_MAGIC, i)) return i;
  return -1;
}

export function detectFileKind(bytes: Uint8Array): FileKind | null {
  if (findPdfHeaderOffset(bytes) >= 0) return "pdf";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "jpeg";
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return "gif";
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return "webp";
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x41, 0x56, 0x45], 8)) return "wav";
  if (startsWith(bytes, [0x66, 0x4c, 0x61, 0x43])) return "flac";
  if (startsWith(bytes, [0x4f, 0x67, 0x67, 0x53])) return "ogg";
  if (isMp3(bytes)) return "mp3";
  // "BM", then a DIB header whose size is one of the known versions (rules out text starting "BM").
  if (startsWith(bytes, [0x42, 0x4d]) && bytes.length > 15 && [12, 40, 52, 56, 64, 108, 124].includes(bytes[14]!) && bytes[15] === 0) return "bmp";
  if (isAvif(bytes)) return "avif";
  if (isHeic(bytes)) return "heic";
  const video = videoKind(bytes);
  if (video) return video;
  if (isIco(bytes)) return "ico";
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06])) return "zip";
  if (startsWith(bytes, [0x1f, 0x8b, 0x08])) return "gzip";
  // POSIX and GNU TARs say "ustar" at offset 257 of the first header.
  if (startsWith(bytes, [0x75, 0x73, 0x74, 0x61, 0x72], 257)) return "tar";
  if (isSvgStart(new TextDecoder("utf-8", { fatal: false }).decode(bytes))) return "svg";
  return null;
}

/**
 * SVG is text: after an optional BOM, XML declaration, comments, processing
 * instructions and a DOCTYPE (without an internal subset), the first element
 * must be <svg>. Works on the first KB; a prologue longer than that fails.
 */
export function isSvgStart(text: string): boolean {
  let s = text.replace(/^\uFEFF/, "");
  for (;;) {
    s = s.replace(/^\s+/, "");
    if (s.startsWith("<?")) {
      const end = s.indexOf("?>");
      if (end < 0) return false;
      s = s.slice(end + 2);
    } else if (s.startsWith("<!--")) {
      const end = s.indexOf("-->");
      if (end < 0) return false;
      s = s.slice(end + 3);
    } else if (/^<!DOCTYPE/i.test(s)) {
      const end = s.indexOf(">");
      if (end < 0 || s.slice(0, end).includes("[")) return false;
      s = s.slice(end + 1);
    } else return /^<svg[\s>/]/.test(s);
  }
}

/** Read just enough of a Blob to identify it. */
export async function sniffBlob(blob: Blob): Promise<FileKind | null> {
  const head = new Uint8Array(await blob.slice(0, SIGNATURE_PROBE_BYTES).arrayBuffer());
  return detectFileKind(head);
}

/** True for an ICO or CUR header with a plausible directory. */
/**
 * Video containers: ISO-BMFF (MP4, MOV) except the image and audio-only brands (HEIC, AVIF, M4A…),
 * Matroska (WebM by its DocType, MKV otherwise) and AVI.
 */
export function videoKind(b: Uint8Array): "mp4" | "mov" | "webm" | "mkv" | "avi" | null {
  const ascii = (from: number, n: number) => String.fromCharCode(...b.subarray(from, from + n));
  if (b.length >= 12 && ascii(4, 4) === "ftyp") {
    const size = Math.min(((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) >>> 0, b.length);
    const brands = [ascii(8, 4)];
    for (let p = 16; p + 4 <= size; p += 4) brands.push(ascii(p, 4));
    if (brands.some((x) => /^(avif|avis|mif1|msf1|heic|heix|heim|heis|hevc|hevx|crx )$/.test(x)) || /^M4[ABP] $/.test(brands[0]!)) return null;
    return brands[0] === "qt  " ? "mov" : "mp4";
  }
  if (b.length >= 8 && /^(moov|mdat|wide)$/.test(ascii(4, 4))) return "mov";
  if (startsWith(b, [0x1a, 0x45, 0xdf, 0xa3])) return ascii(0, Math.min(b.length, 64)).includes("webm") ? "webm" : "mkv";
  if (startsWith(b, [0x52, 0x49, 0x46, 0x46]) && ascii(8, 4) === "AVI ") return "avi";
  return null;
}

export function isIco(b: Uint8Array): boolean {
  if (b.length < 22 || b[0] !== 0 || b[1] !== 0 || (b[2] !== 1 && b[2] !== 2) || b[3] !== 0) return false;
  const count = b[4]! | (b[5]! << 8);
  // First entry: reserved byte 0 and a data offset past the directory.
  const offset = b[18]! | (b[19]! << 8) | (b[20]! << 16) | (b[21]! << 24);
  return count > 0 && b[9] === 0 && offset >>> 0 >= 6 + count * 16;
}

/** ISO-BMFF "ftyp" box with a HEIF image brand (HEIC, or the generic mif1/msf1) and no AVIF brand. */
export function isHeic(b: Uint8Array): boolean {
  if (!startsWith(b, [0x66, 0x74, 0x79, 0x70], 4) || b.length < 16 || isAvif(b)) return false;
  const end = Math.min(((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) >>> 0, b.length);
  const brand = (at: number) => String.fromCharCode(b[at]!, b[at + 1]!, b[at + 2]!, b[at + 3]!);
  const brands = [brand(8)];
  for (let at = 16; at + 4 <= end; at += 4) brands.push(brand(at));
  return brands.some((x) => /^(heic|heix|heim|heis|hevc|hevx|mif1|msf1)$/.test(x));
}

/** ISO-BMFF "ftyp" box whose major or a compatible brand is AVIF ("avif" still, "avis" sequence). */
export function isAvif(b: Uint8Array): boolean {
  if (!startsWith(b, [0x66, 0x74, 0x79, 0x70], 4) || b.length < 16) return false;
  const size = ((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) >>> 0;
  const end = Math.min(size, b.length);
  const brand = (at: number) => String.fromCharCode(b[at]!, b[at + 1]!, b[at + 2]!, b[at + 3]!);
  if (brand(8) === "avif" || brand(8) === "avis") return true;
  for (let at = 16; at + 4 <= end; at += 4) if (brand(at) === "avif" || brand(at) === "avis") return true;
  return false;
}

/**
 * MP3: an ID3v2 tag, or an MPEG audio frame header (11 sync bits, MPEG version
 * not "reserved", layer III, bitrate and sample rate not "bad"/"reserved").
 * Layer III only, so AAC (ADTS, layer bits 00) is not mistaken for MP3.
 */
function isMp3(b: Uint8Array): boolean {
  if (startsWith(b, [0x49, 0x44, 0x33]) && b.length > 3 && b[3] >= 2 && b[3] <= 4) return true;
  if (b.length < 4 || b[0] !== 0xff || (b[1] & 0xe0) !== 0xe0) return false;
  const version = (b[1] >> 3) & 3;
  const layer = (b[1] >> 1) & 3;
  const bitrate = b[2] >> 4;
  const rate = (b[2] >> 2) & 3;
  return version !== 1 && layer === 1 && bitrate !== 15 && rate !== 3;
}

