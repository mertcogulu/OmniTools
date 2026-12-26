/**
 * Joins videos one after another. When every clip has the same picture settings (codec setup,
 * size, rotation) the frames are copied: the clips' bytes are joined as one Blob, without copying
 * them, and only times and byte ranges change. Otherwise every clip is decoded and encoded again
 * into the first clip's frame (other shapes get black bars), and the sound is made one stream.
 */
import type { ReadAt } from "../container";
import type { Left } from "../remux/cross";
import { RemuxError } from "../remux/iso-demux";
import { writeMkv, writeMp4, type Frame, type Part, type Track } from "../remux/tracks";
import { geometry, videoBitrate, type Family, type Geometry } from "./choose";
import { aacEncodes, audioCodecsAvailable, encodeAudio, encodeVideo, FAMILY_NAME, median, nameOf, openSource, pickEncoder, videoDecoderConfig, videoSpan, WEBM_AUDIO, WEBM_VIDEO, webCodecsAvailable, type Target } from "./engine";

export interface MergeOptions {
  target: Target;
  /** Encoders to try, best first, when the clips must be encoded again. */
  video: Family[];
  keepTags: boolean;
}

export interface MergeResult {
  blob: Blob;
  clips: number;
  /** Seconds. */
  duration: number;
  video: { codec: string; width: number; height: number; copied: boolean };
  audio: { codec: string; copied: boolean } | null;
  /** Clips that had no sound and got silence. */
  silent: number;
  left: Left[];
}

type Progress = (done: number, total: number) => void;

interface Clip {
  file: Blob;
  read: ReadAt;
  base: number;
  video: Track;
  audio: Track | null;
  rotation: number;
  tags: Uint8Array[];
  created: number;
  /** Seconds its picture lasts. */
  length: number;
}

const equal = (a: Uint8Array | undefined, b: Uint8Array | undefined) => a === b || (!!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]));

/** True when the target can hold the track as it is. */
function holds(t: Track, target: Target): boolean {
  if (target === "mp4") return !!t.mp4;
  if (!t.mkv) return false;
  return target === "mkv" || (t.kind === "video" ? WEBM_VIDEO : WEBM_AUDIO).includes(t.mkv.codec);
}

/** True when two tracks describe their frames the same way for the target, so they can follow each other. */
function sameSetup(a: Track, b: Track, target: Target): boolean {
  if (a.pieces || b.pieces) return false;
  if (target === "mp4") return equal(a.mp4?.entry, b.mp4?.entry);
  return !!a.mkv && !!b.mkv && a.mkv.codec === b.mkv.codec && equal(a.mkv.codecPrivate, b.mkv.codecPrivate);
}

/** True when no frame is hidden by the source (an edit that starts later or ends sooner). */
function plain(t: Track, length: number): boolean {
  return t.frames.every((f) => f.pts > -5e-4) && (t.presentEnd === undefined || t.presentEnd >= length - 5e-4);
}

const shiftPart = (p: Part, by: number): Part => (p instanceof Uint8Array ? p : [p[0] + by, p[1] + by]);

const shifted = (f: Frame, by: number, base: number): Frame => ({
  ...f,
  pts: f.pts + by,
  dts: f.dts + by,
  data: Array.isArray(f.data) && typeof f.data[0] === "number" ? shiftPart(f.data as [number, number], base) : Array.isArray(f.data) ? (f.data as Part[]).map((p) => shiftPart(p, base)) : f.data,
});

/** The clips' pictures one after another: times moved by where each clip starts, bytes by where its file starts. */
function joinedPicture(clips: Clip[], starts: number[]): Frame[] {
  return clips.flatMap((c, k) => c.video.frames.map((f) => shifted(f, starts[k], c.base)));
}

/**
 * The clips' sound frames one after another; each clip's sound stops where its picture does. MP4
 * stores sound as a run of samples, each as long as the time to the next, so there the frames
 * follow each other with no gap: a later clip starts with the frame that lands nearest where its
 * picture starts, and null is returned when that is more than a frame off (the sound is
 * then encoded again with real silence). Matroska keeps each frame's time, so frames stay where
 * they belong and only what would overlap the clip before is left out.
 */
function joinedSound(clips: Clip[], starts: number[], contiguous: boolean): Frame[] | null {
  const out: Frame[] = [];
  let cursor: number | null = null;
  for (const [k, c] of clips.entries()) {
    const frames = [...c.audio!.frames].sort((a, b) => a.pts - b.pts);
    const typical = median(frames.slice(1).map((f, i) => f.pts - frames[i].pts).filter((d) => d > 0)) || 0.02;
    const keep = frames.filter((f) => f.pts < c.length - 1e-4);
    if (!keep.length) return null;
    let from = 0;
    let by = starts[k];
    if (cursor !== null && contiguous) {
      const want: number = cursor - starts[k];
      keep.forEach((f, i) => Math.abs(f.pts - want) < Math.abs(keep[from].pts - want) && (from = i));
      if (Math.abs(keep[from].pts - want) > typical + 1e-4) return null;
      by = cursor - keep[from].pts;
    } else if (cursor !== null) {
      const at: number = cursor;
      from = keep.findIndex((f) => f.pts + by >= at - 1e-4);
      if (from < 0) continue;
    }
    const taken = keep.slice(from);
    taken.forEach((f) => out.push(shifted(f, by, c.base)));
    const last = taken[taken.length - 1];
    cursor = last.pts + by + (last.dur ?? typical);
  }
  return out;
}

export async function mergeVideos(files: Blob[], o: MergeOptions, progress?: Progress): Promise<MergeResult> {
  if (files.length < 2) throw new RemuxError("damaged", "one clip");
  const clips: Clip[] = [];
  const left: Left[] = [];
  let base = 0;
  for (const file of files) {
    const { read, src, rotation, tags } = await openSource(file);
    const tracks = src.items.filter((x): x is Track => !("reason" in x));
    const video = tracks.find((t) => t.kind === "video");
    if (!video) throw new RemuxError("no_video");
    const audio = tracks.find((t) => t.kind === "audio") ?? null;
    clips.push({ file, read, base, video, audio, rotation, tags, created: src.created, length: videoSpan(video).end });
    base += file.size;
  }
  const first = clips[0];
  const starts: number[] = [];
  let total = 0;
  for (const c of clips) {
    starts.push(total);
    total += c.length;
  }

  // Copy the picture when every clip is set up the same and shows all its frames.
  const copyVideo = clips.every((c) => holds(c.video, o.target) && sameSetup(first.video, c.video, o.target) && c.video.width === first.video.width && c.video.height === first.video.height && c.video.displayWidth === first.video.displayWidth && c.video.displayHeight === first.video.displayHeight && c.rotation === first.rotation && plain(c.video, c.length)) && (o.target === "mp4" || first.rotation === 0);
  const withSound = clips.filter((c) => c.audio);
  let copyAudio = copyVideo && withSound.length === clips.length && clips.every((c) => holds(c.audio!, o.target) && sameSetup(first.audio!, c.audio!, o.target) && c.audio!.rate === first.audio!.rate && c.audio!.channels === first.audio!.channels);
  const copiedSound = copyAudio ? joinedSound(clips, starts, o.target === "mp4") : null;
  if (!copiedSound) copyAudio = false;
  if (!copyVideo && !webCodecsAvailable()) throw new RemuxError("not_supported", "webcodecs");

  // The sound when it can't be copied: decodable clips are encoded again; the rest is silence.
  let encodeSound: "aac" | "opus" | null = null;
  const decodable = new Set<Clip>();
  if (!copyAudio && withSound.length && audioCodecsAvailable()) {
    for (const c of withSound) {
      const t = c.audio!;
      if (!t.decode) continue;
      const ok = await AudioDecoder.isConfigSupported({ codec: t.decode.codec, description: t.decode.description, sampleRate: t.rate || 48000, numberOfChannels: t.channels || 2 }).then(
        (r) => !!r.supported,
        () => false,
      );
      if (ok) decodable.add(c);
      else left.push({ kind: "audio", codec: nameOf(t), reason: "codec" });
    }
    if (decodable.size) encodeSound = o.target !== "webm" && (await aacEncodes(first.audio?.rate || 48000, 2)) ? "aac" : "opus";
  } else if (!copyAudio) withSound.forEach((c) => left.push({ kind: "audio", codec: nameOf(c.audio!), reason: "codec" }));

  // The picture when it can't be copied: the first clip's frame, the others fitted into it.
  let W = 0;
  let H = 0;
  let geometries: Geometry[] = [];
  let enc: Awaited<ReturnType<typeof pickEncoder>> = null;
  let fps = 30;
  if (!copyVideo) {
    const shown = (c: Clip) => ({ shownWidth: c.video.displayWidth || c.video.width, shownHeight: c.video.displayHeight || c.video.height, rotation: c.rotation });
    const g0 = geometry(shown(first));
    W = g0.width;
    H = g0.height;
    geometries = clips.map((c) => geometry({ ...shown(c), pad: { width: W, height: H } }));
    let rate = 0;
    for (const c of clips) {
      const pts = c.video.frames.map((f) => f.pts).sort((a, b) => a - b);
      const step = median(pts.slice(1).map((v, i) => v - pts[i]).filter((d) => d > 0));
      const clipFps = c.video.frameDuration ? 1 / c.video.frameDuration : step ? 1 / step : 30;
      fps = Math.max(c === first ? 0 : fps, Math.min(120, Math.round(clipFps * 1000) / 1000));
      const bytes = c.video.frames.reduce((n, f) => n + (Array.isArray(f.data) && typeof f.data[0] === "number" ? (f.data as [number, number])[1] - (f.data as [number, number])[0] : f.size), 0);
      const pixels = Math.max(1, (c.video.displayWidth || c.video.width) * (c.video.displayHeight || c.video.height));
      rate = Math.max(rate, c.length > 0 ? ((bytes * 8) / c.length) * ((W * H) / pixels) : 0);
    }
    enc = await pickEncoder(o.video, W, H, fps, (family) => videoBitrate(family, "keep", W, H, fps, rate));
    if (!enc) throw new RemuxError("not_supported", "encoder");
  }

  const pictureFrames = copyVideo ? 0 : clips.reduce((n, c) => n + c.video.frames.length, 0);
  const soundFrames = encodeSound ? [...decodable].reduce((n, c) => n + c.audio!.frames.length, 0) : 0;
  const all = pictureFrames + soundFrames;
  let done = 0;
  const tick = (n: number) => {
    done += n;
    progress?.(Math.min(done, all), all);
  };

  let outVideo: Track;
  if (copyVideo) {
    outVideo = { ...first.video, frames: joinedPicture(clips, starts), presentEnd: total, end: total, timescale: clips.every((c) => c.video.timescale === first.video.timescale) ? first.video.timescale : undefined, precision: Math.max(...clips.map((c) => c.video.precision)) };
  } else {
    const parts = [];
    for (const [k, c] of clips.entries()) {
      const decoderConfig = await videoDecoderConfig(c.video);
      if (!decoderConfig) throw new RemuxError("codec", nameOf(c.video));
      parts.push({ read: c.read, t: c.video, decoderConfig, g: geometries[k], paint: null });
    }
    outVideo = await encodeVideo(parts, enc!, { speed: 1, fps: null }, () => tick(1));
  }

  let outAudio: Track | null = null;
  if (copyAudio) {
    outAudio = { ...first.audio!, frames: copiedSound!, presentEnd: total, end: total, timescale: clips.every((c) => c.audio!.timescale === first.audio!.timescale) ? first.audio!.timescale : undefined, precision: Math.max(...clips.map((c) => c.audio!.precision)) };
  } else if (encodeSound) {
    const channels = Math.min(2, Math.max(1, ...[...decodable].map((c) => c.audio!.channels || 2)));
    const parts = clips.map((c, k) => ({ read: c.read, t: decodable.has(c) ? c.audio : null, offsetUs: Math.round(starts[k] * 1e6), endUs: Math.round(c.length * 1e6) }));
    outAudio = await encodeAudio(parts, encodeSound, 1, tick, { channels, totalUs: Math.round(total * 1e6) });
  }

  const created = o.keepTags ? first.created : 0;
  const source = copyVideo || copyAudio ? new Blob(files) : files[0];
  const tracks = outAudio ? [outVideo, outAudio] : [outVideo];
  const blob = o.target === "mp4" ? writeMp4(source, tracks, { created, keepTags: o.keepTags, tags: first.tags, rotation: copyVideo ? first.rotation : 0 }) : writeMkv(source, tracks, { doc: o.target === "webm" ? "webm" : "matroska", created, keepTags: o.keepTags });
  return {
    blob,
    clips: clips.length,
    duration: total,
    video: copyVideo ? { codec: nameOf(first.video), width: first.video.width, height: first.video.height, copied: true } : { codec: FAMILY_NAME[enc!.family], width: W, height: H, copied: false },
    audio: outAudio ? { codec: copyAudio ? nameOf(first.audio!) : outAudio.name, copied: copyAudio } : null,
    silent: outAudio ? clips.length - (copyAudio ? clips.length : decodable.size) : 0,
    left,
  };
}
