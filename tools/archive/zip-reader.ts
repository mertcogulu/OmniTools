/**
 * A defensive ZIP reader (unit-tested). It lists entries from the central
 * directory without inflating anything, then extracts one entry at a time:
 *
 * - ZIP64 sizes and offsets are read; entries are listed even if the archive
 *   has a comment or junk before it.
 * - Names are UTF-8 when the archive says so (flag bit 11 or the Info-ZIP
 *   Unicode Path field), otherwise IBM code page 437 like Windows Explorer.
 * - Paths are made safe ("../", absolute and drive paths can't escape).
 * - Encrypted entries and compression methods other than store/deflate are
 *   reported, not attempted.
 * - Inflating stops as soon as an entry produces more bytes than it declared
 *   (zip-bomb guard), and every entry's CRC-32 is checked.
 */
import { Inflate } from "fflate";
import { ToolError } from "@/lib/validation/errors";

export interface ZipEntry {
  /** Index in the central directory. */
  index: number;
  /** Safe relative path, "/"-separated; folders end with "/". */
  path: string;
  /** The name exactly as stored, decoded. */
  rawName: string;
  dir: boolean;
  size: number;
  compressedSize: number;
  method: number;
  encrypted: boolean;
  /** Extractable with this reader (store or deflate, not encrypted). */
  supported: boolean;
  crc: number;
  modified: Date | null;
  /** Offset of the local file header. */
  offset: number;
}

const EOCD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EOCD = 0x06064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

// IBM code page 437, upper half (0x80–0xFF).
const CP437 =
  "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ";

export function decodeCp437(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += b < 0x80 ? String.fromCharCode(b) : CP437[b - 0x80];
  return s;
}

const utf8 = new TextDecoder("utf-8", { fatal: false });

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array, crc = 0): number {
  let c = ~crc >>> 0;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

/**
 * A path that stays inside the destination folder: no absolute paths, drive
 * letters, "." or ".." segments; unsafe characters replaced.
 */
export function safePath(name: string): string {
  const dir = /[\\/]$/.test(name);
  const parts = name
    .replace(/\\/g, "/")
    .replace(/^[a-zA-Z]:/, "")
    .split("/")
    .filter((p) => p && p !== "." && p !== "..")
    .map((p) => {
      let s = p.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "_").replace(/[. ]+$/, "");
      if (!s) s = "_";
      if (RESERVED.test(s)) s = `_${s}`;
      return s;
    });
  if (!parts.length) return "";
  return parts.join("/") + (dir ? "/" : "");
}

function dosDate(time: number, date: number): Date | null {
  if (!date) return null;
  const d = new Date(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2);
  return Number.isNaN(d.getTime()) ? null : d;
}

function corrupt(detail: string): never {
  throw new ToolError("corrupt_archive", { detail });
}

export interface ZipListing {
  entries: ZipEntry[];
  /** Bytes before the archive start (self-extracting or prefixed files). */
  prefix: number;
}

export interface ListLimits {
  maxEntries: number;
}

/**
 * Read the central directory. Throws `corrupt_archive` or `too_many_entries`.
 * `base` is the file offset of `data[0]`, so the tail of a large archive (its
 * central directory and end records) can be listed without reading the rest.
 */
export function listZip(data: Uint8Array, limits: ListLimits = { maxEntries: 50_000 }, base = 0): ZipListing {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const n = data.length;
  if (n < 22) corrupt("too short");
  let eocd = -1;
  for (let i = n - 22; i >= Math.max(0, n - 22 - 0xffff); i--) {
    if (v.getUint32(i, true) === EOCD && i + 22 + v.getUint16(i + 20, true) <= n) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) corrupt("no end of central directory");
  let count = v.getUint16(eocd + 10, true);
  let cdSize = v.getUint32(eocd + 12, true);
  let cdOffset = v.getUint32(eocd + 16, true);

  const loc = eocd - 20;
  if (loc >= 0 && v.getUint32(loc, true) === ZIP64_LOCATOR) {
    const z = Number(v.getBigUint64(loc + 8, true)) - base;
    if (z >= 0 && z + 56 <= n && v.getUint32(z, true) === ZIP64_EOCD) {
      count = Number(v.getBigUint64(z + 32, true));
      cdSize = Number(v.getBigUint64(z + 40, true));
      cdOffset = Number(v.getBigUint64(z + 48, true));
    }
  }
  cdOffset -= base;
  if (count > limits.maxEntries) throw new ToolError("too_many_entries", { detail: String(count) });

  // Archives with data prepended (e.g. self-extractors) have offsets shifted.
  const cdEnd = loc >= 0 && v.getUint32(loc, true) === ZIP64_LOCATOR ? loc : eocd;
  let prefix = 0;
  if (cdOffset + cdSize !== cdEnd && cdEnd - cdSize >= 0 && v.getUint32(cdEnd - cdSize, true) === CENTRAL) {
    prefix = cdEnd - cdSize - cdOffset;
  }

  const entries: ZipEntry[] = [];
  let p = cdOffset + prefix;
  for (let index = 0; index < count; index++) {
    if (p < 0 || p + 46 > n || v.getUint32(p, true) !== CENTRAL) corrupt(`central entry ${index}`);
    const flags = v.getUint16(p + 8, true);
    const method = v.getUint16(p + 10, true);
    const time = v.getUint16(p + 12, true);
    const date = v.getUint16(p + 14, true);
    const crc = v.getUint32(p + 16, true);
    let compressedSize = v.getUint32(p + 20, true);
    let size = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    let offset = v.getUint32(p + 42, true);
    const nameBytes = data.subarray(p + 46, p + 46 + nameLen);
    let rawName = flags & 0x800 ? utf8.decode(nameBytes) : decodeCp437(nameBytes);

    // Extra fields: ZIP64 sizes/offset, Info-ZIP Unicode Path.
    let e = p + 46 + nameLen;
    const extraEnd = e + extraLen;
    while (e + 4 <= extraEnd && extraEnd <= n) {
      const id = v.getUint16(e, true);
      const len = v.getUint16(e + 2, true);
      let f = e + 4;
      if (id === 0x0001) {
        if (size === 0xffffffff && f + 8 <= e + 4 + len) {
          size = Number(v.getBigUint64(f, true));
          f += 8;
        }
        if (compressedSize === 0xffffffff && f + 8 <= e + 4 + len) {
          compressedSize = Number(v.getBigUint64(f, true));
          f += 8;
        }
        if (offset === 0xffffffff && f + 8 <= e + 4 + len) offset = Number(v.getBigUint64(f, true));
      } else if (id === 0x7075 && len > 5 && data[f] === 1) {
        rawName = utf8.decode(data.subarray(f + 5, e + 4 + len));
      }
      e += 4 + len;
    }

    const encrypted = (flags & 1) === 1;
    const path = safePath(rawName);
    const dir = rawName.endsWith("/") || rawName.endsWith("\\");
    entries.push({
      index,
      path: dir && path && !path.endsWith("/") ? `${path}/` : path,
      rawName,
      dir,
      size,
      compressedSize,
      method,
      encrypted,
      supported: !encrypted && (method === 0 || method === 8),
      crc,
      modified: dosDate(time, date),
      offset: offset + prefix,
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return { entries, prefix };
}

/** Extract one entry's bytes, checking its size and CRC-32. */
export function extractEntry(data: Uint8Array, entry: ZipEntry, onProgress?: (done: number) => void): Uint8Array {
  if (entry.encrypted) throw new ToolError("encrypted_entry");
  if (!entry.supported) throw new ToolError("unsupported_method", { detail: String(entry.method) });
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const h = entry.offset;
  if (h + 30 > data.length || v.getUint32(h, true) !== LOCAL) corrupt(`local header ${entry.index}`);
  const start = h + 30 + v.getUint16(h + 26, true) + v.getUint16(h + 28, true);
  const end = start + entry.compressedSize;
  if (end > data.length) corrupt(`entry ${entry.index} truncated`);
  const raw = data.subarray(start, end);

  let out: Uint8Array;
  if (entry.method === 0) {
    if (raw.length !== entry.size) corrupt(`stored size ${entry.index}`);
    out = raw.slice();
  } else {
    out = new Uint8Array(entry.size);
    let written = 0;
    const inflater = new Inflate((chunk) => {
      if (written + chunk.length > entry.size) throw new ToolError("corrupt_archive", { detail: `entry ${entry.index} larger than declared` });
      out.set(chunk, written);
      written += chunk.length;
    });
    const STEP = 1 << 20;
    try {
      for (let i = 0; i < raw.length; i += STEP) {
        inflater.push(raw.subarray(i, Math.min(raw.length, i + STEP)), i + STEP >= raw.length);
        onProgress?.(written);
      }
      if (raw.length === 0) inflater.push(new Uint8Array(0), true);
    } catch (err) {
      if (err instanceof ToolError) throw err;
      corrupt(`inflate ${entry.index}: ${String(err)}`);
    }
    if (written !== entry.size) corrupt(`entry ${entry.index} smaller than declared`);
  }
  if (crc32(out) !== entry.crc) corrupt(`crc ${entry.index}`);
  return out;
}
