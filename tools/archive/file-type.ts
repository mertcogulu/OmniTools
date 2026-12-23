/**
 * Identify a file's real format from its content ("magic bytes"), not its
 * name. Binary formats are matched by their signatures; ZIP-based formats
 * (Office, OpenDocument, EPUB, JAR, APK) by the names inside; text by decoding
 * it and looking at how it starts. Names live in the message files, by `id`.
 */
import { findPdfHeaderOffset } from "@/lib/validation/signatures";
import { listZipBlob } from "./archive-inspect";

export interface Detection {
  /** Key of the localized format name. */
  id: string;
  mime: string;
  /** Usual extensions, most common first; empty for formats that usually have none. */
  extensions: string[];
}

/** Bytes read from the start of each file: enough for ISO 9660 (offset 32 769) and TAR. */
export const HEAD_BYTES = 40 * 1024;

const d = (id: string, mime: string, ...extensions: string[]): Detection => ({ id, mime, extensions });

function at(b: Uint8Array, offset: number, sig: readonly number[]): boolean {
  if (b.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) if (b[offset + i] !== sig[i]) return false;
  return true;
}
const ascii = (b: Uint8Array, offset: number, len: number) => String.fromCharCode(...b.subarray(offset, offset + len));
const has = (b: Uint8Array, offset: number, s: string) => b.length >= offset + s.length && ascii(b, offset, s.length) === s;

/** ISO BMFF (MP4, MOV, HEIC, AVIF…): the major and compatible brands of the ftyp box. */
function ftypBrands(b: Uint8Array): string[] | null {
  if (!has(b, 4, "ftyp") || b.length < 16) return null;
  const size = Math.min(((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) >>> 0, b.length);
  const brands = [ascii(b, 8, 4)];
  for (let p = 16; p + 4 <= size; p += 4) brands.push(ascii(b, p, 4));
  return brands;
}

function fromFtyp(brands: string[]): Detection {
  const major = brands[0]!;
  if (brands.some((x) => x === "avif" || x === "avis")) return d("avif", "image/avif", "avif");
  if (brands.some((x) => /^he[iv][cxms]$/.test(x))) return d("heic", "image/heic", "heic");
  if (brands.includes("mif1") || brands.includes("msf1")) return d("heif", "image/heif", "heif");
  if (major === "qt  ") return d("mov", "video/quicktime", "mov");
  if (major.startsWith("M4A") || major.startsWith("M4B")) return d("m4a", "audio/mp4", "m4a", "m4b");
  if (major.startsWith("3g")) return d("3gp", "video/3gpp", "3gp", "3g2");
  if (major === "crx ") return d("cr3", "image/x-canon-cr3", "cr3");
  return d("mp4", "video/mp4", "mp4", "m4v");
}

/** Detect from the first bytes alone. ZIP-based formats come back as plain "zip". */
export function detectHead(b: Uint8Array): Detection | null {
  // Documents
  if (findPdfHeaderOffset(b) >= 0) return d("pdf", "application/pdf", "pdf");
  if (has(b, 0, "{\\rtf")) return d("rtf", "application/rtf", "rtf");
  if (has(b, 0, "%!PS")) return d("ps", "application/postscript", "ps", "eps");
  if (at(b, 0, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return d("ole", "application/x-ole-storage", "doc", "xls", "ppt", "msg", "msi");
  // Images
  if (at(b, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return d("png", "image/png", "png");
  if (at(b, 0, [0xff, 0xd8, 0xff])) return d("jpeg", "image/jpeg", "jpg", "jpeg", "jpe", "jfif");
  if (has(b, 0, "GIF87a") || has(b, 0, "GIF89a")) return d("gif", "image/gif", "gif");
  if (has(b, 0, "RIFF") && has(b, 8, "WEBP")) return d("webp", "image/webp", "webp");
  if (has(b, 0, "BM") && b.length > 14 && [12, 40, 52, 56, 64, 108, 124].includes(b[14]!) && b[15] === 0) return d("bmp", "image/bmp", "bmp", "dib");
  if (at(b, 0, [0x49, 0x49, 0x2a, 0x00]) || at(b, 0, [0x4d, 0x4d, 0x00, 0x2a])) return d("tiff", "image/tiff", "tif", "tiff", "dng", "nef", "cr2", "arw");
  if (at(b, 0, [0, 0, 1, 0]) && b.length > 5 && b[4]! + b[5]! > 0) return d("ico", "image/vnd.microsoft.icon", "ico");
  if (has(b, 0, "8BPS") && at(b, 4, [0, 1])) return d("psd", "image/vnd.adobe.photoshop", "psd");
  if (at(b, 0, [0xff, 0x0a]) || at(b, 0, [0, 0, 0, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a])) return d("jxl", "image/jxl", "jxl");
  const brands = ftypBrands(b);
  if (brands) return fromFtyp(brands);
  // Audio and video
  if (has(b, 0, "RIFF") && has(b, 8, "WAVE")) return d("wav", "audio/wav", "wav");
  if (has(b, 0, "RIFF") && has(b, 8, "AVI ")) return d("avi", "video/x-msvideo", "avi");
  if (at(b, 0, [0x1a, 0x45, 0xdf, 0xa3])) return ascii(b, 0, 64).includes("webm") ? d("webm", "video/webm", "webm", "weba") : d("mkv", "video/matroska", "mkv", "mka");
  if (has(b, 0, "OggS") && b[4] === 0) {
    const head = ascii(b, 0, 128);
    if (head.includes("OpusHead")) return d("opus", "audio/ogg", "opus", "ogg");
    if (head.includes("theora")) return d("ogv", "video/ogg", "ogv");
    return d("ogg", "audio/ogg", "ogg", "oga");
  }
  if (has(b, 0, "fLaC")) return d("flac", "audio/flac", "flac");
  if (has(b, 0, "MThd") && at(b, 4, [0, 0, 0, 6])) return d("midi", "audio/midi", "mid", "midi");
  if (has(b, 0, "FORM") && (has(b, 8, "AIFF") || has(b, 8, "AIFC"))) return d("aiff", "audio/aiff", "aif", "aiff");
  if (has(b, 0, "ID3")) return d("mp3", "audio/mpeg", "mp3");
  if (b[0] === 0xff && b.length > 1 && (b[1]! & 0xf6) === 0xf0) return d("aac", "audio/aac", "aac");
  if (b[0] === 0xff && b.length > 1 && (b[1]! & 0xe0) === 0xe0 && ((b[1]! >> 1) & 3) !== 0) return d("mp3", "audio/mpeg", "mp3");
  if (at(b, 0, [0, 0, 1, 0xba])) return d("mpeg", "video/mpeg", "mpg", "mpeg", "vob");
  // Transport stream packets are 188 bytes, each starting with 0x47 ("G"); text can't hold the binary between them.
  if (b[0] === 0x47 && b[188] === 0x47 && (b.length < 377 || b[376] === 0x47) && b.subarray(0, 188).some((x) => x < 9)) return d("ts", "video/mp2t", "ts", "mts", "m2ts");
  if (has(b, 0, "FLV") && b[3] === 1) return d("flv", "video/x-flv", "flv");
  // Archives and compressed files
  if (at(b, 0, [0x50, 0x4b]) && (at(b, 2, [3, 4]) || at(b, 2, [5, 6]) || at(b, 2, [7, 8]))) return d("zip", "application/zip", "zip");
  if (at(b, 0, [0x1f, 0x8b, 0x08])) return d("gzip", "application/gzip", "gz", "tgz");
  if (has(b, 0, "BZh") && b[3]! >= 0x31 && b[3]! <= 0x39) return d("bzip2", "application/x-bzip2", "bz2", "tbz2");
  if (at(b, 0, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00])) return d("xz", "application/x-xz", "xz", "txz");
  if (at(b, 0, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return d("7z", "application/x-7z-compressed", "7z");
  if (has(b, 0, "Rar!\x1a\x07")) return d("rar", "application/vnd.rar", "rar");
  if (at(b, 0, [0x28, 0xb5, 0x2f, 0xfd])) return d("zstd", "application/zstd", "zst");
  if (has(b, 0, "MSCF")) return d("cab", "application/vnd.ms-cab-compressed", "cab");
  if (has(b, 257, "ustar")) return d("tar", "application/x-tar", "tar");
  if (has(b, 0x8001, "CD001")) return d("iso", "application/x-iso9660-image", "iso");
  // Programs, data and fonts
  if (has(b, 0, "SQLite format 3\0")) return d("sqlite", "application/vnd.sqlite3", "sqlite", "sqlite3", "db");
  if (at(b, 0, [0x00, 0x61, 0x73, 0x6d])) return d("wasm", "application/wasm", "wasm");
  if (at(b, 0, [0x7f, 0x45, 0x4c, 0x46])) return d("elf", "application/x-elf", "so", "o", "elf");
  if ([[0xfe, 0xed, 0xfa, 0xce], [0xfe, 0xed, 0xfa, 0xcf], [0xce, 0xfa, 0xed, 0xfe], [0xcf, 0xfa, 0xed, 0xfe]].some((s) => at(b, 0, s))) return d("macho", "application/x-mach-binary", "dylib", "bundle");
  if (at(b, 0, [0xca, 0xfe, 0xba, 0xbe]) && b.length >= 8) {
    // Java classes store a version (45+) here; universal Mach-O binaries a small architecture count.
    const n = (b[4]! << 24) | (b[5]! << 16) | (b[6]! << 8) | b[7]!;
    return n >= 45 ? d("class", "application/java-vm", "class") : d("macho", "application/x-mach-binary", "dylib", "bundle");
  }
  if (has(b, 0, "MZ")) return d("exe", "application/vnd.microsoft.portable-executable", "exe", "dll", "sys", "scr");
  if (has(b, 0, "dex\n")) return d("dex", "application/vnd.android.dex", "dex");
  if (has(b, 0, "wOFF")) return d("woff", "font/woff", "woff");
  if (has(b, 0, "wOF2")) return d("woff2", "font/woff2", "woff2");
  // Fonts: the table count that follows the tag is small, which rules out text that happens to start alike.
  const tables = b.length >= 6 ? (b[4]! << 8) | b[5]! : 0;
  if (has(b, 0, "OTTO") && tables > 0 && tables < 100) return d("otf", "font/otf", "otf");
  if ((at(b, 0, [0, 1, 0, 0]) || has(b, 0, "true")) && tables > 0 && tables < 100) return d("ttf", "font/ttf", "ttf");
  if (has(b, 0, "ttcf")) return d("ttc", "font/collection", "ttc");
  if (has(b, 0, "glTF") && b[4] === 2) return d("glb", "model/gltf-binary", "glb");
  return detectText(b);
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** Text formats, when the bytes decode as text: UTF-16 by BOM, otherwise UTF-8 without NULs. */
export function detectText(b: Uint8Array): Detection | null {
  let text: string;
  if (at(b, 0, [0xff, 0xfe]) || at(b, 0, [0xfe, 0xff])) {
    text = new TextDecoder(b[0] === 0xff ? "utf-16le" : "utf-16be").decode(b.subarray(2, Math.min(b.length, 4096) & ~1));
  } else {
    const slice = b.subarray(0, 4096);
    if (slice.includes(0)) return null;
    let decoded: string | null = null;
    // A multi-byte character may be cut at the end of the slice.
    for (let cut = 0; cut <= 3 && decoded === null; cut++) {
      try {
        decoded = utf8.decode(slice.subarray(0, slice.length - cut));
      } catch {
        if (slice.length < 4096) break;
      }
    }
    if (decoded === null) return null;
    // Mostly control characters is binary, not text.
    const controls = decoded.replace(/[\t\n\r\f\v -\u{10ffff}]/gu, "").length;
    if (controls > decoded.length * 0.05) return null;
    text = decoded.replace(/^﻿/, "");
  }
  const t = text.trimStart();
  const lower = t.slice(0, 1000).toLowerCase();
  if (lower.startsWith("<?xml") || lower.startsWith("<svg")) {
    if (/<svg[\s>]/.test(lower)) return d("svg", "image/svg+xml", "svg");
    return d("xml", "application/xml", "xml");
  }
  if (lower.startsWith("<!doctype html") || lower.startsWith("<html") || /^<(head|body|meta|title)[\s>]/.test(lower)) return d("html", "text/html", "html", "htm");
  if (t.startsWith("{") || t.startsWith("[")) {
    if (/^[[{]\s*("|\{|\[|\]|\}|-?\d|true|false|null)/.test(t)) return d("json", "application/json", "json");
  }
  if (lower.startsWith("begin:vcalendar")) return d("ics", "text/calendar", "ics");
  if (lower.startsWith("begin:vcard")) return d("vcf", "text/vcard", "vcf");
  if (/^-----begin [a-z0-9 ]+-----/.test(lower)) return d("pem", "application/x-pem-file", "pem", "crt", "cer", "key", "csr");
  if (t.startsWith("#!")) return d("script", "text/x-shellscript", "sh", "py", "pl", "rb");
  if (lower.startsWith("webvtt")) return d("vtt", "text/vtt", "vtt");
  return d("text", "text/plain", "txt", "md", "csv", "log");
}

/** Refine a ZIP by the names inside it: Office, OpenDocument, EPUB, JAR, APK. */
export function zipSubtype(names: readonly string[], mimetype: string | null): Detection {
  if (mimetype === "application/epub+zip") return d("epub", "application/epub+zip", "epub");
  if (mimetype?.startsWith("application/vnd.oasis.opendocument.text")) return d("odt", "application/vnd.oasis.opendocument.text", "odt");
  if (mimetype?.startsWith("application/vnd.oasis.opendocument.spreadsheet")) return d("ods", "application/vnd.oasis.opendocument.spreadsheet", "ods");
  if (mimetype?.startsWith("application/vnd.oasis.opendocument.presentation")) return d("odp", "application/vnd.oasis.opendocument.presentation", "odp");
  const set = new Set(names);
  if (set.has("[Content_Types].xml")) {
    if (names.some((n) => n.startsWith("word/"))) return d("docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx", "docm");
    if (names.some((n) => n.startsWith("xl/"))) return d("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx", "xlsm");
    if (names.some((n) => n.startsWith("ppt/"))) return d("pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation", "pptx", "pptm");
  }
  if (set.has("AndroidManifest.xml") && set.has("classes.dex")) return d("apk", "application/vnd.android.package-archive", "apk");
  if (set.has("META-INF/MANIFEST.MF")) return d("jar", "application/java-archive", "jar", "war", "ear");
  return d("zip", "application/zip", "zip");
}

/** The stored "mimetype" file that ODF and EPUB put first, uncompressed. */
export function storedMimetype(head: Uint8Array): string | null {
  if (!at(head, 0, [0x50, 0x4b, 3, 4]) || head.length < 30) return null;
  const v = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const method = v.getUint16(8, true);
  const size = v.getUint32(18, true);
  const nameLen = v.getUint16(26, true);
  const extraLen = v.getUint16(28, true);
  if (method !== 0 || size > 200 || ascii(head, 30, nameLen) !== "mimetype") return null;
  const start = 30 + nameLen + extraLen;
  return head.length >= start + size ? ascii(head, start, size).trim() : null;
}

export type ExtensionMatch = "match" | "mismatch" | "none" | "unknown";

export function extensionMatch(fileName: string, detection: Detection | null): ExtensionMatch {
  if (!detection) return "unknown";
  const dot = fileName.lastIndexOf(".");
  if (dot <= 0 || dot === fileName.length - 1) return "none";
  const ext = fileName.slice(dot + 1).toLowerCase();
  // Text is text: any extension of a text format is fine for plain text.
  if (detection.id === "text") return /^(txt|text|md|markdown|csv|tsv|log|ini|cfg|conf|yaml|yml|toml|js|mjs|ts|tsx|jsx|css|scss|py|rb|go|rs|java|c|h|cpp|hpp|cs|php|sql|sh|bat|ps1|srt|tex|env|gitignore)$/.test(ext) || detection.extensions.includes(ext) ? "match" : "mismatch";
  return detection.extensions.includes(ext) ? "match" : "mismatch";
}

export interface FileReport {
  detection: Detection | null;
  /** First 16 bytes, hex. */
  head: string;
  match: ExtensionMatch;
}

/** Read the start of a file (and a ZIP's directory) and identify it. */
export async function identify(file: File): Promise<FileReport> {
  const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
  let detection = file.size === 0 ? null : detectHead(head);
  if (detection?.id === "zip") {
    try {
      const listing = await listZipBlob(file, 100_000);
      detection = zipSubtype(
        listing.items.map((i) => i.name),
        storedMimetype(head),
      );
    } catch {
      // A damaged ZIP is still a ZIP by its signature.
    }
  }
  const hex = Array.from(head.subarray(0, 16), (x) => x.toString(16).padStart(2, "0")).join(" ");
  return { detection, head: hex, match: extensionMatch(file.name, detection) };
}
