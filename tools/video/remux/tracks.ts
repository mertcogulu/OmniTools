/**
 * One model for tracks moving between containers (or coming out of an encoder), and writers that
 * turn tracks into MP4 or Matroska. Frames are byte ranges of the source, new bytes, or a mix
 * (H.264 rewritten from start codes to NAL lengths).
 */
import type { Pieces } from "./bytes";
import * as C from "./codecs";
import type { Colour } from "./codecs";
import type { IsoMovie, IsoTrack, Samples } from "./iso-demux";
import { muxIso, type MuxTrack } from "./iso-mux";
import { isoFtyp, rotationMatrix } from "./iso-ops";
import { concat, el, floatEl, ID, strEl, uintEl } from "./mkv";
import { muxMatroska, type OutTrack } from "./mkv-write";

export type Part = Uint8Array | [number, number];

export interface Frame {
  /** Presentation time in seconds on the shared timeline (0 is where the video starts). */
  pts: number;
  /** Decode time in seconds, for interleaving tracks. */
  dts: number;
  /** Seconds, when the source states it. */
  dur?: number;
  key: boolean;
  /** Bytes the frame takes in MP4 (differs from the source range when the track rewrites it). */
  size: number;
  /** A byte range of the source, new bytes, or a mix. */
  data: Part | Part[];
}

export interface MkvEntry {
  codec: string;
  codecPrivate?: Uint8Array;
  /** Nanoseconds the decoder drops at the start (Opus pre-skip). */
  codecDelay?: number;
  seekPreRoll?: number;
}

export interface Track {
  kind: "video" | "audio";
  /** Readable codec name, for messages. */
  name: string;
  /** Decode order. */
  frames: Frame[];
  /** The source's exact timescale, when its times are exact integers in it. */
  timescale?: number;
  /** How finely the source rounded its timestamps (seconds); 0 when exact. */
  precision: number;
  /** Nominal frame duration in seconds, when stated. */
  frameDuration?: number;
  /** Where the whole presentation ends (seconds), a hint for the last frame's duration. */
  end?: number;
  /** Frames presented at or after this time are hidden by the source (an MP4 edit's end). */
  presentEnd?: number;
  language: string;
  width: number;
  height: number;
  displayWidth: number;
  displayHeight: number;
  rate: number;
  channels: number;
  bits: number;
  /** How to describe the track in MP4 (a sample entry), or null when MP4 cannot hold it. */
  mp4: { entry: Uint8Array; format: string } | null;
  /** How to describe it in Matroska, or null when this writer cannot. */
  mkv: MkvEntry | null;
  /** Writes frame i as MP4 stores it, when that differs from the source bytes (start-code H.264). */
  pieces?: (i: number, out: Pieces) => void;
  /** How WebCodecs decodes the frames (the source bytes, as `data` holds them), when it can. */
  decode?: { codec: string; description?: Uint8Array; colorSpace?: Colour };
}

/** Seconds between 1904-01-01 (MP4) and 2001-01-01 (Matroska DateUTC). */
export const EPOCH_GAP = 2082844800 + 978307200;

const median = (v: number[]) => {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  return s[s.length >> 1];
};

function writeParts(data: Part | Part[], out: Pieces) {
  const list = data instanceof Uint8Array || typeof data[0] === "number" ? [data as Part] : (data as Part[]);
  for (const p of list) {
    if (p instanceof Uint8Array) out.bytes(p);
    else out.range(p[0], p[1]);
  }
}
/** One part for the Matroska writer: ranges stay ranges, mixes are joined. */
function flat(d: Part | Part[]): Uint8Array | [number, number] {
  if (d instanceof Uint8Array || typeof d[0] === "number") return d as Uint8Array | [number, number];
  const list = d as Part[];
  if (list.some((p) => !(p instanceof Uint8Array))) throw new Error("mixed frame parts need the source");
  return concat(...(list as Uint8Array[]));
}
const isRange = (d: Part | Part[]): d is [number, number] => !(d instanceof Uint8Array) && typeof d[0] === "number";

// ---------- MP4 ----------

interface Timed {
  timescale: number;
  ticks: number[];
  lastDuration: number;
}

/** Presentation times in a track timescale; video snaps to its frame grid when the stream has one. */
function timeTrack(t: Track): Timed {
  const seconds = t.frames.map((f) => f.pts);
  const sorted = [...seconds].sort((a, b) => a - b);
  let lastIdx = 0;
  seconds.forEach((v, k) => v >= seconds[lastIdx] && (lastIdx = k));
  const stated = t.frames[lastIdx]?.dur;
  if (t.timescale && t.precision === 0) {
    const ts = t.timescale;
    const ticks = seconds.map((s) => Math.round(s * ts));
    const steps = [...ticks].sort((a, b) => a - b);
    return { timescale: ts, ticks, lastDuration: stated !== undefined ? Math.round(stated * ts) : median(steps.slice(1).map((v, i) => v - steps[i])) || 1 };
  }
  const unit = t.precision;
  const last = sorted[sorted.length - 1];
  const tail = stated !== undefined ? stated : t.end !== undefined && t.end - last > 0 && t.end - last <= 1 ? t.end - last : 0;
  if (t.kind === "video") {
    const steps = sorted.slice(1).map((v, i) => v - sorted[i]).filter((d) => d > 0);
    const dd = t.frameDuration ?? median(steps);
    if (dd > 0 && seconds.every((s) => Math.abs(s - Math.round(s / dd) * dd) <= unit * 1.01)) {
      for (const ts of [90000, 24000, 30000, 60000, 48000, 120000]) {
        const tick = dd * ts;
        if (Math.abs(tick - Math.round(tick)) < 0.02) {
          const frame = Math.round(tick);
          return { timescale: ts, ticks: seconds.map((s) => Math.round(s / dd) * frame), lastDuration: tail > dd / 2 ? Math.round(tail * ts) : frame };
        }
      }
    }
    const ts = 90000;
    const frame = dd || 1 / 30;
    return { timescale: ts, ticks: seconds.map((s) => Math.round(s * ts)), lastDuration: Math.round((tail > frame / 2 ? tail : frame) * ts) };
  }
  const ts = t.rate > 0 ? t.rate : 48000;
  let ticks = seconds.map((s) => Math.round(s * ts));
  // Audio frames usually hold a fixed number of samples (1024 for AAC, 960 for Opus): use it
  // when the rounded timestamps agree with it everywhere, so the durations are exact.
  const m = median(ticks.slice(1).map((v, i) => v - ticks[i]));
  if (m > 0 && ticks.every((v, k) => Math.abs(ticks[0] + k * m - v) <= Math.ceil(ts * unit) + 1)) ticks = ticks.map((_, k) => ticks[0] + k * m);
  return { timescale: ts, ticks, lastDuration: stated !== undefined ? Math.round(stated * ts) : m || Math.round(ts * 0.02) };
}

export function writeMp4(source: Blob, tracks: Track[], opts: { created: number; keepTags: boolean; tags?: Uint8Array[]; rotation?: number }): Blob {
  const mux: MuxTrack[] = tracks.map((t, n) => {
    const timed = timeTrack(t);
    const P = timed.ticks;
    // Decode times are the presentation times in order; B-frames get composition offsets.
    const D = [...P].sort((a, b) => a - b);
    let offset = 0;
    for (let k = 0; k < P.length; k++) offset = Math.max(offset, D[k] - P[k]);
    const count = P.length;
    const samples: Samples = {
      count,
      offset: new Float64Array(count),
      size: new Uint32Array(count),
      dts: new Float64Array(count),
      cto: new Int32Array(count),
      duration: new Uint32Array(count),
      key: new Uint8Array(count),
    };
    let total = 0;
    let ranges = true;
    for (let k = 0; k < count; k++) {
      const f = t.frames[k];
      samples.offset[k] = isRange(f.data) ? f.data[0] : 0;
      if (!isRange(f.data)) ranges = false;
      samples.size[k] = f.size;
      samples.dts[k] = D[k] - D[0];
      samples.cto[k] = P[k] - D[k] + offset;
      samples.duration[k] = k + 1 < count ? D[k + 1] - D[k] : timed.lastDuration;
      samples.key[k] = t.kind === "audio" || f.key ? 1 : 0;
      total += samples.duration[k];
    }
    const ts = timed.timescale;
    const start = D[0] / ts;
    const empty = Math.max(0, start);
    const mediaTime = offset + (start < 0 ? -D[0] : 0);
    let duration = (offset + total - mediaTime) / ts;
    if (t.presentEnd !== undefined) duration = Math.min(duration, t.presentEnd - empty);
    const video = t.kind === "video";
    const dw = t.displayWidth || t.width;
    const dh = t.displayHeight || t.height;
    const stsd = C.stsdBox(t.mp4!.entry);
    const track: IsoTrack = {
      id: n + 1,
      handler: video ? "vide" : "soun",
      kind: t.kind,
      timescale: ts,
      language: C.packLanguage(t.language),
      stsd,
      format: t.mp4!.format,
      tkhd: { flags: 3, layer: 0, alternateGroup: video ? 0 : 1, volume: video ? 0 : 0x100, matrix: video && opts.rotation ? rotationMatrix(opts.rotation, dw, dh) : C.identityMatrix(), width: video ? dw * 0x10000 : 0, height: video ? dh * 0x10000 : 0 },
      matrixOffset: 0,
      mediaStart: 0,
      emptyStart: 0,
      samples,
    };
    return { track, samples, stsd, empty, mediaTime, duration, pieces: t.pieces ?? (ranges ? undefined : (i: number, out: Pieces) => writeParts(t.frames[i].data, out)) };
  });
  const movie: IsoMovie = { brand: "isom", timescale: 1000, created: opts.created, modified: opts.created, tracks: mux.map((m) => m.track), tags: opts.tags ?? [], fragmented: false };
  return muxIso(source, mux, { movie, ftyp: isoFtyp(movie.tracks), keepTags: opts.keepTags, type: "video/mp4" });
}

// ---------- Matroska ----------

const TE = {
  TrackUID: 0x73c5,
  FlagLacing: 0x9c,
  Language: 0x22b59c,
  CodecPrivate: 0x63a2,
  CodecDelay: 0x56aa,
  SeekPreRoll: 0x56bb,
  Video: 0xe0,
  PixelWidth: 0xb0,
  PixelHeight: 0xba,
  DisplayWidth: 0x54b0,
  DisplayHeight: 0x54ba,
  Audio: 0xe1,
  SamplingFrequency: 0xb5,
  Channels: 0x9f,
  BitDepth: 0x6264,
};

export function trackEntry(n: number, t: Track, defaultDuration: number): Uint8Array {
  const m = t.mkv!;
  const parts: Uint8Array[] = [uintEl(ID.TrackNumber, n), uintEl(TE.TrackUID, n), uintEl(ID.TrackType, t.kind === "video" ? 1 : 2), uintEl(TE.FlagLacing, 0), strEl(TE.Language, t.language), strEl(ID.CodecID, m.codec)];
  if (m.codecPrivate) parts.push(el(TE.CodecPrivate, m.codecPrivate));
  if (defaultDuration) parts.push(uintEl(ID.DefaultDuration, defaultDuration));
  if (m.codecDelay) parts.push(uintEl(TE.CodecDelay, m.codecDelay));
  if (m.seekPreRoll) parts.push(uintEl(TE.SeekPreRoll, m.seekPreRoll));
  if (t.kind === "video") {
    const v = [uintEl(TE.PixelWidth, t.width), uintEl(TE.PixelHeight, t.height)];
    if (t.displayWidth && t.displayHeight && (t.displayWidth !== t.width || t.displayHeight !== t.height)) v.push(uintEl(TE.DisplayWidth, t.displayWidth), uintEl(TE.DisplayHeight, t.displayHeight));
    parts.push(el(TE.Video, concat(...v)));
  } else {
    const a = [floatEl(TE.SamplingFrequency, t.rate), uintEl(TE.Channels, t.channels)];
    if (t.bits) a.push(uintEl(TE.BitDepth, t.bits));
    parts.push(el(TE.Audio, concat(...a)));
  }
  return el(ID.TrackEntry, concat(...parts));
}

export function writeMkv(source: Blob, tracks: Track[], opts: { doc: "webm" | "matroska"; created: number; keepTags: boolean }): Blob {
  // Presentation times (Opus: plus the pre-skip, which Matroska takes out with CodecDelay).
  const pts = tracks.map((t) => t.frames.map((f) => f.pts + (t.mkv?.codecDelay ?? 0) / 1e9));
  const durs = tracks.map((t, k) => {
    const order = t.frames.map((_, i) => i).sort((a, b) => pts[k][a] - pts[k][b]);
    const out = new Array<number>(t.frames.length);
    const steps: number[] = [];
    order.forEach((i, j) => {
      if (j + 1 < order.length) steps.push(pts[k][order[j + 1]] - pts[k][i]);
    });
    const typical = t.frameDuration ?? median(steps.filter((s) => s > 0));
    order.forEach((i, j) => {
      out[i] = t.frames[i].dur ?? (j + 1 < order.length ? pts[k][order[j + 1]] - pts[k][i] : typical || 0.02);
    });
    return out;
  });
  // Matroska has no edit lists: start at the last video keyframe at or before the start, drop
  // sound that ends before it and what the source hides at the end (encoder padding).
  const vk = tracks.findIndex((t) => t.kind === "video");
  const vp = pts[vk];
  let firstKey = 0;
  tracks[vk].frames.forEach((f, i) => f.key && vp[i] <= 1e-9 && (firstKey = i));
  const cut = Math.min(0, vp[firstKey] ?? 0);
  const keep = tracks.map((t, k) =>
    t.frames.map((_, i) => {
      const p = pts[k][i];
      if (t.presentEnd !== undefined && p >= t.presentEnd - 1e-9) return false;
      if (k === vk) return i >= firstKey && p >= cut - 1e-9;
      return p + durs[k][i] > cut + 1e-9;
    }),
  );
  let base = 0;
  keep.forEach((list, k) => list.forEach((on, i) => on && (base = Math.min(base, pts[k][i]))));
  const ms = (s: number) => Math.round((s - base) * 1000);

  const out: OutTrack[] = tracks.map((t, k) => {
    const frames = t.frames
      .map((f, i) => ({ f, i }))
      .filter(({ i }) => keep[k][i])
      .map(({ f, i }) => ({ time: ms(pts[k][i]), dts: f.dts, key: t.kind === "audio" || f.key, duration: durs[k][i] * 1000, data: flat(f.data) }));
    // Constant when every frame lasts the same, the last one allowed to be shorter (it carries
    // its own BlockDuration): a constant-rate track cut where the source ends.
    const d = durs[k];
    let lastShown = 0;
    pts[k].forEach((p, i) => p > pts[k][lastShown] && (lastShown = i));
    const rest = d.filter((_, i) => i !== lastShown);
    const step = rest[0] ?? 0;
    const constant = d.length > 1 && rest.every((x) => Math.abs(x - step) < 1e-9) && d[lastShown] <= step + 1e-9 ? Math.round(step * 1e9) : 0;
    return { number: k + 1, video: t.kind === "video", entry: trackEntry(k + 1, t, constant), frames };
  });
  const info: Uint8Array[] = [];
  if (opts.keepTags && opts.created > EPOCH_GAP) {
    let v = (opts.created - EPOCH_GAP) * 1e9;
    const b = new Uint8Array(8);
    for (let i = 7; i >= 0; i--) {
      b[i] = v % 256;
      v = Math.floor(v / 256);
    }
    info.push(el(ID.DateUTC, b));
  }
  return muxMatroska(source, out, { doc: opts.doc, info });
}
