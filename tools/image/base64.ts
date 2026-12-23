/**
 * Image ⇄ Base64 (unit-tested): encode image bytes as a data URI and ready-to-paste
 * snippets, and decode pasted Base64 or data URIs back into an image whose
 * type is identified by its content, not by what the text claims.
 */
import { detectFileKind } from "@/lib/validation/signatures";
import { decodeBase64 } from "@/tools/security/hmac";

export type ImageType = "png" | "jpeg" | "gif" | "webp" | "bmp" | "ico" | "avif" | "svg";
export const IMAGE_MIME: Record<ImageType, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  ico: "image/x-icon",
  avif: "image/avif",
  svg: "image/svg+xml",
};
export const IMAGE_EXTENSION: Record<ImageType, string> = { png: ".png", jpeg: ".jpg", gif: ".gif", webp: ".webp", bmp: ".bmp", ico: ".ico", avif: ".avif", svg: ".svg" };

/** Identify an image by its first bytes. SVG is recognised as XML text whose root is <svg>. */
export function detectImageType(bytes: Uint8Array): ImageType | null {
  const kind = detectFileKind(bytes);
  if (kind === "png" || kind === "jpeg" || kind === "gif" || kind === "webp" || kind === "bmp") return kind;
  // ICO: reserved 0, type 1, then at least one image.
  if (bytes.length >= 6 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0 && (bytes[4]! | bytes[5]!) !== 0) return "ico";
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length >= 12 && ascii(4, 8) === "ftyp" && /^avi[fs]$/.test(ascii(8, 12))) return "avif";
  const head = new TextDecoder().decode(bytes.subarray(0, 1024)).replace(/^﻿/, "");
  // Skip the XML declaration, comments and a doctype, then expect the <svg> root.
  const rest = head.replace(/^\s*(<\?xml[\s\S]*?\?>\s*)?((<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)\s*)*/i, "");
  if (/^<svg[\s>]/i.test(rest)) return "svg";
  return null;
}

/** Base64 of any length (btoa of a spread array overflows the stack on large files). */
export function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  const CHUNK = 0x8000; // multiple of 3, so chunks join without padding in between
  for (let i = 0; i < bytes.length; i += CHUNK * 3) {
    const part = bytes.subarray(i, i + CHUNK * 3);
    let bin = "";
    for (let j = 0; j < part.length; j += CHUNK) bin += String.fromCharCode(...part.subarray(j, j + CHUNK));
    out += btoa(bin);
  }
  return out;
}

export type SnippetFormat = "data-uri" | "base64" | "html" | "css" | "markdown";
export const SNIPPET_FORMATS: SnippetFormat[] = ["data-uri", "base64", "html", "css", "markdown"];

/** Escape text for a double-quoted HTML attribute. */
const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export function snippet(format: SnippetFormat, base64: string, mime: string, size: { width: number; height: number } | null, alt: string): string {
  const uri = `data:${mime};base64,${base64}`;
  switch (format) {
    case "base64":
      return base64;
    case "data-uri":
      return uri;
    case "html":
      return `<img src="${uri}" alt="${attr(alt)}"${size ? ` width="${size.width}" height="${size.height}"` : ""}>`;
    case "css":
      return `background-image: url("${uri}");`;
    case "markdown":
      return `![${alt.replace(/[[\]\\]/g, "\\$&")}](${uri})`;
  }
}

export type ParseError = "empty" | "invalid" | "not_image";
export type Parsed = { ok: true; bytes: Uint8Array; type: ImageType; declared: string | null } | { ok: false; error: ParseError };

/**
 * Read pasted text: plain or URL-safe Base64, or a data URI, also inside an
 * HTML src, CSS url() or Markdown image. URL-encoded (non-Base64) SVG data URIs
 * are decoded too.
 */
export function parseBase64Image(text: string): Parsed {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, error: "empty" };
  let body = trimmed;
  let declared: string | null = null;
  let percentEncoded = false;
  const uri = /data:([a-z0-9.+-]+\/[a-z0-9.+-]+)?((?:;[a-z0-9-]+=[^;,]*)*)(;base64)?,([^"')\s]*)/i.exec(trimmed);
  if (uri) {
    declared = uri[1]?.toLowerCase() ?? null;
    percentEncoded = !uri[3];
    body = uri[4]!;
  } else if (/^data:/i.test(trimmed)) return { ok: false, error: "invalid" };
  let bytes: Uint8Array | null;
  if (percentEncoded) {
    try {
      bytes = new TextEncoder().encode(decodeURIComponent(body));
    } catch {
      return { ok: false, error: "invalid" };
    }
  } else bytes = decodeBase64(body);
  if (!bytes || bytes.length === 0) return { ok: false, error: "invalid" };
  const type = detectImageType(bytes);
  if (!type) return { ok: false, error: "not_image" };
  return { ok: true, bytes, type, declared };
}

/** Base64 text length for `n` bytes. */
export const base64Length = (n: number) => Math.ceil(n / 3) * 4;
