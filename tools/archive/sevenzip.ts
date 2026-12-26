/**
 * 7z archive reader (own code, after the 7z format description in the LZMA SDK): the signature
 * header, plain and compressed (and encrypted) headers, folders of chained coders, solid blocks
 * split into files, names, times and attributes, CRC checks.
 *
 * Coders read: Copy, LZMA, LZMA2, Deflate (fflate), the BCJ, BCJ2, ARM, ARMT, ARM64, PPC, SPARC
 * and Delta filters, and 7zAES (AES-256 with 7-Zip's SHA-256 key derivation, through Web Crypto).
 * Not read: PPMd, BZip2, Deflate64, IA64, RISC-V and multi-volume archives; such files are listed
 * and marked.
 */
import { inflateSync } from "fflate";
import { ToolError } from "@/lib/validation/errors";
import { arm64Decode, armDecode, armThumbDecode, bcj2Decode, deltaDecode, ppcDecode, sparcDecode, x86Decode } from "./branch-filters";
import { decodeLzma, decodeLzma2 } from "./lzma";
import { crc32, safePath } from "./zip-reader";

export const SIGNATURE = [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c];

export function is7z(head: Uint8Array): boolean {
  return SIGNATURE.every((b, i) => head[i] === b);
}

/** Largest solid block decoded in memory. */
export const MAX_FOLDER_BYTES = 2 * 1024 ** 3 - 1;

interface Coder {
  id: string;
  inStreams: number;
  outStreams: number;
  props: Uint8Array;
}

export interface Folder {
  coders: Coder[];
  bindPairs: { inIndex: number; outIndex: number }[];
  packedStreams: number[];
  /** Size of each coder output stream, in coder order. */
  unpackSizes: number[];
  crc: number | null;
  /** Index of the folder's first packed stream in the archive. */
  firstPack: number;
}

export interface SevenZipEntry {
  index: number;
  /** Safe relative path, "/"-separated; folders end with "/". */
  path: string;
  rawName: string;
  dir: boolean;
  size: number;
  modified: Date | null;
  crc: number | null;
  /** Folder (solid block) holding the data, and where in its output the file starts; -1 for empty files and folders. */
  folder: number;
  offset: number;
  encrypted: boolean;
  /** Names of the coders, for display ("LZMA2", "BCJ", "7zAES"). */
  methods: string[];
  /** Whether this reader can decode it. */
  supported: boolean;
  /** Anti-items (deletions in update archives) are listed but not extracted. */
  anti: boolean;
}

export interface SevenZipArchive {
  data: Uint8Array;
  folders: Folder[];
  packPos: number;
  packSizes: number[];
  entries: SevenZipEntry[];
  /** Headers were encrypted (a password was needed to list the files). */
  headerEncrypted: boolean;
}

const METHOD_NAMES: Record<string, string> = {
  "00": "Copy",
  "03": "Delta",
  "04": "x86",
  "21": "LZMA2",
  "030101": "LZMA",
  "03030103": "BCJ",
  "0303011b": "BCJ2",
  "03030205": "PPC",
  "03030401": "IA64",
  "03030501": "ARM",
  "03030701": "ARMT",
  "03030805": "SPARC",
  "0a": "ARM64",
  "0b": "RISCV",
  "030401": "PPMd",
  "040108": "Deflate",
  "040109": "Deflate64",
  "040202": "BZip2",
  "06f10701": "7zAES",
};
const SUPPORTED = new Set(["00", "03", "21", "030101", "03030103", "0303011b", "03030205", "03030501", "03030701", "03030805", "0a", "040108", "06f10701"]);
export const AES_ID = "06f10701";

export const methodName = (id: string) => METHOD_NAMES[id] ?? `0x${id}`;

function corrupt(detail: string): never {
  throw new ToolError("corrupt_archive", { detail });
}

/* ---------- header parsing ---------- */

class Reader {
  pos = 0;
  constructor(
    readonly b: Uint8Array,
    pos = 0,
  ) {
    this.pos = pos;
  }
  byte(): number {
    if (this.pos >= this.b.length) corrupt("header ended");
    return this.b[this.pos++]!;
  }
  /** 7z variable-length number: leading one bits of the first byte say how many bytes follow. */
  number(): number {
    const first = this.byte();
    let mask = 0x80;
    let value = 0;
    for (let i = 0; i < 8; i++) {
      if ((first & mask) === 0) return value + (first & (mask - 1)) * 2 ** (8 * i);
      value += this.byte() * 2 ** (8 * i);
      mask >>= 1;
    }
    return value;
  }
  uint32(): number {
    const v = (this.b[this.pos]! | (this.b[this.pos + 1]! << 8) | (this.b[this.pos + 2]! << 16) | (this.b[this.pos + 3]! << 24)) >>> 0;
    if (this.pos + 4 > this.b.length) corrupt("header ended");
    this.pos += 4;
    return v;
  }
  uint64(): number {
    return this.uint32() + this.uint32() * 2 ** 32;
  }
  bytes(n: number): Uint8Array {
    if (this.pos + n > this.b.length) corrupt("header ended");
    const out = this.b.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }
  bits(n: number): boolean[] {
    const out: boolean[] = [];
    let byte = 0;
    for (let i = 0; i < n; i++) {
      if (i % 8 === 0) byte = this.byte();
      out.push((byte & (0x80 >> i % 8)) !== 0);
    }
    return out;
  }
  /** "All defined" byte, then a bit vector when not all are. */
  defined(n: number): boolean[] {
    return this.byte() ? new Array<boolean>(n).fill(true) : this.bits(n);
  }
  digests(n: number): (number | null)[] {
    const def = this.defined(n);
    return def.map((d) => (d ? this.uint32() : null));
  }
}

const P = { End: 0, Header: 1, ArchiveProperties: 2, AdditionalStreams: 3, MainStreams: 4, FilesInfo: 5, PackInfo: 6, UnpackInfo: 7, SubStreams: 8, Size: 9, Crc: 10, Folder: 11, CodersUnpackSize: 12, NumUnpackStream: 13, EmptyStream: 14, EmptyFile: 15, Anti: 16, Name: 17, CTime: 18, ATime: 19, MTime: 20, Attributes: 21, Comment: 22, EncodedHeader: 23, StartPos: 24, Dummy: 25 } as const;

interface StreamsInfo {
  packPos: number;
  packSizes: number[];
  folders: Folder[];
  /** Per folder: sizes and CRCs of the files (substreams) in it. */
  subSizes: number[][];
  subCrcs: (number | null)[][];
}

function readFolder(r: Reader): Omit<Folder, "unpackSizes" | "crc" | "firstPack"> {
  const n = r.number();
  if (n < 1 || n > 64) corrupt("coders");
  const coders: Coder[] = [];
  let totalIn = 0;
  let totalOut = 0;
  for (let i = 0; i < n; i++) {
    const flag = r.byte();
    if (flag & 0x80) corrupt("alternative coder methods");
    const id = Array.from(r.bytes(flag & 0x0f), (b) => b.toString(16).padStart(2, "0")).join("") || "00";
    const complex = (flag & 0x10) !== 0;
    const inStreams = complex ? r.number() : 1;
    const outStreams = complex ? r.number() : 1;
    const props = flag & 0x20 ? r.bytes(r.number()) : new Uint8Array(0);
    if (inStreams > 64 || outStreams > 64) corrupt("coder streams");
    coders.push({ id, inStreams, outStreams, props });
    totalIn += inStreams;
    totalOut += outStreams;
  }
  const bindPairs: Folder["bindPairs"] = [];
  for (let i = 0; i < totalOut - 1; i++) bindPairs.push({ inIndex: r.number(), outIndex: r.number() });
  const packedCount = totalIn - bindPairs.length;
  if (packedCount < 1) corrupt("packed streams");
  const packedStreams: number[] = [];
  if (packedCount === 1) {
    for (let i = 0; i < totalIn; i++)
      if (!bindPairs.some((p) => p.inIndex === i)) {
        packedStreams.push(i);
        break;
      }
  } else for (let i = 0; i < packedCount; i++) packedStreams.push(r.number());
  return { coders, bindPairs, packedStreams };
}

function readStreamsInfo(r: Reader): StreamsInfo {
  const info: StreamsInfo = { packPos: 0, packSizes: [], folders: [], subSizes: [], subCrcs: [] };
  let id = r.byte();
  if (id === P.PackInfo) {
    info.packPos = r.number();
    const n = r.number();
    for (;;) {
      id = r.byte();
      if (id === P.End) break;
      if (id === P.Size) for (let i = 0; i < n; i++) info.packSizes.push(r.number());
      else if (id === P.Crc) r.digests(n);
      else corrupt("pack info");
    }
    id = r.byte();
  }
  if (id === P.UnpackInfo) {
    if (r.byte() !== P.Folder) corrupt("unpack info");
    const n = r.number();
    if (n > 1_000_000) corrupt("folders");
    if (r.byte() !== 0) corrupt("external folders");
    const raw = Array.from({ length: n }, () => readFolder(r));
    if (r.byte() !== P.CodersUnpackSize) corrupt("unpack sizes");
    let firstPack = 0;
    for (const f of raw) {
      const outs = f.coders.reduce((s, c) => s + c.outStreams, 0);
      const unpackSizes = Array.from({ length: outs }, () => r.number());
      info.folders.push({ ...f, unpackSizes, crc: null, firstPack });
      firstPack += f.packedStreams.length;
    }
    for (;;) {
      id = r.byte();
      if (id === P.End) break;
      if (id === P.Crc) r.digests(n).forEach((c, i) => (info.folders[i]!.crc = c));
      else corrupt("unpack info");
    }
    id = r.byte();
  }
  // Without substream info every folder is one file.
  info.subSizes = info.folders.map((f) => [folderSize(f)]);
  info.subCrcs = info.folders.map((f) => [f.crc]);
  if (id === P.SubStreams) {
    const counts = info.folders.map(() => 1);
    id = r.byte();
    if (id === P.NumUnpackStream) {
      for (let i = 0; i < counts.length; i++) counts[i] = r.number();
      id = r.byte();
    }
    if (id === P.Size) {
      info.subSizes = info.folders.map((f, i) => {
        if (counts[i] === 0) return [];
        const sizes: number[] = [];
        let sum = 0;
        for (let k = 0; k < counts[i]! - 1; k++) {
          const s = r.number();
          sizes.push(s);
          sum += s;
        }
        const total = folderSize(f);
        if (sum > total) corrupt("substream sizes");
        sizes.push(total - sum);
        return sizes;
      });
      id = r.byte();
    } else info.subSizes = info.folders.map((f, i) => (counts[i] === 0 ? [] : counts[i] === 1 ? [folderSize(f)] : corrupt("substream sizes")));
    // CRCs are listed for every file except single-file folders whose folder CRC is known.
    info.subCrcs = info.folders.map((f, i) => (counts[i] === 1 && f.crc !== null ? [f.crc] : new Array<number | null>(counts[i]!).fill(null)));
    if (id === P.Crc) {
      const missing = info.folders.reduce((s, f, i) => s + (counts[i] === 1 && f.crc !== null ? 0 : counts[i]!), 0);
      const digests = r.digests(missing);
      let k = 0;
      info.folders.forEach((f, i) => {
        if (counts[i] === 1 && f.crc !== null) return;
        for (let j = 0; j < counts[i]!; j++) info.subCrcs[i]![j] = digests[k++] ?? null;
      });
      id = r.byte();
    }
    if (id !== P.End) corrupt("substreams");
    id = r.byte();
  }
  if (id !== P.End) corrupt("streams info");
  return info;
}

/** The folder's final output: the coder output no bind pair consumes. */
function mainOut(f: Folder): number {
  const outs = f.unpackSizes.length;
  for (let i = 0; i < outs; i++) if (!f.bindPairs.some((p) => p.outIndex === i)) return i;
  return corrupt("folder output");
}

export function folderSize(f: Folder): number {
  return f.unpackSizes[mainOut(f)] ?? 0;
}

function filetime(lo: number, hi: number): Date | null {
  const ms = (hi * 2 ** 32 + lo) / 10_000 - 11_644_473_600_000;
  return lo === 0 && hi === 0 ? null : Number.isFinite(ms) && Math.abs(ms) < 8.64e15 ? new Date(ms) : null;
}

/* ---------- coders ---------- */

/** 7-Zip's key: SHA-256 over 2^cycles rounds of salt, UTF-16LE password and a 64-bit counter. */
export async function sevenZipKey(password: string, salt: Uint8Array, cycles: number): Promise<Uint8Array> {
  const pw = new Uint8Array(password.length * 2);
  for (let i = 0; i < password.length; i++) {
    pw[i * 2] = password.charCodeAt(i) & 0xff;
    pw[i * 2 + 1] = password.charCodeAt(i) >> 8;
  }
  if (cycles === 0x3f) {
    const key = new Uint8Array(32);
    key.set(salt.subarray(0, 32));
    key.set(pw.subarray(0, 32 - Math.min(32, salt.length)), Math.min(32, salt.length));
    return key;
  }
  const round = salt.length + pw.length + 8;
  const rounds = 2 ** cycles;
  if (rounds * round > 512 * 1024 ** 2) throw new ToolError("unsupported_method", { detail: "key derivation too large" });
  const buf = new Uint8Array(rounds * round);
  for (let i = 0; i < rounds; i++) {
    const at = i * round;
    buf.set(salt, at);
    buf.set(pw, at + salt.length);
    const c = at + salt.length + pw.length;
    buf[c] = i & 0xff;
    buf[c + 1] = (i >>> 8) & 0xff;
    buf[c + 2] = (i >>> 16) & 0xff;
    buf[c + 3] = (i >>> 24) & 0xff;
  }
  return new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
}

/** AES-256-CBC without padding, through Web Crypto (which expects padding: a block of it is forged and appended). */
async function aesCbcDecrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  if (data.length === 0) return data;
  if (data.length % 16) corrupt("aes size");
  const k = await crypto.subtle.importKey("raw", key as Uint8Array<ArrayBuffer>, "AES-CBC", false, ["encrypt", "decrypt"]);
  const last = data.slice(data.length - 16);
  const pad = new Uint8Array(16).fill(16);
  const extra = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv: last }, k, pad)).subarray(0, 16);
  const joined = new Uint8Array(data.length + 16);
  joined.set(data);
  joined.set(extra, data.length);
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-CBC", iv: iv as Uint8Array<ArrayBuffer> }, k, joined));
}

async function aesDecode(props: Uint8Array, input: Uint8Array, size: number, password: string | undefined): Promise<Uint8Array> {
  if (password === undefined) throw new ToolError("encrypted", { detail: "password required" });
  if (props.length < 1) corrupt("aes properties");
  const b0 = props[0]!;
  const cycles = b0 & 0x3f;
  let salt = new Uint8Array(0);
  const iv = new Uint8Array(16);
  if (b0 & 0xc0) {
    const b1 = props[1] ?? 0;
    const saltSize = ((b0 >> 7) & 1) + (b1 >> 4);
    const ivSize = ((b0 >> 6) & 1) + (b1 & 0x0f);
    if (2 + saltSize + ivSize > props.length) corrupt("aes properties");
    salt = props.slice(2, 2 + saltSize);
    iv.set(props.subarray(2 + saltSize, 2 + saltSize + ivSize));
  }
  if (cycles > 24 && cycles !== 0x3f) throw new ToolError("unsupported_method", { detail: "aes cycles" });
  const key = await sevenZipKey(password, salt, cycles);
  const plain = await aesCbcDecrypt(key, iv, input);
  if (plain.length < size) corrupt("aes output");
  return plain.subarray(0, size);
}

async function runCoder(c: Coder, inputs: Uint8Array[], size: number, password: string | undefined): Promise<Uint8Array> {
  if (size > MAX_FOLDER_BYTES) throw new ToolError("archive_too_large", { detail: "folder" });
  const input = inputs[0]!;
  const own = () => (input.length === size ? input.slice() : corrupt("filter size"));
  try {
    switch (c.id) {
      case "00":
        return input.length >= size ? input.subarray(0, size) : corrupt("copy size");
      case "030101":
        return decodeLzma(input, c.props, size);
      case "21":
        return decodeLzma2(input, c.props[0] ?? corrupt("lzma2 properties"), size);
      case "040108": {
        const out = inflateSync(input, { out: new Uint8Array(size) });
        return out.length === size ? out : corrupt("deflate size");
      }
      case AES_ID:
        return await aesDecode(c.props, input, size, password);
      case "0303011b":
        return bcj2Decode(inputs[0]!, inputs[1]!, inputs[2]!, inputs[3]!, size);
      case "03": {
        const out = own();
        deltaDecode(out, (c.props[0] ?? 0) + 1);
        return out;
      }
    }
    const filters: Record<string, (b: Uint8Array) => void> = { "03030103": x86Decode, "03030205": ppcDecode, "03030501": armDecode, "03030701": armThumbDecode, "03030805": sparcDecode, "0a": arm64Decode };
    const filter = filters[c.id];
    if (!filter) throw new ToolError("unsupported_method", { detail: methodName(c.id) });
    if (c.props.length >= 4 && (c.props[0]! | c.props[1]! | c.props[2]! | c.props[3]!) !== 0) throw new ToolError("unsupported_method", { detail: "filter start offset" });
    const out = own();
    filter(out);
    return out;
  } catch (e) {
    if (e instanceof ToolError) throw e;
    if (e instanceof RangeError) throw new ToolError("out_of_memory", { detail: e.message });
    throw new ToolError("corrupt_archive", { detail: e instanceof Error ? e.message : String(e) });
  }
}

/** Decodes a folder's output, following its bind pairs from the packed streams. */
export async function decodeFolder(data: Uint8Array, packStart: number, packSizes: number[], f: Folder, password?: string): Promise<Uint8Array> {
  // Byte ranges of this folder's packed streams.
  let at = packStart;
  for (let i = 0; i < f.firstPack; i++) at += packSizes[i]!;
  const packed: Uint8Array[] = [];
  for (let i = 0; i < f.packedStreams.length; i++) {
    const size = packSizes[f.firstPack + i];
    if (size === undefined || at + size > data.length) corrupt("packed stream outside the file");
    packed.push(data.subarray(at, at + size));
    at += size;
  }
  // Global stream numbering: coder k's inputs and outputs follow those of coders before it.
  const inBase: number[] = [];
  const outBase: number[] = [];
  let ni = 0;
  let no = 0;
  for (const c of f.coders) {
    inBase.push(ni);
    outBase.push(no);
    ni += c.inStreams;
    no += c.outStreams;
  }
  const depth = { n: 0 };
  const decodeOut = async (outIndex: number): Promise<Uint8Array> => {
    if (++depth.n > 64) corrupt("coder graph");
    const k = outBase.findIndex((b, i) => outIndex >= b && outIndex < b + f.coders[i]!.outStreams);
    const c = f.coders[k];
    if (!c || c.outStreams !== 1) throw new ToolError("unsupported_method", { detail: "coder outputs" });
    const inputs: Uint8Array[] = [];
    for (let j = 0; j < c.inStreams; j++) {
      const inIndex = inBase[k]! + j;
      const bound = f.bindPairs.find((p) => p.inIndex === inIndex);
      if (bound) inputs.push(await decodeOut(bound.outIndex));
      else {
        const p = f.packedStreams.indexOf(inIndex);
        if (p < 0) corrupt("coder input");
        inputs.push(packed[p]!);
      }
    }
    return runCoder(c, inputs, f.unpackSizes[outIndex]!, password);
  };
  return decodeOut(mainOut(f));
}

/** Coder names, encryption last ("LZMA2 7zAES", "BCJ LZMA2"), as 7-Zip lists them. */
const folderMethods = (f: Folder) => [...f.coders.filter((c) => c.id !== AES_ID), ...f.coders.filter((c) => c.id === AES_ID)].map((c) => methodName(c.id));
const folderSupported = (f: Folder) => f.coders.every((c) => SUPPORTED.has(c.id));
const folderEncrypted = (f: Folder) => f.coders.some((c) => c.id === AES_ID);

/* ---------- the archive ---------- */

export interface OpenOptions {
  password?: string;
  maxEntries: number;
}

/** Reads the archive's headers from the whole file in memory (see read7zHeaders). */
export async function open7z(data: Uint8Array, o: OpenOptions): Promise<SevenZipArchive> {
  return { data, ...(await read7zHeaders(data.length, async (at, len) => data.subarray(at, at + len), o)) };
}

/** Hands out `len` bytes of the archive from offset `at`. */
export type ByteSource = (at: number, len: number) => Promise<Uint8Array>;

/**
 * Reads the headers of an archive of `size` bytes. Only the start header, the headers at the end
 * and, when those are compressed, their packed bytes are read, so a large archive can be listed
 * without loading it. Throws `encrypted` when the headers are encrypted and no password was given,
 * `wrong_password`-like `corrupt_archive` with detail "password" when it doesn't fit.
 */
export async function read7zHeaders(size: number, read: ByteSource, o: OpenOptions): Promise<Omit<SevenZipArchive, "data">> {
  const start = size < 32 ? new Uint8Array(0) : await read(0, 32);
  if (start.length < 32 || !is7z(start)) throw new ToolError("wrong_format");
  const r0 = new Reader(start, 8);
  const startCrc = r0.uint32();
  const nextOffset = r0.uint64();
  const nextSize = r0.uint64();
  const nextCrc = r0.uint32();
  if (crc32(start.subarray(12, 32)) !== startCrc) corrupt("start header crc");
  if (nextSize === 0) return { folders: [], packPos: 0, packSizes: [], entries: [], headerEncrypted: false };
  const headerAt = 32 + nextOffset;
  if (headerAt + nextSize > size) throw new ToolError("corrupt_archive", { detail: "truncated" });
  let header = await read(headerAt, nextSize);
  if (crc32(header) !== nextCrc) corrupt("header crc");
  let headerEncrypted = false;
  // Compressed (and possibly encrypted) headers: decode until a plain header appears.
  for (let n = 0; header[0] === P.EncodedHeader; n++) {
    if (n > 4) corrupt("nested headers");
    const r = new Reader(header, 1);
    const info = readStreamsInfo(r);
    const f = info.folders[0];
    if (!f) corrupt("encoded header");
    if (folderEncrypted(f)) headerEncrypted = true;
    if (!folderSupported(f)) throw new ToolError("unsupported_method", { detail: `header: ${folderMethods(f).join(" ")}` });
    const packedSize = info.packSizes.reduce((a, b) => a + b, 0);
    if (32 + info.packPos + packedSize > size) throw new ToolError("corrupt_archive", { detail: "truncated" });
    let decoded: Uint8Array;
    try {
      decoded = await decodeFolder(await read(32 + info.packPos, packedSize), 0, info.packSizes, f, o.password);
    } catch (e) {
      if (headerEncrypted && e instanceof ToolError && e.code === "corrupt_archive") throw new ToolError("corrupt_archive", { detail: "password" });
      throw e;
    }
    if (f.crc !== null && crc32(decoded) !== f.crc) throw new ToolError("corrupt_archive", { detail: headerEncrypted ? "password" : "header crc" });
    header = decoded;
  }
  const r = new Reader(header);
  if (r.byte() !== P.Header) corrupt("header");
  let id = r.byte();
  if (id === P.ArchiveProperties) {
    for (;;) {
      const t = r.byte();
      if (t === P.End) break;
      r.bytes(r.number());
    }
    id = r.byte();
  }
  if (id === P.AdditionalStreams) {
    readStreamsInfo(r);
    id = r.byte();
  }
  let streams: StreamsInfo = { packPos: 0, packSizes: [], folders: [], subSizes: [], subCrcs: [] };
  if (id === P.MainStreams) {
    streams = readStreamsInfo(r);
    id = r.byte();
  }
  const entries: SevenZipEntry[] = [];
  if (id === P.FilesInfo) {
    const n = r.number();
    if (n > o.maxEntries) throw new ToolError("too_many_entries");
    let emptyStream: boolean[] = new Array<boolean>(n).fill(false);
    let emptyFile: boolean[] = [];
    let anti: boolean[] = [];
    let names: string[] = [];
    let mtimes: (Date | null)[] = [];
    for (;;) {
      const t = r.byte();
      if (t === P.End) break;
      const size = r.number();
      const end = r.pos + size;
      if (end > header.length) corrupt("file property");
      const sub = new Reader(header.subarray(0, end), r.pos);
      const empties = () => emptyStream.filter(Boolean).length;
      switch (t) {
        case P.EmptyStream:
          emptyStream = sub.bits(n);
          break;
        case P.EmptyFile:
          emptyFile = sub.bits(empties());
          break;
        case P.Anti:
          anti = sub.bits(empties());
          break;
        case P.Name: {
          if (sub.byte() !== 0) corrupt("external names");
          const bytes = header.subarray(sub.pos, end);
          const text = new TextDecoder("utf-16le").decode(bytes);
          names = text.split("\0").slice(0, n);
          break;
        }
        case P.MTime: {
          const def = sub.defined(n);
          if (sub.byte() !== 0) corrupt("external times");
          mtimes = def.map((d) => (d ? filetime(sub.uint32(), sub.uint32()) : null));
          break;
        }
        default:
          // Attributes, other times, comments, start positions and padding aren't needed.
          break;
      }
      r.pos = end;
    }
    // Files with data take the folders' substreams in order.
    let folder = 0;
    let sub = 0;
    let offset = 0;
    let emptyIndex = 0;
    for (let i = 0; i < n; i++) {
      const rawName = names[i] ?? `file${i + 1}`;
      if (emptyStream[i]) {
        const isFile = emptyFile[emptyIndex] ?? false;
        const isAnti = anti[emptyIndex] ?? false;
        emptyIndex++;
        // An empty stream that isn't marked as an empty file is a folder.
        const dir = !isFile;
        const path = safePath(dir ? `${rawName}/` : rawName);
        entries.push({ index: i, path, rawName, dir, size: 0, modified: mtimes[i] ?? null, crc: null, folder: -1, offset: 0, encrypted: false, methods: [], supported: true, anti: isAnti });
        continue;
      }
      while (folder < streams.folders.length && sub >= streams.subSizes[folder]!.length) {
        folder++;
        sub = 0;
        offset = 0;
      }
      const f = streams.folders[folder];
      if (!f) corrupt("more files than streams");
      const size = streams.subSizes[folder]![sub]!;
      entries.push({
        index: i,
        path: safePath(rawName),
        rawName,
        dir: false,
        size,
        modified: mtimes[i] ?? null,
        crc: streams.subCrcs[folder]![sub] ?? null,
        folder,
        offset,
        encrypted: folderEncrypted(f),
        methods: folderMethods(f),
        supported: folderSupported(f),
        anti: false,
      });
      offset += size;
      sub++;
    }
    id = r.byte();
  }
  if (id !== P.End) corrupt("header end");
  return { folders: streams.folders, packPos: 32 + streams.packPos, packSizes: streams.packSizes, entries, headerEncrypted };
}

/** Decodes the folders one at a time and hands out files; the last folder stays cached for the next file. */
export class SevenZipExtractor {
  private cached: { folder: number; bytes: Uint8Array } | null = null;
  constructor(
    readonly archive: SevenZipArchive,
    readonly password?: string,
  ) {}

  async folder(index: number): Promise<Uint8Array> {
    if (this.cached?.folder === index) return this.cached.bytes;
    this.cached = null;
    const a = this.archive;
    const f = a.folders[index]!;
    if (!folderSupported(f)) throw new ToolError("unsupported_method", { detail: folderMethods(f).join(" ") });
    let bytes: Uint8Array;
    try {
      bytes = await decodeFolder(a.data, a.packPos, a.packSizes, f, this.password);
    } catch (e) {
      if (folderEncrypted(f) && e instanceof ToolError && e.code === "corrupt_archive") throw new ToolError("corrupt_archive", { detail: "password" });
      throw e;
    }
    if (f.crc !== null && crc32(bytes) !== f.crc) throw new ToolError("corrupt_archive", { detail: folderEncrypted(f) ? "password" : "folder crc" });
    this.cached = { folder: index, bytes };
    return bytes;
  }

  async extract(e: SevenZipEntry): Promise<Uint8Array> {
    if (e.dir || e.folder < 0) return new Uint8Array(0);
    const bytes = await this.folder(e.folder);
    if (e.offset + e.size > bytes.length) corrupt("file outside its block");
    const out = bytes.slice(e.offset, e.offset + e.size);
    if (e.crc !== null && crc32(out) !== e.crc) throw new ToolError("corrupt_archive", { detail: e.encrypted ? "password" : "file crc" });
    return out;
  }
}
