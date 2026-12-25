/**
 * MP4 / MOV demuxer for remuxing: the sample table of every track (offset, size, decode time,
 * composition offset, duration, keyframe flag), from progressive files (stbl) and fragmented ones
 * (moof/traf/trun). Only headers are read; sample data stays in the file.
 */
import type { ReadAt } from "../container";
import { ascii, s32, s64, u16, u32, u64 } from "./bytes";

export class RemuxError extends Error {
  constructor(
    readonly code: "not_supported" | "damaged" | "too_big" | "no_audio" | "no_video" | "codec" | "empty_range",
    detail?: string,
  ) {
    super(detail ?? code);
  }
}

export interface Samples {
  count: number;
  offset: Float64Array;
  size: Uint32Array;
  dts: Float64Array;
  /** Composition offset: presentation (media) time = dts + cto. */
  cto: Int32Array;
  duration: Uint32Array;
  key: Uint8Array;
}

export type TrackKind = "video" | "audio" | "subtitle" | "other";

export interface IsoTrack {
  id: number;
  handler: string;
  kind: TrackKind;
  timescale: number;
  /** mdhd language field as stored (packed ISO-639-2/T). */
  language: number;
  /** The whole stsd box as stored. */
  stsd: Uint8Array;
  format: string;
  tkhd: { flags: number; layer: number; alternateGroup: number; volume: number; matrix: Uint8Array; width: number; height: number };
  /** File offset of the 36-byte matrix inside tkhd (for lossless rotation). */
  matrixOffset: number;
  /** Media time where presentation starts (first non-empty edit), and the leading empty edit in seconds. */
  mediaStart: number;
  emptyStart: number;
  /** End of the first real edit in seconds, when the edit list cuts the media short (encoder padding). */
  presentEnd?: number;
  samples: Samples;
}

export interface IsoMovie {
  ftyp?: Uint8Array;
  brand: string;
  timescale: number;
  created: number;
  modified: number;
  tracks: IsoTrack[];
  /** moov-level udta and meta boxes, as stored. */
  tags: Uint8Array[];
  fragmented: boolean;
}

interface Box {
  type: string;
  start: number;
  header: number;
  end: number;
}

function* boxes(b: Uint8Array, from = 0, to = b.length): Generator<Box> {
  let p = from;
  while (p + 8 <= to) {
    let size = u32(b, p);
    let header = 8;
    if (size === 1) {
      if (p + 16 > to) return;
      size = u64(b, p + 8);
      header = 16;
    } else if (size === 0) size = to - p;
    if (size < header || p + size > to) return;
    yield { type: ascii(b, p + 4, 4), start: p, header, end: p + size };
    p += size;
  }
}
const child = (b: Uint8Array, box: Box | undefined, type: string, skip = 0) => {
  if (!box) return undefined;
  for (const c of boxes(b, box.start + box.header + skip, box.end)) if (c.type === type) return c;
  return undefined;
};
const path = (b: Uint8Array, box: Box | undefined, ...types: string[]) => types.reduce<Box | undefined>((at, t) => child(b, at, t), box);
const body = (box: Box) => box.start + box.header;

const KINDS: Record<string, TrackKind> = { vide: "video", soun: "audio", text: "subtitle", sbtl: "subtitle", subt: "subtitle", clcp: "subtitle" };
const MAX_MOOV = 256 * 1024 * 1024;

/** Growable column of numbers, turned into a typed array at the end. */
class SampleBuilder {
  offset: number[] = [];
  size: number[] = [];
  dts: number[] = [];
  cto: number[] = [];
  duration: number[] = [];
  key: number[] = [];
  push(offset: number, size: number, dts: number, cto: number, duration: number, key: boolean) {
    this.offset.push(offset);
    this.size.push(size);
    this.dts.push(dts);
    this.cto.push(cto);
    this.duration.push(duration);
    this.key.push(key ? 1 : 0);
  }
  build(): Samples {
    return {
      count: this.offset.length,
      offset: Float64Array.from(this.offset),
      size: Uint32Array.from(this.size),
      dts: Float64Array.from(this.dts),
      cto: Int32Array.from(this.cto),
      duration: Uint32Array.from(this.duration),
      key: Uint8Array.from(this.key),
    };
  }
}

export async function demuxIso(read: ReadAt, size: number): Promise<IsoMovie> {
  let moovAt: Box | null = null;
  let ftyp: Uint8Array | undefined;
  const moofs: number[] = [];
  for (let p = 0; p + 8 <= size; ) {
    const h = await read(p, 16);
    let len = u32(h, 0);
    let header = 8;
    if (len === 1) {
      len = u64(h, 8);
      header = 16;
    } else if (len === 0) len = size - p;
    const type = ascii(h, 4, 4);
    if (len < header) throw new RemuxError("damaged", `bad box ${type} at ${p}`);
    if (p + len > size) {
      // A cut-off last mdat still lets us keep everything before it.
      if (type === "mdat" && moovAt) break;
      throw new RemuxError("damaged", `box ${type} runs past the end`);
    }
    if (type === "ftyp") ftyp = await read(p, Math.min(len, 1024));
    else if (type === "moov") moovAt = { type, start: p, header, end: p + len };
    else if (type === "moof") moofs.push(p);
    p += len;
  }
  if (!moovAt) throw new RemuxError("damaged", "no moov");
  if (moovAt.end - moovAt.start > MAX_MOOV) throw new RemuxError("too_big", "index too large");
  const m = await read(moovAt.start, moovAt.end - moovAt.start);
  const moov: Box = { type: "moov", start: 0, header: moovAt.header, end: m.length };

  const mvhd = child(m, moov, "mvhd");
  if (!mvhd) throw new RemuxError("damaged", "no mvhd");
  const mv = body(mvhd);
  const v1 = m[mv] === 1;
  const movie: IsoMovie = {
    ftyp,
    brand: ftyp ? ascii(ftyp, 8, 4) : "qt  ",
    created: v1 ? u64(m, mv + 4) : u32(m, mv + 4),
    modified: v1 ? u64(m, mv + 12) : u32(m, mv + 8),
    timescale: v1 ? u32(m, mv + 20) : u32(m, mv + 12),
    tracks: [],
    tags: [],
    fragmented: moofs.length > 0 || !!child(m, moov, "mvex"),
  };
  for (const c of boxes(m, body(moov), moov.end)) if (c.type === "udta" || c.type === "meta") movie.tags.push(m.slice(c.start, c.end));

  // Fragment defaults per track.
  const trex = new Map<number, { sdi: number; duration: number; size: number; flags: number }>();
  const mvex = child(m, moov, "mvex");
  if (mvex)
    for (const c of boxes(m, body(mvex), mvex.end))
      if (c.type === "trex") {
        const q = body(c);
        trex.set(u32(m, q + 4), { sdi: u32(m, q + 8), duration: u32(m, q + 12), size: u32(m, q + 16), flags: u32(m, q + 20) });
      }

  const builders = new Map<number, SampleBuilder>();
  for (const c of boxes(m, body(moov), moov.end)) {
    if (c.type !== "trak") continue;
    const t = readTrak(m, c, moovAt.start, movie.timescale);
    if (!t) continue;
    movie.tracks.push(t.track);
    builders.set(t.track.id, t.builder);
  }

  // Fragments: each moof is small; read it whole.
  const nextDts = new Map<number, number>();
  for (const id of builders.keys()) {
    const b = builders.get(id)!;
    const n = b.dts.length;
    nextDts.set(id, n ? b.dts[n - 1] + b.duration[n - 1] : 0);
  }
  for (const at of moofs) {
    const h = await read(at, 16);
    const len = u32(h, 0) === 1 ? u64(h, 8) : u32(h, 0);
    if (len > 64 * 1024 * 1024) throw new RemuxError("too_big", "fragment index too large");
    const f = await read(at, len);
    const moof: Box = { type: "moof", start: 0, header: u32(f, 0) === 1 ? 16 : 8, end: f.length };
    let prevEnd = at; // end of the previous traf's data (default base for later trafs)
    for (const traf of boxes(f, body(moof), moof.end)) {
      if (traf.type !== "traf") continue;
      const tfhd = child(f, traf, "tfhd");
      if (!tfhd) continue;
      const q = body(tfhd);
      const flags = u32(f, q) & 0xffffff;
      const id = u32(f, q + 4);
      const builder = builders.get(id);
      const d = trex.get(id) ?? { sdi: 1, duration: 0, size: 0, flags: 0 };
      let r = q + 8;
      let base = flags & 0x20000 ? at : prevEnd;
      if (flags & 1) {
        base = u64(f, r);
        r += 8;
      }
      if (flags & 2) r += 4;
      let defDuration = d.duration;
      let defSize = d.size;
      let defFlags = d.flags;
      if (flags & 8) {
        defDuration = u32(f, r);
        r += 4;
      }
      if (flags & 0x10) {
        defSize = u32(f, r);
        r += 4;
      }
      if (flags & 0x20) defFlags = u32(f, r);
      const tfdt = child(f, traf, "tfdt");
      let dts = tfdt ? (f[body(tfdt)] === 1 ? u64(f, body(tfdt) + 4) : u32(f, body(tfdt) + 4)) : (nextDts.get(id) ?? 0);
      let dataPos = base;
      for (const trun of boxes(f, body(traf), traf.end)) {
        if (trun.type !== "trun") continue;
        const p0 = body(trun);
        const version = f[p0];
        const tf = u32(f, p0) & 0xffffff;
        const count = u32(f, p0 + 4);
        let p = p0 + 8;
        if (tf & 1) {
          dataPos = base + s32(f, p);
          p += 4;
        }
        let firstFlags: number | null = null;
        if (tf & 4) {
          firstFlags = u32(f, p);
          p += 4;
        }
        for (let i = 0; i < count; i++) {
          const duration = tf & 0x100 ? u32(f, (p += 4) - 4) : defDuration;
          const sz = tf & 0x200 ? u32(f, (p += 4) - 4) : defSize;
          let sf = tf & 0x400 ? u32(f, (p += 4) - 4) : defFlags;
          if (i === 0 && firstFlags !== null) sf = firstFlags;
          const cto = tf & 0x800 ? (version ? s32(f, p) : u32(f, p)) : 0;
          if (tf & 0x800) p += 4;
          builder?.push(dataPos, sz, dts, cto, duration, !((sf >>> 16) & 1));
          dataPos += sz;
          dts += duration;
        }
      }
      nextDts.set(id, dts);
      prevEnd = dataPos;
    }
  }

  for (const t of movie.tracks) {
    t.samples = builders.get(t.id)!.build();
    for (let i = 0; i < t.samples.count; i++)
      if (t.samples.offset[i] + t.samples.size[i] > size) {
        // Samples past the end of a cut-off file are dropped.
        t.samples = sliceSamples(t.samples, 0, i);
        break;
      }
  }
  movie.tracks = movie.tracks.filter((t) => t.samples.count > 0);
  return movie;
}

export function sliceSamples(s: Samples, from: number, to: number): Samples {
  return {
    count: to - from,
    offset: s.offset.slice(from, to),
    size: s.size.slice(from, to),
    dts: s.dts.slice(from, to),
    cto: s.cto.slice(from, to),
    duration: s.duration.slice(from, to),
    key: s.key.slice(from, to),
  };
}

function readTrak(m: Uint8Array, trak: Box, moovOffset: number, movieScale: number): { track: IsoTrack; builder: SampleBuilder } | null {
  const tkhd = child(m, trak, "tkhd");
  const mdhd = path(m, trak, "mdia", "mdhd");
  const hdlr = path(m, trak, "mdia", "hdlr");
  const stbl = path(m, trak, "mdia", "minf", "stbl");
  const stsd = child(m, stbl, "stsd");
  if (!tkhd || !mdhd || !hdlr || !stbl || !stsd) return null;
  const k = body(tkhd);
  const tv1 = m[k] === 1;
  const after = k + (tv1 ? 36 : 24); // reserved(8) after duration
  const matrixAt = after + 8 + 8; // reserved(8), layer, alternate group, volume, reserved
  const md = body(mdhd);
  const mv1 = m[md] === 1;
  const handler = ascii(m, body(hdlr) + 8, 4);
  if (u32(m, body(stsd) + 4) !== 1) throw new RemuxError("not_supported", "several sample descriptions in one track");
  const entry = body(stsd) + 8;
  const track: IsoTrack = {
    id: u32(m, k + (tv1 ? 20 : 12)),
    handler,
    kind: KINDS[handler] ?? "other",
    timescale: mv1 ? u32(m, md + 20) : u32(m, md + 12),
    language: u16(m, md + (mv1 ? 32 : 20)),
    stsd: m.slice(stsd.start, stsd.end),
    format: ascii(m, entry + 4, 4),
    tkhd: {
      flags: u32(m, k) & 0xffffff,
      layer: u16(m, after + 8),
      alternateGroup: u16(m, after + 10),
      volume: u16(m, after + 12),
      matrix: m.slice(matrixAt, matrixAt + 36),
      width: u32(m, matrixAt + 36),
      height: u32(m, matrixAt + 40),
    },
    matrixOffset: moovOffset + matrixAt,
    mediaStart: 0,
    emptyStart: 0,
    samples: undefined as unknown as Samples,
  };
  if (!track.timescale) throw new RemuxError("damaged", "track without timescale");

  // Edit list: leading empty edits and the media start of the first real edit.
  const elst = path(m, trak, "edts", "elst");
  if (elst) {
    const e = body(elst);
    const ev1 = m[e] === 1;
    const n = u32(m, e + 4);
    let p = e + 8;
    for (let i = 0; i < n; i++) {
      const duration = ev1 ? u64(m, p) : u32(m, p);
      const mediaTime = ev1 ? s64(m, p + 8) : s32(m, p + 4);
      p += ev1 ? 20 : 12;
      if (mediaTime === -1) track.emptyStart += duration / movieScale;
      else {
        track.mediaStart = mediaTime;
        if (duration > 0) track.presentEnd = track.emptyStart + duration / movieScale;
        break;
      }
    }
  }

  const builder = new SampleBuilder();
  const find = (type: string) => child(m, stbl, type);
  const stsz = find("stsz");
  const stz2 = find("stz2");
  const stco = find("stco");
  const co64 = find("co64");
  const stsc = find("stsc");
  const stts = find("stts");
  if (!(stsz || stz2) || !(stco || co64) || !stsc || !stts) return { track, builder };

  // Sizes.
  let sizes: number[] = [];
  if (stsz) {
    const q = body(stsz);
    const uniform = u32(m, q + 4);
    const count = u32(m, q + 8);
    sizes = uniform ? new Array<number>(count).fill(uniform) : Array.from({ length: count }, (_, i) => u32(m, q + 12 + i * 4));
  } else if (stz2) {
    const q = body(stz2);
    const field = m[q + 7];
    const count = u32(m, q + 8);
    for (let i = 0; i < count; i++) {
      const at = q + 12;
      sizes.push(field === 16 ? u16(m, at + i * 2) : field === 8 ? m[at + i] : (m[at + (i >> 1)] >> (i & 1 ? 0 : 4)) & 15);
    }
  }
  const count = sizes.length;
  if (!count) return { track, builder };

  // Chunk offsets and samples per chunk.
  const chunks: number[] = [];
  if (stco) {
    const q = body(stco);
    for (let i = 0, n = u32(m, q + 4); i < n; i++) chunks.push(u32(m, q + 8 + i * 4));
  } else if (co64) {
    const q = body(co64);
    for (let i = 0, n = u32(m, q + 4); i < n; i++) chunks.push(u64(m, q + 8 + i * 8));
  }
  const sc = body(stsc);
  const runs = Array.from({ length: u32(m, sc + 4) }, (_, i) => ({ first: u32(m, sc + 8 + i * 12), per: u32(m, sc + 12 + i * 12) }));
  const offsets = new Float64Array(count);
  let s = 0;
  for (let r = 0; r < runs.length && s < count; r++) {
    const last = r + 1 < runs.length ? runs[r + 1].first - 1 : chunks.length;
    for (let c = runs[r].first; c <= last && s < count; c++) {
      let pos = chunks[c - 1];
      if (pos === undefined) break;
      for (let j = 0; j < runs[r].per && s < count; j++) {
        offsets[s] = pos;
        pos += sizes[s++];
      }
    }
  }
  if (s < count) throw new RemuxError("damaged", "sample table does not add up");

  // Times.
  const durations = new Uint32Array(count);
  const st = body(stts);
  for (let i = 0, n = u32(m, st + 4), at = 0; i < n && at < count; i++) {
    const c = u32(m, st + 8 + i * 8);
    const delta = u32(m, st + 12 + i * 8);
    for (let j = 0; j < c && at < count; j++) durations[at++] = delta;
  }
  const cto = new Int32Array(count);
  const ctts = find("ctts");
  if (ctts) {
    const q = body(ctts);
    const v = m[q];
    for (let i = 0, n = u32(m, q + 4), at = 0; i < n && at < count; i++) {
      const c = u32(m, q + 8 + i * 8);
      const off = v ? s32(m, q + 12 + i * 8) : u32(m, q + 12 + i * 8) | 0;
      for (let j = 0; j < c && at < count; j++) cto[at++] = off;
    }
  }
  const keys = new Uint8Array(count).fill(1);
  const stss = find("stss");
  if (stss) {
    keys.fill(0);
    const q = body(stss);
    for (let i = 0, n = u32(m, q + 4); i < n; i++) {
      const at = u32(m, q + 8 + i * 4) - 1;
      if (at >= 0 && at < count) keys[at] = 1;
    }
  }
  let dts = 0;
  for (let i = 0; i < count; i++) {
    builder.push(offsets[i], sizes[i], dts, cto[i], durations[i], keys[i] === 1);
    dts += durations[i];
  }
  return { track, builder };
}

/** Presentation time in seconds of sample `i` of a track. */
export function presentation(t: IsoTrack, i: number): number {
  return (t.samples.dts[i] + t.samples.cto[i] - t.mediaStart) / t.timescale + t.emptyStart;
}
