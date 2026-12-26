/**
 * List what is inside a ZIP, TAR or 7z archive without extracting it. Only the
 * parts that describe the entries are read: a ZIP's central directory at its
 * end, a TAR's 512-byte headers (file contents are skipped over), or a 7z's
 * headers at its end.
 */
import { ToolError } from "@/lib/validation/errors";
import { listZip, safePath } from "./zip-reader";

export type ArchiveFormat = "zip" | "tar" | "7z";
export type EntryKind = "file" | "dir" | "symlink" | "hardlink" | "other";

export interface ArchiveItem {
  /** The name exactly as stored. */
  name: string;
  kind: EntryKind;
  size: number;
  /** ZIP only. */
  compressedSize: number | null;
  /** ZIP compression method name, or null for TAR. */
  method: string | null;
  encrypted: boolean;
  modified: Date | null;
  /** Symbolic or hard link target (TAR). */
  link: string | null;
  /** The name tries to leave the extraction folder (".." parts, absolute or drive paths). */
  unsafe: boolean;
  /** TAR: where the entry's data starts in the file. */
  offset?: number | null;
}

export interface Listing {
  format: ArchiveFormat;
  items: ArchiveItem[];
  /** 7z: the packed size of all the data, which blocks of several files don't give file by file. */
  packedSize?: number;
}

const utf8 = new TextDecoder("utf-8", { fatal: false });

const ZIP_METHODS: Record<number, string> = { 0: "Stored", 1: "Shrunk", 6: "Imploded", 8: "Deflate", 9: "Deflate64", 12: "BZIP2", 14: "LZMA", 93: "Zstandard", 95: "XZ", 98: "PPMd", 99: "AES" };
export const zipMethodName = (m: number) => ZIP_METHODS[m] ?? `Method ${m}`;

export function isUnsafeName(name: string): boolean {
  const n = name.replace(/\\/g, "/");
  return n.startsWith("/") || /^[a-zA-Z]:/.test(n) || /(^|\/)\.\.(\/|$)/.test(n);
}

export type Detected = ArchiveFormat | "gzip" | "bzip2" | "xz" | "7z" | "rar" | "unknown";

/** Guess the format from the first bytes (at least 512 for TAR detection). */
export function detectFormat(head: Uint8Array): Detected {
  const b = (i: number) => head[i] ?? -1;
  if (b(0) === 0x50 && b(1) === 0x4b && (b(2) === 3 || b(2) === 5 || b(2) === 7)) return "zip";
  if (b(0) === 0x1f && b(1) === 0x8b) return "gzip";
  if (b(0) === 0x42 && b(1) === 0x5a && b(2) === 0x68) return "bzip2";
  if (b(0) === 0xfd && b(1) === 0x37 && b(2) === 0x7a && b(3) === 0x58 && b(4) === 0x5a) return "xz";
  if (b(0) === 0x37 && b(1) === 0x7a && b(2) === 0xbc && b(3) === 0xaf) return "7z";
  if (b(0) === 0x52 && b(1) === 0x61 && b(2) === 0x72 && b(3) === 0x21) return "rar";
  if (head.length >= 512 && (ascii(head, 257, 5) === "ustar" || tarChecksumOk(head))) return "tar";
  return "unknown";
}

function ascii(bytes: Uint8Array, start: number, len: number): string {
  let s = "";
  for (let i = start; i < start + len && i < bytes.length; i++) s += String.fromCharCode(bytes[i]!);
  return s;
}

/* ----------------------------------- ZIP ----------------------------------- */

const EOCD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EOCD = 0x06064b50;
/** The most central-directory bytes read (roughly 2 million entries). */
const MAX_CD_BYTES = 256 * 1024 * 1024;

/** List a ZIP from its tail: find the end records, then read only the central directory. */
export async function listZipBlob(blob: Blob, maxEntries: number): Promise<Listing> {
  const n = blob.size;
  const tailLen = Math.min(n, 22 + 0xffff + 20);
  const tailBase = n - tailLen;
  const tail = new Uint8Array(await blob.slice(tailBase).arrayBuffer());
  const v = new DataView(tail.buffer);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (v.getUint32(i, true) === EOCD && i + 22 + v.getUint16(i + 20, true) <= tail.length) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ToolError("corrupt_archive", { detail: "no end of central directory" });
  let cdSize = v.getUint32(eocd + 12, true);
  let cdEnd = tailBase + eocd;
  const loc = eocd - 20;
  if (loc >= 0 && v.getUint32(loc, true) === ZIP64_LOCATOR) {
    const z = Number(v.getBigUint64(loc + 8, true));
    if (z + 56 <= n) {
      const rec = new DataView(await blob.slice(z, z + 56).arrayBuffer());
      if (rec.getUint32(0, true) === ZIP64_EOCD) {
        cdSize = Number(rec.getBigUint64(40, true));
        cdEnd = z;
      }
    }
  }
  if (cdSize > MAX_CD_BYTES) throw new ToolError("too_many_entries", { detail: String(cdSize) });
  const start = cdEnd - cdSize;
  if (start < 0) throw new ToolError("corrupt_archive", { detail: "central directory out of range" });
  const data = start >= tailBase ? tail.subarray(start - tailBase) : new Uint8Array(await blob.slice(start).arrayBuffer());
  const { entries } = listZip(data, { maxEntries }, start);
  return {
    format: "zip",
    items: entries.map((e) => ({
      name: e.rawName,
      kind: e.dir ? "dir" : "file",
      size: e.size,
      compressedSize: e.compressedSize,
      method: e.dir && e.size === 0 ? null : zipMethodName(e.method),
      encrypted: e.encrypted,
      modified: e.modified,
      link: null,
      unsafe: isUnsafeName(e.rawName) || (!e.dir && !safePath(e.rawName)),
      offset: null,
    })),
  };
}

/* ----------------------------------- TAR ----------------------------------- */

function tarChecksumOk(h: Uint8Array): boolean {
  const stored = parseOctal(h, 148, 8);
  if (stored === null) return false;
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i]!;
  return sum === stored;
}

function parseOctal(h: Uint8Array, start: number, len: number): number | null {
  // GNU base-256 for large numbers: high bit of the first byte set.
  if (h[start]! & 0x80) {
    let n = h[start]! & 0x7f;
    for (let i = start + 1; i < start + len; i++) n = n * 256 + h[i]!;
    return n;
  }
  const s = ascii(h, start, len).replace(/\0[\s\S]*$/, "").trim();
  if (!s) return 0;
  return /^[0-7]+$/.test(s) ? parseInt(s, 8) : null;
}

function cstring(h: Uint8Array, start: number, len: number): string {
  let end = start;
  while (end < start + len && h[end] !== 0) end++;
  return utf8.decode(h.subarray(start, end));
}

/** Parse pax extended header records ("<len> <key>=<value>\n"). */
export function parsePax(data: Uint8Array): Record<string, string> {
  const out: Record<string, string> = {};
  let p = 0;
  while (p < data.length) {
    let sp = p;
    while (sp < data.length && data[sp] !== 0x20) sp++;
    const len = parseInt(ascii(data, p, sp - p), 10);
    if (!Number.isFinite(len) || len <= 0 || p + len > data.length) break;
    const record = utf8.decode(data.subarray(sp + 1, p + len - 1));
    const eq = record.indexOf("=");
    if (eq > 0) out[record.slice(0, eq)] = record.slice(eq + 1);
    p += len;
  }
  return out;
}

const TAR_KIND: Record<string, EntryKind> = { "0": "file", "\0": "file", "7": "file", "5": "dir", "2": "symlink", "1": "hardlink" };

/** Walk a TAR's headers, reading 512 bytes per entry plus long-name and pax records. */
export async function listTarBlob(blob: Blob, maxEntries: number): Promise<Listing> {
  const n = blob.size;
  const items: ArchiveItem[] = [];
  let pos = 0;
  let longName: string | null = null;
  let longLink: string | null = null;
  let pax: Record<string, string> = {};
  const read = async (from: number, len: number) => new Uint8Array(await blob.slice(from, from + len).arrayBuffer());
  while (pos + 512 <= n) {
    const h = await read(pos, 512);
    if (h.every((x) => x === 0)) break;
    if (!tarChecksumOk(h)) throw new ToolError("corrupt_archive", { detail: `tar header at ${pos}` });
    const type = String.fromCharCode(h[156]!);
    let size = parseOctal(h, 124, 12) ?? 0;
    const dataStart = pos + 512;
    const next = dataStart + Math.ceil(size / 512) * 512;
    if (type === "L" || type === "K" || type === "x") {
      if (size > 1024 * 1024 || dataStart + size > n) throw new ToolError("corrupt_archive", { detail: `tar record at ${pos}` });
      const data = await read(dataStart, size);
      if (type === "L") longName = cstring(data, 0, data.length);
      else if (type === "K") longLink = cstring(data, 0, data.length);
      else pax = parsePax(data);
      pos = next;
      continue;
    }
    if (type === "g") {
      pos = next;
      continue;
    }
    const ustar = ascii(h, 257, 5) === "ustar";
    const prefix = ustar ? cstring(h, 345, 155) : "";
    const base = cstring(h, 0, 100);
    const name = pax.path ?? longName ?? (prefix ? `${prefix}/${base}` : base);
    if (pax.size && /^\d+$/.test(pax.size)) size = Number(pax.size);
    const mtime = pax.mtime ? Number(pax.mtime) : parseOctal(h, 136, 12);
    let kind: EntryKind = TAR_KIND[type] ?? "other";
    if (kind === "file" && name.endsWith("/")) kind = "dir";
    const link = kind === "symlink" || kind === "hardlink" ? (pax.linkpath ?? longLink ?? cstring(h, 157, 100)) : null;
    if (items.length >= maxEntries) throw new ToolError("too_many_entries", { detail: String(maxEntries) });
    items.push({
      name,
      kind,
      size: kind === "file" ? size : 0,
      compressedSize: null,
      method: null,
      encrypted: false,
      modified: mtime && Number.isFinite(mtime) ? new Date(mtime * 1000) : null,
      link,
      unsafe: isUnsafeName(name) || (link !== null && kind === "symlink" && isUnsafeName(link)),
      offset: dataStart,
    });
    longName = null;
    longLink = null;
    pax = {};
    // Recompute from the (possibly pax-overridden) size.
    pos = dataStart + Math.ceil(size / 512) * 512;
  }
  return { format: "tar", items };
}

/* ----------------------------------- 7z ------------------------------------ */

/**
 * List a 7z archive from its headers (see read7zHeaders): file data is not read. A file alone in its
 * block gets the block's packed size; files packed together in one block (solid) get none. Throws
 * `encrypted` when the file names are hidden behind a password.
 */
export async function list7zBlob(blob: Blob, maxEntries: number): Promise<Listing> {
  const { read7zHeaders } = await import("./sevenzip");
  const a = await read7zHeaders(blob.size, async (at, len) => new Uint8Array(await blob.slice(at, at + len).arrayBuffer()), { maxEntries });
  const packed = a.folders.map((f) => f.packedStreams.reduce((n, _, i) => n + (a.packSizes[f.firstPack + i] ?? 0), 0));
  const filesIn = new Map<number, number>();
  for (const e of a.entries) if (e.folder >= 0) filesIn.set(e.folder, (filesIn.get(e.folder) ?? 0) + 1);
  const items = a.entries.map(
    (e): ArchiveItem => ({
      name: e.rawName,
      kind: e.anti ? "other" : e.dir ? "dir" : "file",
      size: e.size,
      compressedSize: e.folder >= 0 && filesIn.get(e.folder) === 1 ? packed[e.folder]! : null,
      method: e.methods.length ? e.methods.join(" + ") : null,
      encrypted: e.encrypted,
      modified: e.modified,
      link: null,
      unsafe: isUnsafeName(e.rawName),
    }),
  );
  return { format: "7z", items, packedSize: a.packSizes.reduce((n, s) => n + s, 0) };
}

/* --------------------------------- Report ---------------------------------- */

/** A file is flagged when it expands more than this many times (and to over 1 MB). */
export const BOMB_RATIO = 100;

export interface ArchiveSummary {
  files: number;
  folders: number;
  links: number;
  totalSize: number;
  compressedSize: number | null;
  encrypted: number;
  unsafe: number;
  highRatio: number;
  duplicates: number;
  methods: string[];
}

export const ratioOf = (item: ArchiveItem) => (item.compressedSize ? item.size / item.compressedSize : null);
const isHighRatio = (i: ArchiveItem) => i.kind === "file" && i.size > 1024 * 1024 && (i.compressedSize === 0 || (ratioOf(i) ?? 0) > BOMB_RATIO);

export function summarize(listing: Listing): ArchiveSummary {
  const files = listing.items.filter((i) => i.kind === "file");
  const seen = new Set<string>();
  let duplicates = 0;
  for (const i of listing.items) {
    const key = i.name.replace(/\\/g, "/").replace(/\/+$/, "");
    if (seen.has(key)) duplicates++;
    else seen.add(key);
  }
  return {
    files: files.length,
    folders: listing.items.filter((i) => i.kind === "dir").length,
    links: listing.items.filter((i) => i.kind === "symlink" || i.kind === "hardlink").length,
    totalSize: files.reduce((n, i) => n + i.size, 0),
    compressedSize: listing.format === "zip" ? files.reduce((n, i) => n + (i.compressedSize ?? 0), 0) : (listing.packedSize ?? null),
    encrypted: listing.items.filter((i) => i.encrypted).length,
    unsafe: listing.items.filter((i) => i.unsafe).length,
    highRatio: files.filter(isHighRatio).length,
    duplicates,
    methods: [...new Set(files.map((i) => i.method).filter((m): m is string => !!m))],
  };
}

export const flagsOf = (i: ArchiveItem) => ({ unsafe: i.unsafe, encrypted: i.encrypted, highRatio: isHighRatio(i) });

const csvCell = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

const pad = (n: number) => String(n).padStart(2, "0");
/** ZIP times carry no time zone: write them as stored, without one. */
const localStamp = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

export function listingCsv(listing: Listing): string {
  const stamp = (d: Date) => (listing.format === "zip" ? localStamp(d) : d.toISOString());
  const lines = ["path,type,size,compressed_size,ratio,modified,method,encrypted,link"];
  for (const i of listing.items) {
    const r = ratioOf(i);
    lines.push(
      [csvCell(i.name), i.kind, String(i.size), i.compressedSize === null ? "" : String(i.compressedSize), r === null ? "" : r.toFixed(2), i.modified ? stamp(i.modified) : "", i.method ?? "", i.encrypted ? "yes" : "no", csvCell(i.link ?? "")].join(","),
    );
  }
  return lines.join("\n") + "\n";
}
