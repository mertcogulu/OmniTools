/** Lossless edits of MP4 / MOV files: mute, trim at keyframes, change container, rotate. */
import { ascii, u16, u32, Writer } from "./bytes";
import { presentation, RemuxError, sliceSamples, type IsoMovie, type IsoTrack } from "./iso-demux";
import { ftypBox, muxIso, type MuxTrack } from "./iso-mux";

/** Codecs that may be stored in an ISO MP4 file (sample entry fourcc). */
const MP4_VIDEO = new Set(["avc1", "avc3", "hvc1", "hev1", "av01", "vp09", "vp08", "mp4v", "dvh1", "dvhe", "dva1", "dvav", "s263", "mjp2"]);
const MP4_AUDIO = new Set(["mp4a", "ac-3", "ec-3", "ac-4", "Opus", "fLaC", "alac", "mha1", "mhm1", "samr", "sawb"]);
const MP4_TEXT = new Set(["tx3g", "wvtt", "stpp"]);

/** The edit that keeps every sample's presentation time, shifted by `shift` seconds, cut at `end`. */
function edit(t: IsoTrack, from: number, to: number, shift: number, end?: number) {
  const s = t.samples;
  const x = (s.dts[from] - t.mediaStart) / t.timescale + t.emptyStart - shift;
  const empty = x > 0 ? x : 0;
  const mediaTime = x > 0 ? 0 : Math.round(-x * t.timescale);
  let last = 0;
  for (let i = from; i < to; i++) last = Math.max(last, presentation(t, i) + s.duration[i] / t.timescale);
  if (t.presentEnd !== undefined) last = Math.min(last, t.presentEnd);
  let stop = last - shift;
  if (end !== undefined) stop = Math.min(stop, end - shift);
  return { empty, mediaTime, duration: stop - empty };
}

function whole(t: IsoTrack, stsd = t.stsd): MuxTrack {
  return { track: t, samples: t.samples, stsd, ...edit(t, 0, t.samples.count, 0) };
}

/** The source's ftyp for same-container edits; a clean one for fragmented sources. */
function sameFtyp(m: IsoMovie, container: "mp4" | "mov"): Uint8Array {
  if (m.ftyp && !m.fragmented) {
    const n = u32(m.ftyp, 0);
    if (n <= m.ftyp.length) return m.ftyp.slice(0, n);
  }
  return container === "mov" ? ftypBox("qt  ", 0, ["qt  "]) : isoFtyp(m.tracks);
}

export function isoFtyp(tracks: IsoTrack[]): Uint8Array {
  const brands = ["isom", "iso2", "mp41"];
  if (tracks.some((t) => t.format === "avc1" || t.format === "avc3")) brands.push("avc1");
  return ftypBox("isom", 0x200, brands);
}

const typeOf = (container: "mp4" | "mov") => (container === "mov" ? "video/quicktime" : "video/mp4");

export function muteIso(file: Blob, m: IsoMovie, container: "mp4" | "mov", keepTags: boolean): { blob: Blob; removed: IsoTrack[] } {
  const removed = m.tracks.filter((t) => t.kind === "audio");
  if (!removed.length) throw new RemuxError("no_audio");
  const kept = m.tracks.filter((t) => t.kind === "video" || t.kind === "subtitle");
  if (!kept.some((t) => t.kind === "video")) throw new RemuxError("no_video");
  return { blob: muxIso(file, kept.map((t) => whole(t)), { movie: m, ftyp: sameFtyp(m, container), keepTags, type: typeOf(container) }), removed };
}

export interface CutPlan {
  /** The actual start (a keyframe) and end, in seconds of the source. */
  start: number;
  end: number;
}

/** Where a cut from `t0` to `t1` really starts: the last video keyframe at or before `t0`. */
export function planIsoCut(m: IsoMovie, t0: number, t1: number): CutPlan {
  const video = m.tracks.find((t) => t.kind === "video");
  let start = t0;
  if (video) {
    const s = video.samples;
    let best = -1;
    let first = -1;
    for (let i = 0; i < s.count; i++) {
      if (!s.key[i]) continue;
      if (first < 0) first = i;
      const p = presentation(video, i);
      if (p <= t0 + 1e-6 && (best < 0 || p > presentation(video, best))) best = i;
    }
    if (best < 0) best = Math.max(0, first);
    start = Math.max(0, presentation(video, best));
  }
  return { start, end: Math.max(start, t1) };
}

export function trimIso(file: Blob, m: IsoMovie, container: "mp4" | "mov", t0: number, t1: number, keepTags: boolean): { blob: Blob; plan: CutPlan } {
  const plan = planIsoCut(m, t0, t1);
  const { start, end } = plan;
  if (end - start < 0.001) throw new RemuxError("empty_range");
  const out: MuxTrack[] = [];
  for (const t of m.tracks) {
    if (t.kind === "other") continue;
    const s = t.samples;
    let from = -1;
    let to = -1;
    if (t.kind === "video") {
      // From the keyframe at the cut, through the last sample (decode order) shown before the end.
      for (let i = 0; i < s.count; i++) if (s.key[i] && Math.abs(presentation(t, i) - start) < 1e-6) from = i;
      if (from < 0) for (let i = 0; i < s.count; i++) if (s.key[i] && presentation(t, i) <= start + 1e-6) from = i;
      if (from < 0) continue;
      for (let i = from; i < s.count; i++) if (presentation(t, i) < end) to = i + 1;
    } else {
      for (let i = 0; i < s.count; i++) {
        const p = presentation(t, i);
        const q = p + s.duration[i] / t.timescale;
        if (from < 0 && q > start) from = i;
        if (p < end) to = i + 1;
      }
    }
    if (from < 0 || to <= from) continue;
    const e = edit(t, from, to, start, end);
    if (e.duration <= 0) continue;
    out.push({ track: t, samples: sliceSamples(s, from, to), stsd: t.stsd, ...e });
  }
  if (!out.some((t) => t.track.kind === "video")) throw new RemuxError("empty_range");
  return { blob: muxIso(file, out, { movie: m, ftyp: sameFtyp(m, container), keepTags: keepTags, type: typeOf(container) }), plan };
}

export interface ConvertResult {
  blob: Blob;
  left: { track: IsoTrack; reason: "codec" | "data" }[];
}

/** MOV → MP4 or MP4 → MOV: the same samples in the other container. */
export function convertIso(file: Blob, m: IsoMovie, target: "mp4" | "mov", keepTags: boolean): ConvertResult {
  const left: ConvertResult["left"] = [];
  const kept: MuxTrack[] = [];
  for (const t of m.tracks) {
    if (t.kind === "other") {
      left.push({ track: t, reason: "data" });
      continue;
    }
    if (target === "mp4") {
      const ok = t.kind === "video" ? MP4_VIDEO : t.kind === "audio" ? MP4_AUDIO : MP4_TEXT;
      if (!ok.has(t.format)) {
        left.push({ track: t, reason: "codec" });
        continue;
      }
      kept.push(whole(t, t.kind === "audio" ? isoAudioStsd(t.stsd) : t.stsd));
    } else kept.push(whole(t, t.kind === "audio" ? quickTimeAudioStsd(t.stsd) : t.stsd));
  }
  if (!kept.some((t) => t.track.kind === "video")) {
    const v = m.tracks.find((t) => t.kind === "video");
    throw new RemuxError(v ? "codec" : "no_video", v?.format);
  }
  const ftyp = target === "mov" ? ftypBox("qt  ", 0x20050300, ["qt  "]) : isoFtyp(kept.map((t) => t.track));
  return { blob: muxIso(file, kept, { movie: m, ftyp, keepTags, type: typeOf(target) }), left };
}

/**
 * QuickTime stores audio descriptions in versions 1 and 2 (extra fields, codec boxes inside
 * `wave`). ISO players expect version 0 with the codec box directly inside: rebuild it.
 */
export function isoAudioStsd(stsd: Uint8Array): Uint8Array {
  const e = 16; // stsd header (8) + version/flags (4) + entry count (4)
  const entrySize = u32(stsd, e);
  const format = ascii(stsd, e + 4, 4);
  const version = u16(stsd, e + 16);
  if (version === 0) return stsd;
  const channels = u16(stsd, e + 24);
  const bits = u16(stsd, e + 26);
  let rate = u32(stsd, e + 32) >>> 16;
  const kids = e + 36 + (version === 1 ? 16 : 36);
  if (version === 2) {
    // v2 keeps the real rate as a float64 and the channel count separately.
    rate = Math.round(new DataView(stsd.buffer, stsd.byteOffset).getFloat64(e + 40));
  }
  const end = e + entrySize;
  const children: Uint8Array[] = [];
  const walk = (from: number, to: number) => {
    for (let p = from; p + 8 <= to; ) {
      const n = u32(stsd, p);
      const type = ascii(stsd, p + 4, 4);
      if (n < 8 || p + n > to) break;
      if (type === "wave") walk(p + 8, p + n);
      else if (["esds", "dOps", "dfLa", "dac3", "dec3", "alac", "btrt", "chnl"].includes(type)) children.push(stsd.slice(p, p + n));
      p += n;
    }
  };
  walk(kids, end);
  const w = new Writer();
  w.full("stsd", 0, 0, () => {
    w.u32(1).box(format, () => {
      w.zeros(6).u16(1).zeros(8).u16(version === 2 ? u32(stsd, e + 48) : channels).u16(bits || 16).u16(0).u16(0);
      w.u32(rate < 65536 ? rate * 65536 : 0);
      children.forEach((c) => w.bytes(c));
    });
  });
  return w.done();
}

/**
 * QuickTime players read AAC from a version-1 sound description whose `wave` box holds the
 * codec configuration (as AVFoundation writes it). Other codecs are kept as they are.
 */
export function quickTimeAudioStsd(stsd: Uint8Array): Uint8Array {
  const e = 16;
  const format = ascii(stsd, e + 4, 4);
  if (format !== "mp4a" || u16(stsd, e + 16) !== 0) return stsd;
  const entryEnd = e + u32(stsd, e);
  let esds: Uint8Array | null = null;
  for (let p = e + 36; p + 8 <= entryEnd; ) {
    const n = u32(stsd, p);
    if (n < 8 || p + n > entryEnd) break;
    if (ascii(stsd, p + 4, 4) === "esds") esds = stsd.slice(p, p + n);
    p += n;
  }
  if (!esds) return stsd;
  const channels = u16(stsd, e + 24);
  const rate = u32(stsd, e + 32);
  const w = new Writer();
  w.full("stsd", 0, 0, () => {
    w.u32(1).box("mp4a", () => {
      w.zeros(6).u16(1).u16(1).u16(0).u32(0).u16(channels).u16(16).u16(0xfffe).u16(0).u32(rate);
      w.u32(1024).u32(0).u32(0).u32(2);
      w.box("wave", () => {
        w.box("frma", () => w.ascii("mp4a"));
        w.box("mp4a", () => w.u32(0));
        w.bytes(esds!);
        w.u32(8).u32(0);
      });
    });
  });
  return w.done();
}

/** Current display rotation of a track, from its matrix (0, 90, 180 or 270). */
export function matrixRotation(matrix: Uint8Array): number {
  const a = (matrix[0] << 24) | (matrix[1] << 16) | (matrix[2] << 8) | matrix[3];
  const b = (matrix[4] << 24) | (matrix[5] << 16) | (matrix[6] << 8) | matrix[7];
  const deg = Math.round((Math.atan2(b, a) * 180) / Math.PI / 90) * 90;
  return ((deg % 360) + 360) % 360;
}

/** The matrix that shows a width × height picture turned clockwise by `deg`, as cameras write it. */
export function rotationMatrix(deg: number, width: number, height: number): Uint8Array {
  const one = 0x10000;
  const m: Record<number, number[]> = {
    0: [one, 0, 0, 0, one, 0, 0, 0],
    90: [0, one, 0, -one, 0, 0, height * one, 0],
    180: [-one, 0, 0, 0, -one, 0, width * one, height * one],
    270: [0, -one, 0, one, 0, 0, 0, width * one],
  };
  const [a, b, u, c, d, v, x, y] = m[deg];
  const w = new Writer();
  [a, b, u, c, d, v, x, y, 0x40000000].forEach((n) => w.u32(n >>> 0));
  return w.done();
}

/** Lossless rotation: only the 36-byte matrix of each video track changes; every other byte is kept. */
export function rotateIso(file: Blob, m: IsoMovie, deg: number, container: "mp4" | "mov"): Blob {
  const videos = m.tracks.filter((t) => t.kind === "video").sort((a, b) => a.matrixOffset - b.matrixOffset);
  if (!videos.length) throw new RemuxError("no_video");
  const parts: BlobPart[] = [];
  let at = 0;
  for (const t of videos) {
    const turned = (matrixRotation(t.tkhd.matrix) + deg) % 360;
    parts.push(file.slice(at, t.matrixOffset), rotationMatrix(turned, t.tkhd.width >>> 16, t.tkhd.height >>> 16) as Uint8Array<ArrayBuffer>);
    at = t.matrixOffset + 36;
  }
  parts.push(file.slice(at));
  return new Blob(parts, { type: typeOf(container) });
}
