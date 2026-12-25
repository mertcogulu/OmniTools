/**
 * Matroska / WebM remuxer: scans every block header (track, time, keyframe) without decoding,
 * then writes a new file from whole blocks of the source, with a seek table, the real duration
 * and Cues (so live-recorded WebM files become seekable).
 */
import type { ReadAt } from "../container";
import { blobOf, Ranges } from "./bytes";
import { RemuxError, type TrackKind } from "./iso-demux";

export const ID = {
  EBML: 0x1a45dfa3,
  Segment: 0x18538067,
  SeekHead: 0x114d9b74,
  Seek: 0x4dbb,
  SeekID: 0x53ab,
  SeekPosition: 0x53ac,
  Info: 0x1549a966,
  TimecodeScale: 0x2ad7b1,
  Duration: 0x4489,
  MuxingApp: 0x4d80,
  WritingApp: 0x5741,
  DateUTC: 0x4461,
  Title: 0x7ba9,
  SegmentUID: 0x73a4,
  Tracks: 0x1654ae6b,
  TrackEntry: 0xae,
  TrackNumber: 0xd7,
  TrackType: 0x83,
  CodecID: 0x86,
  DefaultDuration: 0x23e383,
  Tags: 0x1254c367,
  Tag: 0x7373,
  SimpleTag: 0x67c8,
  TagName: 0x45a3,
  Chapters: 0x1043a770,
  Attachments: 0x1941a469,
  Cues: 0x1c53bb6b,
  CuePoint: 0xbb,
  CueTime: 0xb3,
  CueTrackPositions: 0xb7,
  CueTrack: 0xf7,
  CueClusterPosition: 0xf1,
  Cluster: 0x1f43b675,
  Timecode: 0xe7,
  SimpleBlock: 0xa3,
  BlockGroup: 0xa0,
  Block: 0xa1,
  ReferenceBlock: 0xfb,
  BlockDuration: 0x9b,
  Void: 0xec,
  CRC32: 0xbf,
};
const TOP = new Set([ID.SeekHead, ID.Info, ID.Tracks, ID.Tags, ID.Chapters, ID.Attachments, ID.Cues, ID.Cluster, ID.EBML, ID.Segment]);
const WINDOW = 4 * 1024 * 1024;
const MAX_META = 64 * 1024 * 1024;
const STAT_TAGS = new Set(["DURATION", "NUMBER_OF_FRAMES", "NUMBER_OF_BYTES", "BPS", "_STATISTICS_TAGS", "_STATISTICS_WRITING_APP", "_STATISTICS_WRITING_DATE_UTC"]);

export interface MkvBlock {
  start: number;
  end: number;
  track: number;
  /** Absolute time in TimecodeScale units. */
  time: number;
  key: boolean;
  /** File offset of the block's 16-bit relative timecode. */
  tcAt: number;
  /** File offset of the coded frame (or of the first laced frame). */
  data?: number;
  /** File offset where the coded data ends (a BlockGroup may hold more after its Block). */
  dataEnd?: number;
  /** Sizes of the frames when the block holds several (lacing). */
  lace?: number[];
  /** BlockDuration, in TimecodeScale units, when the block states one. */
  duration?: number;
}
export interface MkvCluster {
  time: number;
  first: number;
  last: number;
}
export interface MkvTrack {
  number: number;
  kind: TrackKind;
  codec: string;
  raw: Uint8Array;
}
export interface MkvFile {
  doc: string;
  ebml: Uint8Array;
  /** Nanoseconds per timecode unit. */
  scale: number;
  info: Uint8Array;
  tracks: MkvTrack[];
  tags?: Uint8Array;
  chapters?: Uint8Array;
  attachments?: Uint8Array;
  clusters: MkvCluster[];
  blocks: MkvBlock[];
}

interface Head {
  id: number;
  start: number;
  data: number;
  /** null when the size is unknown (live recordings). */
  end: number | null;
}

class Scanner {
  private buf: Uint8Array = new Uint8Array(0);
  private at = 0;
  constructor(
    private read: ReadAt,
    readonly size: number,
  ) {}
  async bytes(pos: number, n: number): Promise<Uint8Array> {
    const end = Math.min(this.size, pos + n);
    if (pos >= this.at && end <= this.at + this.buf.length) return this.buf.subarray(pos - this.at, end - this.at);
    this.buf = await this.read(pos, Math.min(this.size - pos, Math.max(n, WINDOW)));
    this.at = pos;
    return this.buf.subarray(0, Math.min(n, this.buf.length));
  }
  async head(pos: number): Promise<Head | null> {
    if (pos >= this.size) return null;
    const b = await this.bytes(pos, 12);
    const id = vint(b, 0, true);
    if (!id || id[1] > 4) return null;
    const size = vint(b, id[1], false);
    if (!size) return null;
    const data = pos + id[1] + size[1];
    const unknown = size[0] === 2 ** (7 * size[1]) - 1;
    return { id: id[0], start: pos, data, end: unknown ? null : data + size[0] };
  }
}

export function vint(b: Uint8Array, p: number, keepMarker: boolean): [number, number] | null {
  const first = b[p];
  if (first === undefined || first === 0) return null;
  let len = 1;
  while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++;
  if (len > 8 || p + len > b.length) return null;
  let v = keepMarker ? first : first & (0xff >> len);
  for (let i = 1; i < len; i++) v = v * 256 + b[p + i];
  return [v, len];
}

export function* children(b: Uint8Array, from: number, to: number): Generator<{ id: number; start: number; data: number; end: number }> {
  let p = from;
  while (p < to) {
    const id = vint(b, p, true);
    if (!id) return;
    const size = vint(b, p + id[1], false);
    if (!size) return;
    const data = p + id[1] + size[1];
    const end = data + size[0];
    if (end > to) return;
    yield { id: id[0], start: p, data, end };
    p = end;
  }
}
export const uintOf = (b: Uint8Array, from: number, to: number) => {
  let v = 0;
  for (let i = from; i < to; i++) v = v * 256 + b[i];
  return v;
};

export async function demuxMkv(read: ReadAt, size: number, onProgress?: (done: number, total: number) => void): Promise<MkvFile> {
  const sc = new Scanner(read, size);
  const ebmlHead = await sc.head(0);
  if (!ebmlHead || ebmlHead.id !== ID.EBML || ebmlHead.end === null) throw new RemuxError("damaged", "no EBML header");
  const ebml = (await sc.bytes(0, ebmlHead.end)).slice();
  let doc = "matroska";
  for (const c of children(ebml, ebmlHead.data, ebml.length)) if (c.id === 0x4282) doc = new TextDecoder().decode(ebml.subarray(c.data, c.end));
  const seg = await sc.head(ebmlHead.end);
  if (!seg || seg.id !== ID.Segment) throw new RemuxError("damaged", "no Segment");
  const segEnd = seg.end === null ? size : Math.min(size, seg.end);

  const file: MkvFile = { doc, ebml, scale: 1_000_000, info: new Uint8Array(0), tracks: [], clusters: [], blocks: [] };
  let pos = seg.data;
  let lastReport = 0;
  while (pos < segEnd) {
    const h = await sc.head(pos);
    if (!h) break;
    if (h.id === ID.Cluster) {
      pos = await scanCluster(sc, h, segEnd, file);
      if (onProgress && pos - lastReport > 16 * 1024 * 1024) {
        lastReport = pos;
        onProgress(pos, size);
      }
      continue;
    }
    if (h.end === null) throw new RemuxError("not_supported", "element of unknown size");
    const end = Math.min(h.end, segEnd);
    if (h.id === ID.Info || h.id === ID.Tracks || h.id === ID.Tags || h.id === ID.Chapters || h.id === ID.Attachments) {
      if (end - h.start > MAX_META) throw new RemuxError("too_big", "metadata too large");
      const raw = (await read(h.start, end - h.start)).slice();
      const dataAt = h.data - h.start;
      if (h.id === ID.Info) {
        file.info = raw;
        for (const c of children(raw, dataAt, raw.length)) if (c.id === ID.TimecodeScale) file.scale = uintOf(raw, c.data, c.end) || 1_000_000;
      } else if (h.id === ID.Tracks) {
        for (const te of children(raw, dataAt, raw.length)) {
          if (te.id !== ID.TrackEntry) continue;
          const t: MkvTrack = { number: 0, kind: "other", codec: "", raw: raw.slice(te.start, te.end) };
          for (const c of children(raw, te.data, te.end)) {
            if (c.id === ID.TrackNumber) t.number = uintOf(raw, c.data, c.end);
            else if (c.id === ID.TrackType) {
              const type = uintOf(raw, c.data, c.end);
              t.kind = type === 1 ? "video" : type === 2 ? "audio" : type === 17 ? "subtitle" : "other";
            } else if (c.id === ID.CodecID) t.codec = new TextDecoder().decode(raw.subarray(c.data, c.end));
          }
          file.tracks.push(t);
        }
      } else if (h.id === ID.Tags) file.tags = raw;
      else if (h.id === ID.Chapters) file.chapters = raw;
      else file.attachments = raw;
    }
    pos = end;
  }
  if (!file.tracks.length) throw new RemuxError("damaged", "no tracks");
  return file;
}

async function scanCluster(sc: Scanner, h: Head, segEnd: number, file: MkvFile): Promise<number> {
  const end = h.end === null ? segEnd : Math.min(h.end, segEnd);
  const cluster: MkvCluster = { time: 0, first: file.blocks.length, last: file.blocks.length };
  const pending: MkvBlock[] = [];
  let pos = h.data;
  while (pos < end) {
    const c = await sc.head(pos);
    if (!c) break;
    if (h.end === null && TOP.has(c.id)) break;
    if (c.end === null) throw new RemuxError("not_supported", "block of unknown size");
    const cEnd = Math.min(c.end, end);
    if (c.end > end) break; // cut off at the end of the file
    if (c.id === ID.Timecode) {
      const b = await sc.bytes(c.data, c.end - c.data);
      cluster.time = uintOf(b, 0, b.length);
    } else if (c.id === ID.SimpleBlock) {
      const b = await sc.bytes(c.data, 12);
      const tr = vint(b, 0, false);
      if (tr) {
        const rel = (b[tr[1]] << 24) >> 16 | b[tr[1] + 1];
        const flags = b[tr[1] + 2];
        const block: MkvBlock = { start: c.start, end: cEnd, track: tr[0], time: rel, key: !!(flags & 0x80), tcAt: c.data + tr[1], data: c.data + tr[1] + 3, dataEnd: cEnd };
        if (flags & 0x06) {
          const at = block.data!;
          const head = (await sc.bytes(at, Math.min(cEnd - at, 64 * 1024))).slice();
          Object.assign(block, laceOf(head, flags, at, cEnd));
        }
        pending.push(block);
      }
    } else if (c.id === ID.BlockGroup) {
      const b = (await sc.bytes(c.data, Math.min(c.end - c.data, 64 * 1024))).slice();
      let block: MkvBlock | null = null;
      let referenced = false;
      let duration: number | undefined;
      // The Block's own payload may be larger than what we read; its header is all we need.
      let p = 0;
      while (p < b.length) {
        const id = vint(b, p, true);
        const size = id && vint(b, p + id[1], false);
        if (!id || !size) break;
        const data = p + id[1] + size[1];
        if (id[0] === ID.Block) {
          const tr = vint(b, data, false);
          if (tr && data + tr[1] + 2 < b.length) {
            const rel = (b[data + tr[1]] << 24) >> 16 | b[data + tr[1] + 1];
            const flags = b[data + tr[1] + 2];
            const at = c.data + data + tr[1] + 3;
            block = { start: c.start, end: cEnd, track: tr[0], time: rel, key: true, tcAt: c.data + data + tr[1], data: at, dataEnd: Math.min(cEnd, c.data + data + size[0]) };
            if (flags & 0x06) Object.assign(block, laceOf(b.subarray(data + tr[1] + 3), flags, at, c.data + data + size[0]));
          }
        } else if (id[0] === ID.ReferenceBlock) referenced = true;
        else if (id[0] === ID.BlockDuration) duration = uintOf(b, data, data + size[0]);
        p = data + size[0];
      }
      if (block) {
        block.key = !referenced;
        if (duration !== undefined) block.duration = duration;
        pending.push(block);
      }
    }
    pos = cEnd;
  }
  for (const b of pending) {
    b.time += cluster.time;
    file.blocks.push(b);
  }
  cluster.last = file.blocks.length;
  if (cluster.last > cluster.first) file.clusters.push(cluster);
  return pos;
}

/** Frame sizes of a laced block. `head` starts at the lace count, file offset `at`; the block ends at `end`. */
export function laceOf(head: Uint8Array, flags: number, at: number, end: number): { data: number; lace: number[] } {
  const count = head[0] + 1;
  const type = (flags >> 1) & 3;
  const sizes: number[] = [];
  let p = 1;
  if (type === 2) {
    const each = (end - at - 1) / count;
    if (!Number.isInteger(each)) throw new RemuxError("damaged", "fixed lacing");
    for (let i = 0; i < count; i++) sizes.push(each);
    return { data: at + 1, lace: sizes };
  }
  for (let i = 0; i < count - 1; i++) {
    if (type === 1) {
      let n = 0;
      let v: number;
      do {
        v = head[p++];
        if (v === undefined) throw new RemuxError("damaged", "lacing");
        n += v;
      } while (v === 255);
      sizes.push(n);
    } else {
      const v = vint(head, p, false);
      if (!v) throw new RemuxError("damaged", "lacing");
      sizes.push(i === 0 ? v[0] : sizes[i - 1] + v[0] - (2 ** (7 * v[1] - 1) - 1));
      p += v[1];
    }
  }
  const data = at + p;
  const last = end - data - sizes.reduce((a, b) => a + b, 0);
  if (last < 0 || sizes.some((n) => n < 0)) throw new RemuxError("damaged", "lacing");
  sizes.push(last);
  return { data, lace: sizes };
}

// ---------- writing ----------

export const idBytes = (id: number) => {
  const out: number[] = [];
  for (let v = id; v > 0; v = Math.floor(v / 256)) out.unshift(v & 0xff);
  return out;
};
export function sizeBytes(n: number, width = 0): number[] {
  let len = 1;
  while (len < 8 && n >= 2 ** (7 * len) - 1) len++;
  len = Math.max(len, width);
  const out: number[] = [];
  let v = n;
  for (let i = 0; i < len; i++) {
    out.unshift(v % 256);
    v = Math.floor(v / 256);
  }
  out[0] |= 0x80 >> (len - 1);
  return out;
}
export const concat = (...parts: (Uint8Array | number[])[]) => {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
export const el = (id: number, payload: Uint8Array) => concat(idBytes(id), sizeBytes(payload.length), payload);
export const uintEl = (id: number, v: number, width = 0) => {
  const b: number[] = [];
  for (let x = v; x > 0 || b.length === 0; x = Math.floor(x / 256)) b.unshift(x % 256);
  while (b.length < width) b.unshift(0);
  return el(id, Uint8Array.from(b));
};
export const floatEl = (id: number, v: number) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, v);
  return el(id, b);
};
export const strEl = (id: number, s: string) => el(id, new TextEncoder().encode(s));

export interface MkvPlan {
  keep: Set<number>;
  /** Cut in timecode units: [start, end). For video, decode order from the keyframe at `start`. */
  start: number;
  end: number;
  trimmed: boolean;
  keepTags: boolean;
}

/** The last keyframe of the first video track at or before `t0` (seconds). */
export function planMkvCut(f: MkvFile, t0: number, t1: number): { start: number; end: number } {
  const unit = f.scale / 1e9;
  const video = f.tracks.find((t) => t.kind === "video");
  let start = t0;
  if (video) {
    let best: number | null = null;
    let first: number | null = null;
    for (const b of f.blocks) {
      if (b.track !== video.number || !b.key) continue;
      const t = b.time * unit;
      if (first === null) first = t;
      if (t <= t0 + 1e-6 && (best === null || t > best)) best = t;
    }
    start = Math.max(0, best ?? first ?? 0);
  }
  return { start, end: Math.max(start, t1) };
}

export async function muxMkv(file: Blob, read: ReadAt, f: MkvFile, plan: MkvPlan): Promise<Blob> {
  const { keep, start, end } = plan;
  const video = f.tracks.find((t) => t.kind === "video" && keep.has(t.number));
  if (!video) throw new RemuxError("no_video");

  // Which blocks stay: video from the keyframe at the cut in decode order; others by time.
  const kept = new Uint8Array(f.blocks.length);
  let firstKey = -1;
  let lastVideo = -1;
  f.blocks.forEach((b, i) => {
    if (b.track !== video.number) return;
    if (firstKey < 0 && b.key && b.time >= start) firstKey = i;
    if (firstKey >= 0 && b.time < end) lastVideo = i;
  });
  if (plan.trimmed && (firstKey < 0 || lastVideo < firstKey)) throw new RemuxError("empty_range");
  f.blocks.forEach((b, i) => {
    if (!keep.has(b.track)) return;
    // Without a cut every block of a kept track stays, whatever its time.
    if (!plan.trimmed) kept[i] = 1;
    else if (b.track === video.number) kept[i] = i >= firstKey && i <= lastVideo ? 1 : 0;
    else kept[i] = b.time >= start && b.time < end ? 1 : 0;
  });

  // Clusters: shifted by `start`; the cluster holding the cut is rebased block by block.
  type OutCluster = { body: (Blob | Uint8Array)[]; size: number; time: number; cue: number | null };
  const clusters: OutCluster[] = [];
  let lastTime = 0;
  for (const c of f.clusters) {
    const idx: number[] = [];
    for (let i = c.first; i < c.last; i++) if (kept[i]) idx.push(i);
    if (!idx.length) continue;
    let time = c.time - start;
    const body: (Blob | Uint8Array)[] = [];
    let size = 0;
    if (time >= 0) {
      const ranges = new Ranges();
      for (const i of idx) ranges.add(f.blocks[i].start, f.blocks[i].end);
      for (const [a, b] of ranges.list) body.push(file.slice(a, b));
      size = ranges.total;
    } else {
      time = 0;
      for (const i of idx) {
        const b = f.blocks[i];
        const bytes = (await read(b.start, b.end - b.start)).slice();
        const rel = b.time - start;
        if (rel < -32768 || rel > 32767) throw new RemuxError("not_supported", "cluster too long");
        const at = b.tcAt - b.start;
        bytes[at] = (rel >> 8) & 0xff;
        bytes[at + 1] = rel & 0xff;
        body.push(bytes);
        size += bytes.length;
      }
    }
    const cueBlock = idx.find((i) => f.blocks[i].track === video.number && f.blocks[i].key);
    clusters.push({ body, size, time, cue: cueBlock === undefined ? null : f.blocks[cueBlock].time - start });
    for (const i of idx) lastTime = Math.max(lastTime, f.blocks[i].time - start);
  }

  // Duration: last block plus one frame (DefaultDuration, or the average video frame step).
  let frame = 0;
  const vb = f.blocks.filter((b, i) => kept[i] && b.track === video.number);
  if (vb.length > 1) frame = (vb[vb.length - 1].time - vb[0].time) / (vb.length - 1);
  let duration = lastTime + frame;
  if (plan.trimmed) duration = Math.min(duration, end - start);

  // Head elements.
  const info = buildInfo(f, duration, plan.keepTags);
  const tracks = el(ID.Tracks, concat(...f.tracks.filter((t) => keep.has(t.number)).map((t) => t.raw)));
  const extra: [number, Uint8Array][] = [];
  if (plan.keepTags && f.tags) {
    const tags = plan.trimmed ? filterTags(f.tags) : f.tags;
    if (tags) extra.push([ID.Tags, tags]);
  }
  if (plan.keepTags && f.chapters && !plan.trimmed) extra.push([ID.Chapters, f.chapters]);
  if (f.attachments) extra.push([ID.Attachments, f.attachments]);
  return writeSegment({
    ebml: f.ebml,
    info,
    tracks,
    extra,
    clusters: clusters.map((c) => ({ time: c.time, body: c.body, size: c.size, cue: c.cue === null ? null : { time: c.cue, track: video.number } })),
    type: f.doc === "webm" ? "video/webm" : "video/x-matroska",
  });
}

export interface SegmentCluster {
  /** Cluster timestamp, in TimecodeScale units. */
  time: number;
  /** The cluster's blocks, already encoded (or byte ranges of the source). */
  body: (Blob | Uint8Array)[];
  size: number;
  /** A cue point for this cluster: the time and track of its first keyframe. */
  cue: { time: number; track: number } | null;
}

/** A complete Matroska file: EBML header, then a Segment with a seek head, the head elements, the clusters and Cues. */
export function writeSegment(o: { ebml: Uint8Array; info: Uint8Array; tracks: Uint8Array; extra: [number, Uint8Array][]; clusters: SegmentCluster[]; type: string }): Blob {
  const { info, tracks, extra } = o;
  const clusters = o.clusters.map((c) => {
    const head = uintEl(ID.Timecode, c.time);
    return { ...c, head, total: head.length + c.size };
  });
  const seekIds = [ID.Info, ID.Tracks, ...extra.map(([id]) => id), ID.Cues];
  const seekSize = (n: number) => 4 + sizeBytes(21 * n).length + 21 * n;
  const headLen = seekSize(seekIds.length);
  const positions = new Map<number, number>();
  let at = headLen;
  positions.set(ID.Info, at);
  at += info.length;
  positions.set(ID.Tracks, at);
  at += tracks.length;
  for (const [id, raw] of extra) {
    positions.set(id, at);
    at += raw.length;
  }
  const clusterAt: number[] = [];
  for (const c of clusters) {
    clusterAt.push(at);
    at += 4 + 8 + c.total;
  }
  positions.set(ID.Cues, at);
  const cuePoints = clusters
    .map((c, i) => (c.cue === null ? null : el(ID.CuePoint, concat(uintEl(ID.CueTime, Math.max(0, c.cue.time)), el(ID.CueTrackPositions, concat(uintEl(ID.CueTrack, c.cue.track), uintEl(ID.CueClusterPosition, clusterAt[i])))))))
    .filter((x) => x !== null);
  const cues = el(ID.Cues, concat(...cuePoints));
  const segmentSize = at + cues.length;
  const seekHead = el(ID.SeekHead, concat(...seekIds.map((id) => el(ID.Seek, concat(el(ID.SeekID, Uint8Array.from(idBytes(id))), uintEl(ID.SeekPosition, positions.get(id)!, 8))))));
  if (seekHead.length !== headLen) throw new Error("seek head size");

  const parts: (Blob | Uint8Array)[] = [o.ebml, concat(idBytes(ID.Segment), sizeBytes(segmentSize, 8)), seekHead, info, tracks, ...extra.map(([, raw]) => raw)];
  for (const c of clusters) parts.push(concat(idBytes(ID.Cluster), sizeBytes(c.total, 8), c.head), ...c.body);
  parts.push(cues);
  return blobOf(parts, o.type);
}

function buildInfo(f: MkvFile, duration: number, keepTags: boolean): Uint8Array {
  const out: Uint8Array[] = [];
  let writing = "Tulyra";
  const head = vint(f.info, 0, true);
  const size = head && vint(f.info, head[1], false);
  if (head && size) {
    for (const c of children(f.info, head[1] + size[1], f.info.length)) {
      if (c.id === ID.Duration || c.id === ID.MuxingApp || c.id === ID.Void || c.id === ID.CRC32) continue;
      if (c.id === ID.WritingApp) {
        if (keepTags) writing = new TextDecoder().decode(f.info.subarray(c.data, c.end));
        continue;
      }
      if (!keepTags && (c.id === ID.DateUTC || c.id === ID.Title)) continue;
      out.push(f.info.slice(c.start, c.end));
    }
  }
  if (!out.some((b) => vint(b, 0, true)?.[0] === ID.TimecodeScale)) out.unshift(uintEl(ID.TimecodeScale, f.scale));
  out.push(floatEl(ID.Duration, duration), strEl(ID.MuxingApp, "Tulyra"), strEl(ID.WritingApp, writing));
  return el(ID.Info, concat(...out));
}

/** Tags without the per-track statistics (DURATION, NUMBER_OF_FRAMES…) a cut makes wrong. */
function filterTags(raw: Uint8Array): Uint8Array | null {
  const head = vint(raw, 0, true);
  const size = head && vint(raw, head[1], false);
  if (!head || !size) return null;
  const tags: Uint8Array[] = [];
  for (const tag of children(raw, head[1] + size[1], raw.length)) {
    if (tag.id !== ID.Tag) continue;
    const parts: Uint8Array[] = [];
    let simple = 0;
    for (const c of children(raw, tag.data, tag.end)) {
      if (c.id === ID.SimpleTag) {
        let name = "";
        for (const s of children(raw, c.data, c.end)) if (s.id === ID.TagName) name = new TextDecoder().decode(raw.subarray(s.data, s.end));
        if (STAT_TAGS.has(name.toUpperCase())) continue;
        simple++;
      }
      parts.push(raw.slice(c.start, c.end));
    }
    if (simple) tags.push(el(ID.Tag, concat(...parts)));
  }
  return tags.length ? el(ID.Tags, concat(...tags)) : null;
}

export function mkvTrackKinds(f: MkvFile): TrackKind[] {
  return f.tracks.map((t) => t.kind);
}
