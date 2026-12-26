/**
 * 7z writer (own code). Files are compressed with our LZMA encoder (tools/archive/lzma-encoder),
 * solid (several files per block) or one block per file, and optionally encrypted with 7-Zip's
 * AES-256 (7zAES), file names included when asked. The header is LZMA-compressed like 7-Zip's.
 * Blocks that don't shrink are stored. Archives open in 7-Zip, Keka, PeaZip, p7zip and our reader.
 */
import { ToolError } from "@/lib/validation/errors";
import { dictionaryFor, encodeLzma, LZMA_LEVELS, lzmaProps } from "./lzma-encoder";
import { SIGNATURE, sevenZipKey } from "./sevenzip";
import { crc32 } from "./zip-reader";

export type SevenZipLevel = "store" | "fast" | "normal" | "max";

export interface SevenZipInput {
  /** Path inside the archive, "/" between folders. */
  path: string;
  /** Contents; folders have none. */
  file: Blob | null;
  lastModified: number;
}

export interface SevenZipOptions {
  level: SevenZipLevel;
  /** Several files per compressed block: smaller archives, slower single-file extraction. */
  solid: boolean;
  password?: string;
  /** Encrypt the list of files too (needs a password). */
  encryptNames?: boolean;
}

/** Largest solid block of input, and the largest LZMA dictionary per level. */
export const SOLID_BLOCK = 64 * 1024 * 1024;
const MAX_DICT: Record<Exclude<SevenZipLevel, "store">, number> = { fast: 4 << 20, normal: 16 << 20, max: 32 << 20 };
/** 2^19 rounds, as 7-Zip uses. */
const AES_CYCLES = 19;

/* ---------- bytes ---------- */

class Out {
  private buf = new Uint8Array(1024);
  length = 0;
  private room(n: number) {
    if (this.length + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.length + n) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
  }
  byte(b: number) {
    this.room(1);
    this.buf[this.length++] = b;
  }
  bytes(b: Uint8Array) {
    this.room(b.length);
    this.buf.set(b, this.length);
    this.length += b.length;
  }
  u32(v: number) {
    for (let i = 0; i < 4; i++) this.byte((v >>> (8 * i)) & 0xff);
  }
  /** 7z's variable-length number: leading one bits in the first byte count the extra bytes. */
  number(v: number) {
    if (!Number.isSafeInteger(v) || v < 0) throw new ToolError("unknown", { detail: "7z number out of range" });
    let extra = 0;
    while (extra < 8 && v >= 2 ** (7 * (extra + 1))) extra++;
    const low = extra === 8 ? v : v % 2 ** (8 * extra);
    const high = extra === 8 ? 0 : Math.floor(v / 2 ** (8 * extra));
    this.byte(((0xff00 >> extra) & 0xff) | high);
    for (let i = 0; i < extra; i++) this.byte(Math.floor(low / 2 ** (8 * i)) & 0xff);
  }
  bits(values: boolean[]) {
    for (let i = 0; i < values.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) if (values[i + j]) b |= 0x80 >> j;
      this.byte(b);
    }
  }
  /** A file property: id, size, then its data. */
  property(id: number, data: Out) {
    this.number(id);
    this.number(data.length);
    this.bytes(data.done());
  }
  done(): Uint8Array {
    return this.buf.subarray(0, this.length);
  }
}

const K = { End: 0, Header: 1, MainStreamsInfo: 4, FilesInfo: 5, PackInfo: 6, UnpackInfo: 7, SubStreamsInfo: 8, Size: 9, CRC: 10, Folder: 11, CodersUnpackSize: 12, NumUnpackStream: 13, EmptyStream: 14, EmptyFile: 15, Name: 17, MTime: 20, WinAttributes: 21, EncodedHeader: 23 };

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** FILETIME (100 ns since 1601) of a JavaScript time, exactly, as two 32-bit halves. */
function filetime(ms: number): [number, number] {
  const t = Math.max(0, Math.round(ms) + 11_644_473_600_000);
  const tLo = t % 2 ** 32;
  const tHi = Math.floor(t / 2 ** 32);
  const lo = tLo * 10_000;
  return [lo % 2 ** 32, tHi * 10_000 + Math.floor(lo / 2 ** 32)];
}

/* ---------- coders ---------- */

interface Coder {
  id: number[];
  props?: Uint8Array;
}

/** One compressed block: its coders (first one gives the data), packed bytes and sizes. */
interface Block {
  coders: Coder[];
  packed: Uint8Array[];
  packedSize: number;
  /** Output size of each coder, in coder order. */
  unpackSizes: number[];
}

async function aesKey(password: string): Promise<CryptoKey> {
  const raw = await sevenZipKey(password, new Uint8Array(0), AES_CYCLES);
  return crypto.subtle.importKey("raw", raw as Uint8Array<ArrayBuffer>, "AES-CBC", false, ["encrypt"]);
}

/**
 * AES-256-CBC without padding: the input is filled with zeros to whole blocks and encrypted in
 * pieces, each chained to the last, dropping the padding block Web Crypto adds to each piece.
 */
async function aesEncrypt(key: CryptoKey, iv: Uint8Array, parts: Uint8Array[], size: number): Promise<Uint8Array[]> {
  const PIECE = 16 << 20;
  const padded = Math.ceil(size / 16) * 16;
  const out: Uint8Array[] = [];
  let chain = iv;
  let piece = new Uint8Array(Math.min(PIECE, padded));
  let fill = 0;
  let left = padded;
  const flush = async () => {
    const enc = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv: chain as Uint8Array<ArrayBuffer> }, key, piece.subarray(0, fill) as Uint8Array<ArrayBuffer>));
    const body = enc.subarray(0, fill);
    out.push(body);
    chain = body.slice(fill - 16);
    left -= fill;
    piece = new Uint8Array(Math.min(PIECE, left));
    fill = 0;
  };
  for (const part of parts) {
    let at = 0;
    while (at < part.length) {
      const n = Math.min(part.length - at, piece.length - fill);
      piece.set(part.subarray(at, at + n), fill);
      fill += n;
      at += n;
      if (fill === piece.length) await flush();
    }
  }
  // Zeros fill the last block; the piece was allocated zeroed.
  if (left > 0) {
    fill = piece.length;
    await flush();
  }
  return out;
}

const LZMA_ID = [3, 1, 1];
const COPY_ID = [0];
const AES_ID = [6, 0xf1, 7, 1];

async function compressBlock(data: Uint8Array, level: SevenZipLevel, key: CryptoKey | null, progress: (done: number) => void): Promise<Block> {
  let coders: Coder[];
  let packed: Uint8Array[];
  let packedSize: number;
  if (level === "store") {
    coders = [];
    packed = [data];
    packedSize = data.length;
  } else {
    const dict = dictionaryFor(data.length, MAX_DICT[level]);
    const parts = encodeLzma(data, LZMA_LEVELS[level], dict, progress);
    const size = parts.reduce((n, p) => n + p.length, 0);
    if (size >= data.length) {
      // Didn't shrink: stored instead.
      coders = [];
      packed = [data];
      packedSize = data.length;
    } else {
      coders = [{ id: LZMA_ID, props: lzmaProps(dict) }];
      packed = parts;
      packedSize = size;
    }
  }
  progress(data.length);
  const unpackSizes = coders.length ? [data.length] : [];
  if (key) {
    const iv = crypto.getRandomValues(new Uint8Array(16));
    packed = await aesEncrypt(key, iv, packed, packedSize);
    unpackSizes.push(packedSize);
    packedSize = Math.ceil(packedSize / 16) * 16;
    // Properties: cycles with "IV present", then IV size - 1, then the IV.
    coders.push({ id: AES_ID, props: Uint8Array.from([AES_CYCLES | 0x40, 0x0f, ...iv]) });
  }
  if (!coders.length) {
    coders = [{ id: COPY_ID }];
    unpackSizes.push(data.length);
  }
  return { coders, packed, packedSize, unpackSizes };
}

/** Coders of one folder; each coder's input is the next coder's output (bind pairs), the last one reads the packed stream. */
function writeFolder(o: Out, b: Block) {
  o.number(b.coders.length);
  for (const c of b.coders) {
    o.byte(c.id.length | (c.props ? 0x20 : 0));
    for (const x of c.id) o.byte(x);
    if (c.props) {
      o.number(c.props.length);
      o.bytes(c.props);
    }
  }
  // Coder i's input stream (index i) comes from coder i+1's output stream (index i+1).
  for (let i = 0; i + 1 < b.coders.length; i++) {
    o.number(i);
    o.number(i + 1);
  }
  // One packed stream, implied.
}

function writeStreams(o: Out, packPos: number, blocks: Block[], crcs: (number | null)[]) {
  o.byte(K.PackInfo);
  o.number(packPos);
  o.number(blocks.length);
  o.byte(K.Size);
  for (const b of blocks) o.number(b.packedSize);
  o.byte(K.End);
  o.byte(K.UnpackInfo);
  o.byte(K.Folder);
  o.number(blocks.length);
  o.byte(0);
  for (const b of blocks) writeFolder(o, b);
  o.byte(K.CodersUnpackSize);
  for (const b of blocks) for (const s of b.unpackSizes) o.number(s);
  if (crcs.some((c) => c !== null)) {
    o.byte(K.CRC);
    o.byte(1);
    for (const c of crcs) o.u32(c ?? 0);
  }
  o.byte(K.End);
}

/* ---------- archive ---------- */

interface Entry {
  path: string;
  file: Blob | null;
  modified: number;
  dir: boolean;
  size: number;
}

/** Folders implied by file paths, then everything sorted so each folder comes before its contents. */
function entriesOf(inputs: SevenZipInput[]): Entry[] {
  const byPath = new Map<string, Entry>();
  for (const i of inputs) {
    const path = i.path.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    if (!path) continue;
    const parts = path.split("/");
    for (let k = 1; k < parts.length; k++) {
      const dir = parts.slice(0, k).join("/");
      const known = byPath.get(dir);
      if (!known) byPath.set(dir, { path: dir, file: null, modified: i.lastModified, dir: true, size: 0 });
      else if (known.dir) known.modified = Math.max(known.modified, i.lastModified);
    }
    const dir = i.file === null;
    const existing = byPath.get(path);
    if (existing && !(existing.dir && dir)) throw new ToolError("unknown", { detail: `duplicate path ${path}` });
    byPath.set(path, { path, file: i.file, modified: i.lastModified, dir, size: i.file?.size ?? 0 });
  }
  return [...byPath.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export interface SevenZipResult {
  blob: Blob;
  files: number;
  folders: number;
  /** Input bytes and how many of them ended up stored (not compressible). */
  size: number;
}

/**
 * Builds a 7z archive. `progress(done, total)` counts input bytes.
 */
export async function create7z(inputs: SevenZipInput[], options: SevenZipOptions, progress: (done: number, total: number) => void = () => {}): Promise<SevenZipResult> {
  const entries = entriesOf(inputs);
  if (!entries.length) throw new ToolError("empty_file");
  const password = options.password || undefined;
  const key = password ? await aesKey(password) : null;
  const streams = entries.filter((e) => !e.dir && e.size > 0);
  const total = streams.reduce((n, e) => n + e.size, 0);

  // Group files into blocks: one per file, or solid runs up to SOLID_BLOCK.
  const groups: Entry[][] = [];
  for (const e of streams) {
    const last = groups[groups.length - 1];
    const lastSize = last ? last.reduce((n, x) => n + x.size, 0) : 0;
    if (options.solid && options.level !== "store" && last && lastSize + e.size <= SOLID_BLOCK) last.push(e);
    else groups.push([e]);
  }

  const blocks: Block[] = [];
  const crcs: number[] = [];
  let done = 0;
  for (const group of groups) {
    const parts: Uint8Array[] = [];
    for (const e of group) {
      const bytes = new Uint8Array(await e.file!.arrayBuffer());
      if (bytes.length !== e.size) throw new ToolError("unknown", { detail: "file changed while reading" });
      crcs.push(crc32(bytes));
      parts.push(bytes);
    }
    const data = parts.length === 1 ? parts[0]! : join(parts);
    parts.length = 0;
    const start = done;
    blocks.push(await compressBlock(data, options.level, key, (d) => progress(start + d, total)));
    done += data.length;
  }

  // Header.
  const h = new Out();
  h.byte(K.Header);
  if (blocks.length) {
    h.byte(K.MainStreamsInfo);
    writeStreams(h, 0, blocks, blocks.map(() => null));
    h.byte(K.SubStreamsInfo);
    if (groups.some((g) => g.length !== 1)) {
      h.byte(K.NumUnpackStream);
      for (const g of groups) h.number(g.length);
      h.byte(K.Size);
      for (const g of groups) for (let i = 0; i + 1 < g.length; i++) h.number(g[i]!.size);
    }
    h.byte(K.CRC);
    h.byte(1);
    for (const c of crcs) h.u32(c);
    h.byte(K.End);
    h.byte(K.End);
  }
  // Files: those with data first in block order, as their streams are numbered, then empty ones.
  const ordered = [...streams, ...entries.filter((e) => e.dir || e.size === 0)];
  h.byte(K.FilesInfo);
  h.number(ordered.length);
  const empty = ordered.map((e) => e.dir || e.size === 0);
  if (empty.some(Boolean)) {
    const p = new Out();
    p.bits(empty);
    h.property(K.EmptyStream, p);
    const emptyFiles = ordered.filter((e) => e.dir || e.size === 0).map((e) => !e.dir);
    if (emptyFiles.some(Boolean)) {
      const q = new Out();
      q.bits(emptyFiles);
      h.property(K.EmptyFile, q);
    }
  }
  const names = new Out();
  names.byte(0);
  for (const e of ordered) {
    for (let i = 0; i < e.path.length; i++) {
      const c = e.path.charCodeAt(i);
      names.byte(c & 0xff);
      names.byte(c >> 8);
    }
    names.byte(0);
    names.byte(0);
  }
  h.property(K.Name, names);
  const times = new Out();
  times.byte(1);
  times.byte(0);
  for (const e of ordered) {
    const [lo, hi] = filetime(e.modified);
    times.u32(lo);
    times.u32(hi);
  }
  h.property(K.MTime, times);
  const attrs = new Out();
  attrs.byte(1);
  attrs.byte(0);
  // FILE_ATTRIBUTE_DIRECTORY or FILE_ATTRIBUTE_ARCHIVE.
  for (const e of ordered) attrs.u32(e.dir ? 0x10 : 0x20);
  h.property(K.WinAttributes, attrs);
  h.byte(K.End);
  h.byte(K.End);
  const plainHeader = h.done();

  // The header is compressed (and encrypted when names are hidden) into one more block.
  const packedTotal = blocks.reduce((n, b) => n + b.packedSize, 0);
  let headerBlock: Block | null = null;
  let nextHeader = plainHeader;
  if (plainHeader.length > 64 || (key && options.encryptNames)) {
    headerBlock = await compressBlock(plainHeader, "normal", key && options.encryptNames ? key : null, () => {});
    const e = new Out();
    e.byte(K.EncodedHeader);
    writeStreams(e, packedTotal, [headerBlock], [crc32(plainHeader)]);
    e.byte(K.End);
    nextHeader = e.done();
  }

  const start = new Uint8Array(32);
  start.set(SIGNATURE);
  start[7] = 4;
  const view = new DataView(start.buffer);
  const offset = packedTotal + (headerBlock?.packedSize ?? 0);
  view.setUint32(12, offset % 2 ** 32, true);
  view.setUint32(16, Math.floor(offset / 2 ** 32), true);
  view.setUint32(20, nextHeader.length, true);
  view.setUint32(28, crc32(nextHeader), true);
  view.setUint32(8, crc32(start.subarray(12, 32)), true);

  const parts: BlobPart[] = [start as Uint8Array<ArrayBuffer>];
  for (const b of blocks) for (const p of b.packed) parts.push(p as Uint8Array<ArrayBuffer>);
  if (headerBlock) for (const p of headerBlock.packed) parts.push(p as Uint8Array<ArrayBuffer>);
  parts.push(nextHeader as Uint8Array<ArrayBuffer>);
  progress(total, total);
  return { blob: new Blob(parts, { type: "application/x-7z-compressed" }), files: entries.filter((e) => !e.dir).length, folders: entries.filter((e) => e.dir).length, size: total };
}
