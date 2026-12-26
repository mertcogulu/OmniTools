/**
 * Writes an AVI file with OpenDML extensions: a first 'AVI ' RIFF with the headers, its data and
 * the legacy idx1 index, then 'AVIX' RIFFs for the rest, each under 1 GiB, and per stream a super
 * index (indx) pointing at standard indexes (ix##) inside every movi list. Chunk bytes are ranges
 * of the source file or new bytes, as in the MP4 writer, so nothing is held in memory twice.
 */
import { blobOf, Pieces } from "../remux/bytes";

export type ChunkPart = Uint8Array | [number, number];

export interface OutChunk {
  stream: number;
  /** Data bytes (without the 8-byte chunk header). */
  size: number;
  key: boolean;
  /** Stream ticks the chunk covers (frames for video, blocks or frames for sound). */
  duration: number;
  parts: ChunkPart[];
}

export interface OutStream {
  type: "vids" | "auds";
  handler: string;
  scale: number;
  rate: number;
  sampleSize: number;
  /** BITMAPINFOHEADER or WAVEFORMATEX. */
  format: Uint8Array;
  width?: number;
  height?: number;
}

const SEGMENT = 0x40000000;
const SUPER_ENTRIES = 256;

const ascii = (s: string) => Uint8Array.from(s.padEnd(4, " ").slice(0, 4), (c) => c.charCodeAt(0));

class Writer {
  private b: number[] = [];
  u8(v: number) {
    this.b.push(v & 0xff);
    return this;
  }
  u16(v: number) {
    return this.u8(v).u8(v >> 8);
  }
  u32(v: number) {
    return this.u16(v & 0xffff).u16(Math.floor(v / 65536) & 0xffff);
  }
  u64(v: number) {
    return this.u32(v % 2 ** 32).u32(Math.floor(v / 2 ** 32));
  }
  tag(s: string) {
    ascii(s).forEach((c) => this.b.push(c));
    return this;
  }
  bytes(a: Uint8Array) {
    a.forEach((c) => this.b.push(c));
    return this;
  }
  zeros(n: number) {
    for (let i = 0; i < n; i++) this.b.push(0);
    return this;
  }
  get length() {
    return this.b.length;
  }
  done() {
    return Uint8Array.from(this.b);
  }
}

const chunkId = (stream: number, type: OutStream["type"]) => `${String(stream).padStart(2, "0")}${type === "vids" ? "dc" : "wb"}`;
const padded = (n: number) => n + (n & 1);

/** BITMAPINFOHEADER for compressed video. */
export function bitmapInfo(width: number, height: number, compression: string, extra: Uint8Array = new Uint8Array(0)): Uint8Array {
  return new Writer()
    .u32(40 + extra.length)
    .u32(width)
    .u32(height)
    .u16(1)
    .u16(24)
    .tag(compression)
    .u32(width * height * 3)
    .zeros(16)
    .bytes(extra)
    .done();
}

/** WAVEFORMATEX. */
export function waveFormat(tag: number, channels: number, rate: number, bytesPerSec: number, blockAlign: number, bits: number, extra: Uint8Array = new Uint8Array(0)): Uint8Array {
  return new Writer().u16(tag).u16(channels).u32(rate).u32(bytesPerSec).u16(blockAlign).u16(bits).u16(extra.length).bytes(extra).done();
}

/**
 * The file. `chunks` come in the order they are stored (interleaved by time); a video chunk of
 * size 0 is a dropped frame that only holds its time.
 */
export function writeAvi(source: Blob, streams: OutStream[], chunks: OutChunk[], microPerFrame: number, segment = SEGMENT): Blob {
  const video = streams.find((s) => s.type === "vids");
  const ids = streams.map((s, i) => chunkId(i, s.type));
  const strl = streams.map((s) => 12 + 8 + 56 + 8 + padded(s.format.length) + 8 + 24 + 16 * SUPER_ENTRIES);
  const hdrl = 12 + 8 + 56 + strl.reduce((a, b) => a + b, 0) + 12 + 8 + 248;
  const headerSize = 12 + hdrl;

  // Which RIFF each chunk goes into: every RIFF stays under 1 GiB with its indexes.
  type Segment = { from: number; to: number; counts: number[] };
  const segments: Segment[] = [];
  {
    let seg: Segment = { from: 0, to: 0, counts: streams.map(() => 0) };
    let size = headerSize + 12;
    const indexBytes = (s: Segment, first: boolean) => s.counts.reduce((n, c) => n + (c ? 32 + 8 * c : 0), 0) + (first ? 8 + 16 * (s.to - s.from) : 0);
    chunks.forEach((c, i) => {
      const add = 8 + padded(c.size);
      const first = segments.length === 0;
      if (seg.to > seg.from && size + add + indexBytes(seg, first) + 8 + (first ? 16 : 0) + 64 > segment) {
        segments.push(seg);
        seg = { from: i, to: i, counts: streams.map(() => 0) };
        size = 12 + 12;
      }
      seg.to = i + 1;
      seg.counts[c.stream]!++;
      size += add;
    });
    segments.push(seg);
  }

  // Positions: each chunk's header offset, each movi list and each standard index.
  const at = new Array<number>(chunks.length);
  const moviAt: number[] = [];
  const ixAt: number[][] = [];
  const moviEnd: number[] = [];
  const riffSize: number[] = [];
  let pos = 0;
  segments.forEach((seg, k) => {
    const riffStart = pos;
    pos += 12 + (k === 0 ? hdrl : 0);
    moviAt.push(pos);
    pos += 12;
    for (let i = seg.from; i < seg.to; i++) {
      at[i] = pos;
      pos += 8 + padded(chunks[i]!.size);
    }
    ixAt.push(
      streams.map((_, s) => {
        if (!seg.counts[s]) return -1;
        const here = pos;
        pos += 32 + 8 * seg.counts[s]!;
        return here;
      }),
    );
    moviEnd.push(pos);
    if (k === 0) pos += 8 + 16 * (seg.to - seg.from);
    riffSize.push(pos - riffStart - 8);
  });

  const total = (s: number) => chunks.reduce((n, c) => n + (c.stream === s ? c.duration : 0), 0);
  const maxChunk = (s: number) => chunks.reduce((n, c) => (c.stream === s ? Math.max(n, c.size) : n), 0);
  const videoIndex = video ? streams.indexOf(video) : -1;
  const framesIn = (seg: Segment) => (videoIndex < 0 ? 0 : chunks.slice(seg.from, seg.to).filter((c) => c.stream === videoIndex).length);
  const allFrames = videoIndex < 0 ? 0 : chunks.filter((c) => c.stream === videoIndex).length;
  const seconds = Math.max(1e-3, (allFrames * microPerFrame) / 1e6);
  const bytes = chunks.reduce((n, c) => n + c.size, 0);

  // The headers.
  const h = new Writer();
  h.tag("RIFF").u32(riffSize[0]!).tag("AVI ");
  h.tag("LIST").u32(hdrl - 8).tag("hdrl");
  h.tag("avih").u32(56);
  h.u32(Math.round(microPerFrame))
    .u32(Math.ceil(bytes / seconds))
    .u32(0)
    .u32(0x10 | 0x100 | 0x800)
    .u32(framesIn(segments[0]!))
    .u32(0)
    .u32(streams.length)
    .u32(Math.max(...streams.map((_, s) => maxChunk(s) + 8), 0))
    .u32(video?.width ?? 0)
    .u32(video?.height ?? 0)
    .zeros(16);
  streams.forEach((s, i) => {
    h.tag("LIST").u32(strl[i]! - 8).tag("strl");
    h.tag("strh").u32(56).tag(s.type).bytes(s.type === "vids" ? ascii(s.handler) : new Uint8Array(4));
    h.u32(0).u16(0).u16(0).u32(0).u32(s.scale).u32(s.rate).u32(0).u32(total(i)).u32(maxChunk(i)).u32(0xffffffff).u32(s.sampleSize);
    h.u16(0).u16(0).u16(s.width ?? 0).u16(s.height ?? 0);
    h.tag("strf").u32(s.format.length).bytes(s.format);
    if (s.format.length & 1) h.u8(0);
    // The super index, filled in now that every standard index has its place.
    const entries = segments.map((seg, k) => ({ seg, k })).filter(({ seg }) => seg.counts[i]);
    h.tag("indx").u32(24 + 16 * SUPER_ENTRIES).u16(4).u8(0).u8(0).u32(entries.length).tag(ids[i]!).zeros(12);
    for (let e = 0; e < SUPER_ENTRIES; e++) {
      const x = entries[e];
      if (!x) {
        h.zeros(16);
        continue;
      }
      const duration = chunks.slice(x.seg.from, x.seg.to).reduce((n, c) => n + (c.stream === i ? c.duration : 0), 0);
      h.u64(ixAt[x.k]![i]!).u32(32 + 8 * x.seg.counts[i]!).u32(duration);
    }
  });
  h.tag("LIST").u32(4 + 8 + 248).tag("odml").tag("dmlh").u32(248).u32(allFrames).zeros(244);
  if (h.length !== headerSize) throw new Error("AVI header size");

  const out = new Pieces();
  out.bytes(h.done());
  segments.forEach((seg, k) => {
    if (k > 0) out.bytes(new Writer().tag("RIFF").u32(riffSize[k]!).tag("AVIX").done());
    out.bytes(new Writer().tag("LIST").u32(moviEnd[k]! - moviAt[k]! - 8).tag("movi").done());
    for (let i = seg.from; i < seg.to; i++) {
      const c = chunks[i]!;
      out.bytes(new Writer().tag(ids[c.stream]!).u32(c.size).done());
      const before = out.total;
      for (const p of c.parts) {
        if (p instanceof Uint8Array) out.bytes(p);
        else out.range(p[0], p[1]);
      }
      if (out.total - before !== c.size) throw new Error("AVI chunk size");
      if (c.size & 1) out.bytes(new Uint8Array(1));
    }
    // A standard index per stream, offsets from the movi list.
    streams.forEach((_, s) => {
      if (!seg.counts[s]) return;
      const w = new Writer().tag(`ix${String(s).padStart(2, "0")}`).u32(24 + 8 * seg.counts[s]!);
      w.u16(2).u8(0).u8(1).u32(seg.counts[s]!).tag(ids[s]!).u64(moviAt[k]!).u32(0);
      for (let i = seg.from; i < seg.to; i++) {
        const c = chunks[i]!;
        if (c.stream !== s) continue;
        w.u32(at[i]! + 8 - moviAt[k]!).u32((c.size | (c.key ? 0 : 0x80000000)) >>> 0);
      }
      out.bytes(w.done());
    });
    if (k === 0) {
      // The legacy index: offsets from the 'movi' type of the first movi list.
      const w = new Writer().tag("idx1").u32(16 * (seg.to - seg.from));
      for (let i = seg.from; i < seg.to; i++) {
        const c = chunks[i]!;
        w.tag(ids[c.stream]!).u32(c.key ? 0x10 : 0).u32(at[i]! - moviAt[0]! - 8).u32(c.size);
      }
      out.bytes(w.done());
    }
  });
  if (out.total !== pos) throw new Error("AVI size");
  return blobOf(out.parts(source), "video/x-msvideo");
}
