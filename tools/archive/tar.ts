/**
 * TAR writing (POSIX ustar, with pax records for long or non-ASCII names and
 * huge sizes) and GZIP compression on fflate 0.8.4 (MIT). Files are read in
 * chunks and streamed through, so only the output stays in memory.
 */
import { Gunzip, Gzip } from "fflate";
import { ToolError } from "@/lib/validation/errors";
import type { ArchiveItem } from "./archive-inspect";
import { safePath, type ZipEntry } from "./zip-reader";
import { archivePaths, type ZipInput } from "./zip-writer";

const enc = new TextEncoder();
const CHUNK = 1 << 20;
/** The largest size an 11-digit octal field holds (8 GiB − 1). */
const MAX_OCTAL_SIZE = 0o77777777777;

export type GzipLevel = 6 | 9;

function octal(n: number, width: number): string {
  return n.toString(8).padStart(width - 1, "0") + "\0";
}

/** Split a path into ustar name (≤100 bytes) and prefix (≤155 bytes), or null if it can't fit. */
export function splitUstarPath(path: string): { name: string; prefix: string } | null {
  if (enc.encode(path).length <= 100) return { name: path, prefix: "" };
  for (let i = path.indexOf("/"); i > 0; i = path.indexOf("/", i + 1)) {
    const prefix = path.slice(0, i);
    const name = path.slice(i + 1);
    if (name && enc.encode(name).length <= 100 && enc.encode(prefix).length <= 155) return { name, prefix };
  }
  return null;
}

/** One pax record: "<length> <key>=<value>\n", where length counts itself. */
export function paxRecord(key: string, value: string): string {
  const body = ` ${key}=${value}\n`;
  const bytes = enc.encode(body).length;
  let len = bytes + 1;
  while (String(len).length + bytes !== len) len = String(len).length + bytes;
  return `${len}${body}`;
}

function putString(h: Uint8Array, s: string, at: number, max: number) {
  const b = enc.encode(s);
  h.set(b.subarray(0, max), at);
}

/** A 512-byte ustar header. `name`/`prefix` are truncated to their fields. */
export function ustarHeader(fields: { name: string; prefix?: string; size: number; mtime: number; type: "0" | "5" | "x"; mode?: number }): Uint8Array {
  const h = new Uint8Array(512);
  putString(h, fields.name, 0, 100);
  putString(h, octal(fields.mode ?? (fields.type === "5" ? 0o755 : 0o644), 8), 100, 8);
  putString(h, octal(0, 8), 108, 8);
  putString(h, octal(0, 8), 116, 8);
  if (fields.size > MAX_OCTAL_SIZE) {
    // GNU base-256: high bit set, big-endian binary in the remaining bytes.
    let n = fields.size;
    for (let i = 135; i > 124; i--) {
      h[i] = n % 256;
      n = Math.floor(n / 256);
    }
    h[124] = 0x80;
  } else putString(h, octal(fields.size, 12), 124, 12);
  putString(h, octal(Math.max(0, Math.floor(fields.mtime / 1000)), 12), 136, 12);
  putString(h, "        ", 148, 8);
  putString(h, fields.type, 156, 1);
  putString(h, "ustar\0", 257, 6);
  putString(h, "00", 263, 2);
  putString(h, fields.prefix ?? "", 345, 155);
  let sum = 0;
  for (const b of h) sum += b;
  putString(h, sum.toString(8).padStart(6, "0") + "\0 ", 148, 8);
  return h;
}

const pad = (n: number) => (512 - (n % 512)) % 512;
const isAscii = (s: string) => /^[\x20-\x7e]*$/.test(s);

/** The header blocks for one file: a pax record first when the name or size needs it. */
export function entryHeaders(path: string, size: number, mtime: number): Uint8Array[] {
  const split = splitUstarPath(path);
  const records: string[] = [];
  if (!split || !isAscii(path)) records.push(paxRecord("path", path));
  if (size > MAX_OCTAL_SIZE) records.push(paxRecord("size", String(size)));
  const out: Uint8Array[] = [];
  if (records.length) {
    const data = enc.encode(records.join(""));
    const base = path.slice(path.lastIndexOf("/") + 1).replace(/[^\x20-\x7e]/g, "_").slice(0, 80) || "file";
    out.push(ustarHeader({ name: `PaxHeaders/${base}`, size: data.length, mtime, type: "x" }));
    const block = new Uint8Array(data.length + pad(data.length));
    block.set(data);
    out.push(block);
  }
  const fallback = split ?? { name: path.slice(-100), prefix: "" };
  out.push(ustarHeader({ name: fallback.name, prefix: fallback.prefix, size, mtime, type: "0" }));
  return out;
}

/**
 * Write a TAR of `inputs`, optionally gzipped. Paths are made safe and unique
 * like in ZIPs; the archive ends with two zero blocks.
 */
export async function createTar(inputs: readonly ZipInput[], gzipLevel: GzipLevel | null, onProgress?: (done: number, total: number) => void): Promise<Blob> {
  const total = inputs.reduce((n, f) => n + f.file.size, 0);
  const out: Uint8Array[] = [];
  const gz = gzipLevel ? new Gzip({ level: gzipLevel }, (chunk) => out.push(chunk)) : null;
  const emit = (bytes: Uint8Array, final = false) => (gz ? gz.push(bytes, final) : out.push(bytes));
  const paths = archivePaths(inputs.map((f) => f.path));
  let done = 0;
  for (const [i, input] of inputs.entries()) {
    for (const block of entryHeaders(paths[i]!, input.file.size, input.lastModified || Date.now())) emit(block);
    for (let at = 0; at < input.file.size; at += CHUNK) {
      const end = Math.min(input.file.size, at + CHUNK);
      const bytes = new Uint8Array(await input.file.slice(at, end).arrayBuffer());
      emit(bytes);
      done += bytes.length;
      onProgress?.(done, total);
    }
    const p = pad(input.file.size);
    if (p) emit(new Uint8Array(p));
  }
  emit(new Uint8Array(1024), true);
  return new Blob(out as Uint8Array<ArrayBuffer>[], { type: gz ? "application/gzip" : "application/x-tar" });
}

/** GZIP one file, streaming. The original name goes in the header when it is plain ASCII. */
export async function gzipFile(file: Blob, name: string, mtime: number, level: GzipLevel, onProgress?: (done: number, total: number) => void): Promise<Blob> {
  const out: Uint8Array[] = [];
  const gz = new Gzip({ level, mtime: Math.max(0, mtime), ...(name && isAscii(name) ? { filename: name } : {}) }, (chunk) => out.push(chunk));
  if (file.size === 0) gz.push(new Uint8Array(0), true);
  for (let at = 0; at < file.size; at += CHUNK) {
    const end = Math.min(file.size, at + CHUNK);
    gz.push(new Uint8Array(await file.slice(at, end).arrayBuffer()), end === file.size);
    onProgress?.(end, file.size);
  }
  return new Blob(out as Uint8Array<ArrayBuffer>[], { type: "application/gzip" });
}

/**
 * GUNZIP a file (all members), streaming. Stops with `archive_too_large` past
 * `maxOutput` bytes and `corrupt_archive` on damaged or truncated data.
 */
export async function gunzipFile(file: Blob, maxOutput: number, onProgress?: (done: number, total: number) => void): Promise<Blob> {
  const out: Uint8Array[] = [];
  let size = 0;
  let over = false;
  const gz = new Gunzip((chunk) => {
    size += chunk.length;
    if (size > maxOutput) over = true;
    else out.push(chunk);
  });
  try {
    if (file.size === 0) throw new Error("empty");
    for (let at = 0; at < file.size; at += CHUNK) {
      const end = Math.min(file.size, at + CHUNK);
      gz.push(new Uint8Array(await file.slice(at, end).arrayBuffer()), end === file.size);
      if (over) throw new ToolError("archive_too_large", { detail: String(maxOutput) });
      onProgress?.(end, file.size);
    }
  } catch (err) {
    if (err instanceof ToolError) throw err;
    throw new ToolError("corrupt_archive", { detail: String(err) });
  }
  return new Blob(out as Uint8Array<ArrayBuffer>[]);
}

/** The original file name stored in a GZIP header (FNAME), if any. */
export function gzipHeaderName(head: Uint8Array): string | null {
  if (head.length < 10 || head[0] !== 0x1f || head[1] !== 0x8b || head[2] !== 8) return null;
  const flags = head[3]!;
  if (!(flags & 8)) return null;
  let p = 10;
  if (flags & 4) p += 2 + (head[10]! | (head[11]! << 8));
  const start = p;
  while (p < head.length && head[p] !== 0) p++;
  if (p >= head.length || p === start) return null;
  // RFC 1952: ISO 8859-1.
  let s = "";
  for (let i = start; i < p; i++) s += String.fromCharCode(head[i]!);
  return s;
}

/** The name for a decompressed file: the stored name (last path part), else the .gz name without it. */
export function gunzipName(fileName: string, stored: string | null): string {
  const fromHeader = stored?.split(/[\\/]/).pop()?.trim();
  if (fromHeader) return fromHeader;
  if (/\.tgz$/i.test(fileName)) return fileName.replace(/\.tgz$/i, ".tar");
  if (/\.gz$/i.test(fileName)) return fileName.replace(/\.gz$/i, "") || "file";
  return `${fileName}.out`;
}

/**
 * TAR listing items as extractable entries: files and folders with safe paths.
 * Links and special entries can't be created by a browser and are counted as skipped;
 * a bare "./" root entry is dropped silently.
 */
export function tarEntries(items: readonly ArchiveItem[]): { entries: ZipEntry[]; skipped: number } {
  const entries: ZipEntry[] = [];
  let skipped = 0;
  for (const item of items) {
    const dir = item.kind === "dir";
    if (!dir && item.kind !== "file") {
      skipped++;
      continue;
    }
    const path = safePath(item.name);
    if (!path) {
      if (!dir) skipped++;
      continue;
    }
    entries.push({
      index: entries.length,
      path: dir && !path.endsWith("/") ? `${path}/` : path,
      rawName: item.name,
      dir,
      size: dir ? 0 : item.size,
      compressedSize: dir ? 0 : item.size,
      method: 0,
      encrypted: false,
      supported: true,
      crc: 0,
      modified: item.modified,
      offset: item.offset ?? 0,
    });
  }
  return { entries, skipped };
}
