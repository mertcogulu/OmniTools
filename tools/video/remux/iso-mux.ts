/**
 * MP4 / MOV muxer for remuxing: writes ftyp, a fresh moov (index first, so the file starts
 * playing before it is fully downloaded) and an mdat made of byte ranges of the source file.
 * Sample data is never decoded or copied into memory; the output Blob references the source.
 */
import { blobOf, Pieces, Writer } from "./bytes";
import type { IsoMovie, IsoTrack, Samples } from "./iso-demux";

export interface MuxTrack {
  track: IsoTrack;
  samples: Samples;
  stsd: Uint8Array;
  /** Leading empty edit (seconds), media time where presentation starts, presentation length (seconds). */
  empty: number;
  mediaTime: number;
  duration: number;
  matrix?: Uint8Array;
  /** Writes sample `i` when its bytes are not one range of the source (sizes already final). */
  pieces?: (i: number, out: Pieces) => void;
}

export interface MuxOptions {
  movie: IsoMovie;
  ftyp: Uint8Array;
  keepTags: boolean;
  type: string;
}

const MOVIE_SCALE = 1000;
const MAX_CHUNK = 256;
const IDENTITY = (() => {
  const w = new Writer();
  [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].forEach((v) => w.u32(v));
  return w.done();
})();

export function ftypBox(major: string, minor: number, compatible: string[]): Uint8Array {
  const w = new Writer();
  w.box("ftyp", () => {
    w.ascii(major).u32(minor);
    compatible.forEach((c) => w.ascii(c));
  });
  return w.done();
}

export function muxIso(source: Blob, tracks: MuxTrack[], opts: MuxOptions): Blob {
  // Interleave by source position, keeping each track in decode order.
  const data = new Pieces();
  const chunks = tracks.map(() => ({ offsets: [] as number[], counts: [] as number[] }));
  const next = tracks.map(() => 0);
  let lastTrack = -1;
  for (;;) {
    let pick = -1;
    for (let t = 0; t < tracks.length; t++) {
      if (next[t] >= tracks[t].samples.count) continue;
      if (pick < 0 || tracks[t].samples.offset[next[t]] < tracks[pick].samples.offset[next[pick]]) pick = t;
    }
    if (pick < 0) break;
    const s = tracks[pick].samples;
    const i = next[pick]++;
    const c = chunks[pick];
    if (pick !== lastTrack || c.counts[c.counts.length - 1] >= MAX_CHUNK) {
      c.offsets.push(data.total);
      c.counts.push(0);
    }
    c.counts[c.counts.length - 1]++;
    const t = tracks[pick];
    if (t.pieces) t.pieces(i, data);
    else data.range(s.offset[i], s.offset[i] + s.size[i]);
    lastTrack = pick;
  }

  const dataSize = data.total;
  const large = dataSize + 8 > 0xffffffff;
  const mdatHeader = new Writer();
  if (large) mdatHeader.u32(1).ascii("mdat").u64(dataSize + 16);
  else mdatHeader.u32(dataSize + 8).ascii("mdat");
  const header = mdatHeader.done();

  let co64 = dataSize + opts.ftyp.length + 64 * 1024 * 1024 > 0xffffffff;
  let moov = buildMoov(tracks, chunks, 0, co64, opts);
  let base = opts.ftyp.length + moov.length + header.length;
  if (!co64 && base + dataSize > 0xffffffff) {
    co64 = true;
    moov = buildMoov(tracks, chunks, 0, co64, opts);
    base = opts.ftyp.length + moov.length + header.length;
  }
  moov = buildMoov(tracks, chunks, base, co64, opts);
  return blobOf([opts.ftyp, moov, header, ...data.parts(source)], opts.type);
}

function buildMoov(tracks: MuxTrack[], chunks: { offsets: number[]; counts: number[] }[], base: number, co64: boolean, opts: MuxOptions): Uint8Array {
  const w = new Writer();
  const created = opts.keepTags ? opts.movie.created : 0;
  const modified = opts.keepTags ? opts.movie.modified : 0;
  const movieDuration = Math.max(0, ...tracks.map((t) => Math.round((t.empty + t.duration) * MOVIE_SCALE)));
  const wide = (...v: number[]) => v.some((x) => x > 0xffffffff);
  w.box("moov", () => {
    const v1 = wide(created, modified, movieDuration);
    w.full("mvhd", v1 ? 1 : 0, 0, () => {
      if (v1) w.u64(created).u64(modified).u32(MOVIE_SCALE).u64(movieDuration);
      else w.u32(created).u32(modified).u32(MOVIE_SCALE).u32(movieDuration);
      w.u32(0x10000).u16(0x100).zeros(10).bytes(IDENTITY).zeros(24).u32(tracks.length + 1);
    });
    tracks.forEach((t, n) => writeTrak(w, t, n + 1, chunks[n], base, co64, created, modified));
    if (opts.keepTags) opts.movie.tags.forEach((b) => w.bytes(b));
  });
  return w.done();
}

function writeTrak(w: Writer, t: MuxTrack, id: number, chunks: { offsets: number[]; counts: number[] }, base: number, co64: boolean, created: number, modified: number) {
  const s = t.samples;
  const src = t.track;
  const trackDuration = Math.round((t.empty + t.duration) * MOVIE_SCALE);
  let mediaDuration = 0;
  for (let i = 0; i < s.count; i++) mediaDuration += s.duration[i];
  const wide = (...v: number[]) => v.some((x) => x > 0xffffffff);
  w.box("trak", () => {
    const tv1 = wide(created, modified, trackDuration);
    w.full("tkhd", tv1 ? 1 : 0, (src.tkhd.flags | 3) & 0xf, () => {
      if (tv1) w.u64(created).u64(modified).u32(id).u32(0).u64(trackDuration);
      else w.u32(created).u32(modified).u32(id).u32(0).u32(trackDuration);
      w.zeros(8).u16(src.tkhd.layer).u16(src.tkhd.alternateGroup).u16(src.kind === "audio" ? 0x100 : 0).u16(0);
      w.bytes(t.matrix ?? src.tkhd.matrix).u32(src.tkhd.width).u32(src.tkhd.height);
    });
    w.box("edts", () => {
      const segment = Math.max(0, Math.round(t.duration * MOVIE_SCALE));
      const empty = Math.round(t.empty * MOVIE_SCALE);
      const ev1 = wide(segment, empty) || t.mediaTime > 0x7fffffff;
      w.full("elst", ev1 ? 1 : 0, 0, () => {
        w.u32(empty > 0 ? 2 : 1);
        const entry = (duration: number, mediaTime: number) => {
          if (ev1) w.u64(duration).s64(mediaTime);
          else w.u32(duration).u32(mediaTime < 0 ? 0xffffffff : mediaTime);
          w.u32(0x10000);
        };
        if (empty > 0) entry(empty, -1);
        entry(segment, t.mediaTime);
      });
    });
    w.box("mdia", () => {
      const mv1 = wide(created, modified, mediaDuration);
      w.full("mdhd", mv1 ? 1 : 0, 0, () => {
        if (mv1) w.u64(created).u64(modified).u32(src.timescale).u64(mediaDuration);
        else w.u32(created).u32(modified).u32(src.timescale).u32(mediaDuration);
        w.u16(src.language).u16(0);
      });
      const name = { video: "VideoHandler", audio: "SoundHandler", subtitle: "SubtitleHandler", other: "DataHandler" }[src.kind];
      w.full("hdlr", 0, 0, () => w.u32(0).ascii(src.handler).zeros(12).ascii(name).u8(0));
      w.box("minf", () => {
        if (src.kind === "video") w.full("vmhd", 0, 1, () => w.zeros(8));
        else if (src.kind === "audio") w.full("smhd", 0, 0, () => w.zeros(4));
        else w.full("nmhd", 0, 0, () => {});
        w.box("dinf", () => w.full("dref", 0, 0, () => w.u32(1).full("url ", 0, 1, () => {})));
        w.box("stbl", () => writeStbl(w, t, chunks, base, co64));
      });
    });
  });
}

function runs(values: ArrayLike<number>): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < values.length; i++) {
    const last = out[out.length - 1];
    if (last && last[1] === values[i]) last[0]++;
    else out.push([1, values[i]]);
  }
  return out;
}

function writeStbl(w: Writer, t: MuxTrack, chunks: { offsets: number[]; counts: number[] }, base: number, co64: boolean) {
  const s = t.samples;
  w.bytes(t.stsd);
  const stts = runs(s.duration);
  w.full("stts", 0, 0, () => {
    w.u32(stts.length);
    stts.forEach(([n, d]) => w.u32(n).u32(d));
  });
  let negative = false;
  let any = false;
  for (let i = 0; i < s.count; i++) {
    if (s.cto[i] !== 0) any = true;
    if (s.cto[i] < 0) negative = true;
  }
  if (any) {
    const ctts = runs(s.cto);
    w.full("ctts", negative ? 1 : 0, 0, () => {
      w.u32(ctts.length);
      ctts.forEach(([n, o]) => w.u32(n).u32(o));
    });
  }
  let keys = 0;
  for (let i = 0; i < s.count; i++) keys += s.key[i];
  if (keys < s.count) {
    w.full("stss", 0, 0, () => {
      w.u32(keys);
      for (let i = 0; i < s.count; i++) if (s.key[i]) w.u32(i + 1);
    });
  }
  let uniform = s.count > 0 ? s.size[0] : 0;
  for (let i = 1; i < s.count; i++) if (s.size[i] !== uniform) uniform = 0;
  w.full("stsz", 0, 0, () => {
    w.u32(uniform).u32(s.count);
    if (!uniform) for (let i = 0; i < s.count; i++) w.u32(s.size[i]);
  });
  const stsc: [number, number][] = [];
  chunks.counts.forEach((n, i) => {
    if (!stsc.length || stsc[stsc.length - 1][1] !== n) stsc.push([i + 1, n]);
  });
  w.full("stsc", 0, 0, () => {
    w.u32(stsc.length);
    stsc.forEach(([first, n]) => w.u32(first).u32(n).u32(1));
  });
  w.full(co64 ? "co64" : "stco", 0, 0, () => {
    w.u32(chunks.offsets.length);
    chunks.offsets.forEach((o) => (co64 ? w.u64(base + o) : w.u32(base + o)));
  });
}
