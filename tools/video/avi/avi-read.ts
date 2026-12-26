/**
 * AVI (RIFF) demuxer, own code from Microsoft's AVI and OpenDML specifications: the stream headers
 * and formats of `hdrl`, and where every chunk of every stream is, from the OpenDML indexes (super
 * index and standard indexes, for files over 1 GB), the legacy `idx1`, or a walk through `movi`
 * when the file has neither. Only headers and indexes are read; chunk bytes stay in the file.
 */
import type { ReadAt } from "../container";
import { RemuxError } from "../remux/iso-demux";

export const u16le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
export const u32le = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
export const s32le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24);
export const fourcc = (b: Uint8Array, i: number) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);

/** One chunk of a stream: where its data starts in the file and how long it is. */
export interface AviChunk {
  offset: number;
  size: number;
  /** The index's keyframe flag; true for every chunk when the file has no index. */
  key: boolean;
}

export interface AviStream {
  /** Position in the header list, which names its chunks (`00dc`, `01wb`…). */
  index: number;
  type: "vids" | "auds" | "txts" | string;
  handler: string;
  scale: number;
  rate: number;
  start: number;
  length: number;
  sampleSize: number;
  /** BITMAPINFOHEADER or WAVEFORMATEX, as stored. */
  format: Uint8Array;
  name: string;
  chunks: AviChunk[];
}

export interface AviFile {
  /** Microseconds per frame from the main header. */
  microPerFrame: number;
  streams: AviStream[];
  /** Whether the chunk list came from an index (true) or a walk through the data (false). */
  indexed: boolean;
}

const LIMIT_STREAMS = 32;

/** Reads the headers and indexes of an AVI file. */
export async function demuxAvi(read: ReadAt, size: number, onProgress?: (done: number, total: number) => void): Promise<AviFile> {
  const head = await read(0, 12);
  if (head.length < 12 || fourcc(head, 0) !== "RIFF" || fourcc(head, 8) !== "AVI ") throw new RemuxError("not_supported", "not AVI");
  // The RIFF lists: the first 'AVI ', then 'AVIX' extensions (OpenDML) one after another.
  const riffs: { start: number; end: number }[] = [];
  for (let p = 0; p + 12 <= size && riffs.length < 4096; ) {
    const h = await read(p, 12);
    if (fourcc(h, 0) !== "RIFF") break;
    const len = u32le(h, 4);
    const end = Math.min(size, p + 8 + len);
    riffs.push({ start: p + 12, end });
    if (end <= p + 12) break;
    p = end + (len & 1);
  }
  let microPerFrame = 0;
  const streams: AviStream[] = [];
  const superIndex = new Map<number, { offset: number; size: number }[]>();
  const movis: { start: number; end: number }[] = [];
  let idx1: { start: number; end: number } | null = null;

  for (const [n, riff] of riffs.entries()) {
    for (let p = riff.start; p + 8 <= riff.end; ) {
      const h = await read(p, 12);
      const id = fourcc(h, 0);
      const len = u32le(h, 4);
      const end = Math.min(riff.end, p + 8 + len);
      if (id === "LIST" && fourcc(h, 8) === "movi") movis.push({ start: p + 12, end });
      else if (id === "LIST" && fourcc(h, 8) === "hdrl" && n === 0) {
        const b = await read(p + 12, Math.min(end - p - 12, 16 * 1024 * 1024));
        microPerFrame = readHdrl(b, streams, superIndex);
      } else if (id === "idx1" && n === 0) idx1 = { start: p + 8, end };
      p = p + 8 + len + (len & 1);
      if (len === 0 && id !== "LIST") break;
    }
  }
  if (!streams.length) throw new RemuxError("damaged", "no streams");
  if (!movis.length) throw new RemuxError("damaged", "no movi");

  let indexed = false;
  // OpenDML: each stream's super index lists standard index chunks; their entries give the data.
  if (superIndex.size && streams.every((s) => superIndex.has(s.index) || s.type === "txts")) {
    for (const s of streams) {
      for (const ix of superIndex.get(s.index) ?? []) {
        const b = await read(ix.offset, ix.size);
        readStandardIndex(b, s);
      }
    }
    indexed = streams.some((s) => s.chunks.length);
  }
  if (!indexed && idx1) {
    const entries = await read(idx1.start, idx1.end - idx1.start);
    indexed = readIdx1(entries, streams, movis[0]!.start - 4, size);
  }
  if (!indexed) await walkMovi(read, movis, streams, onProgress);
  return { microPerFrame, streams, indexed };
}

/** The main and stream headers. Returns microseconds per frame. */
function readHdrl(b: Uint8Array, streams: AviStream[], superIndex: Map<number, { offset: number; size: number }[]>): number {
  let micro = 0;
  for (let p = 0; p + 8 <= b.length; ) {
    const id = fourcc(b, p);
    const len = u32le(b, p + 4);
    const s = p + 8;
    const end = Math.min(b.length, s + len);
    if (id === "avih" && len >= 4) micro = u32le(b, s);
    else if (id === "LIST" && fourcc(b, s) === "strl" && streams.length < LIMIT_STREAMS) {
      const stream: AviStream = { index: streams.length, type: "", handler: "", scale: 1, rate: 1, start: 0, length: 0, sampleSize: 0, format: new Uint8Array(0), name: "", chunks: [] };
      for (let q = s + 4; q + 8 <= end; ) {
        const k = fourcc(b, q);
        const n = u32le(b, q + 4);
        const d = q + 8;
        const e = Math.min(end, d + n);
        if (k === "strh" && n >= 36) {
          stream.type = fourcc(b, d);
          stream.handler = fourcc(b, d + 4).replace(/\0/g, " ").trim();
          stream.scale = u32le(b, d + 20) || 1;
          stream.rate = u32le(b, d + 24) || 1;
          stream.start = u32le(b, d + 28);
          stream.length = u32le(b, d + 32);
          stream.sampleSize = u32le(b, d + 44);
        } else if (k === "strf") stream.format = b.slice(d, e);
        else if (k === "strn") stream.name = new TextDecoder().decode(b.subarray(d, e)).replace(/\0[\s\S]*$/, "");
        else if (k === "indx" && n >= 24 && b[d + 3] === 0) {
          // A super index: entries of 16 bytes (64-bit offset, size, duration).
          const count = u32le(b, d + 4);
          const list: { offset: number; size: number }[] = [];
          for (let i = 0; i < count && d + 24 + i * 16 + 16 <= e; i++) {
            const at = d + 24 + i * 16;
            const offset = u32le(b, at) + u32le(b, at + 4) * 2 ** 32;
            if (offset) list.push({ offset, size: u32le(b, at + 8) });
          }
          if (list.length) superIndex.set(stream.index, list);
        }
        q = d + n + (n & 1);
      }
      streams.push(stream);
    }
    p = s + len + (len & 1);
  }
  return micro;
}

/** A stream number from a data chunk id (`01wb` → 1), or -1 (palette changes and indexes too). */
const streamOf = (b: Uint8Array, i: number) => {
  const a = b[i] - 48;
  const c = b[i + 1] - 48;
  const kind = String.fromCharCode(b[i + 2], b[i + 3]);
  if (kind === "pc" || kind === "ix") return -1;
  return a >= 0 && a <= 9 && c >= 0 && c <= 9 ? a * 10 + c : -1;
};

/** An OpenDML standard index chunk (`ix00`…): 8-byte entries relative to a 64-bit base offset. */
function readStandardIndex(b: Uint8Array, s: AviStream) {
  // The chunk header (id, size) comes first when the super index points at the chunk itself.
  const at = /^(ix\d\d|\d\dix)$/.test(fourcc(b, 0)) ? 8 : 0;
  const longs = u16le(b, at);
  const type = b[at + 3];
  if (type !== 1 || longs !== 2) return;
  const count = u32le(b, at + 4);
  const base = u32le(b, at + 12) + u32le(b, at + 16) * 2 ** 32;
  for (let i = 0; i < count; i++) {
    const e = at + 24 + i * 8;
    if (e + 8 > b.length) break;
    const size = u32le(b, e + 4);
    s.chunks.push({ offset: base + u32le(b, e), size: size & 0x7fffffff, key: !(size & 0x80000000) });
  }
}

/** The legacy index: offsets from the `movi` list's type (or, in some files, from the file start). */
function readIdx1(b: Uint8Array, streams: AviStream[], moviType: number, fileSize: number): boolean {
  const count = Math.floor(b.length / 16);
  if (!count) return false;
  // The first entry's offset tells which base the writer used.
  let base = moviType;
  for (let i = 0; i < count; i++) {
    const n = streamOf(b, i * 16);
    if (n < 0) continue;
    const off = u32le(b, i * 16 + 8);
    base = off >= moviType + 4 ? 0 : moviType;
    break;
  }
  let any = false;
  for (let i = 0; i < count; i++) {
    const e = i * 16;
    const n = streamOf(b, e);
    const s = streams[n];
    if (!s) continue;
    const offset = base + u32le(b, e + 8) + 8;
    const size = u32le(b, e + 12);
    if (offset + size > fileSize) continue;
    s.chunks.push({ offset, size, key: !!(u32le(b, e + 4) & 0x10) });
    any = true;
  }
  return any;
}

/** Without an index: every chunk of every `movi` list, in order (`rec ` lists included). */
async function walkMovi(read: ReadAt, movis: { start: number; end: number }[], streams: AviStream[], onProgress?: (done: number, total: number) => void) {
  const total = movis.reduce((n, m) => n + m.end - m.start, 0);
  let done = 0;
  const WINDOW = 1024 * 1024;
  const walk = async (start: number, end: number, depth: number): Promise<void> => {
    let buf: Uint8Array = new Uint8Array(0);
    let bufAt = 0;
    for (let p = start; p + 8 <= end; ) {
      if (p < bufAt || p + 12 > bufAt + buf.length) {
        bufAt = p;
        buf = await read(p, Math.min(WINDOW, end - p));
        onProgress?.(done + p - start, total);
        if (buf.length < 8) return;
      }
      const id = fourcc(buf, p - bufAt);
      const len = u32le(buf, p - bufAt + 4);
      if (id === "LIST" && depth < 4) await walk(p + 12, Math.min(end, p + 8 + len), depth + 1);
      else {
        const n = streamOf(buf, p - bufAt);
        if (n >= 0 && streams[n] && p + 8 + len <= end) streams[n].chunks.push({ offset: p + 8, size: len, key: true });
        else if (!/^[\x20-\x7e]{4}$/.test(id)) return;
      }
      p += 8 + len + (len & 1);
    }
  };
  for (const m of movis) {
    await walk(m.start, m.end, 0);
    done += m.end - m.start;
  }
}
