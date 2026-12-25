/** Remux operations, shared by the worker and the main-thread fallback. */
import { blobReader, detectVideoContainer } from "../container";
import { demuxIso, presentation, RemuxError, type IsoMovie } from "./iso-demux";
import { convertIso, matrixRotation, muteIso, planIsoCut, rotateIso, trimIso } from "./iso-ops";
import { mkvToMp4, mp4ToMkv } from "./cross";
import { demuxMkv, muxMkv, planMkvCut, type MkvFile } from "./mkv";
import type { RemuxCode, RemuxMethods } from "./worker-api";

type M = RemuxMethods;
type Progress = (done: number, total: number) => void;
type Parsed = { kind: "iso"; container: "mp4" | "mov"; movie: IsoMovie } | { kind: "mkv"; file: MkvFile };

/** The last file parsed, so planning a cut and making it read the file once. */
let cache: { file: File; parsed: Parsed } | null = null;

async function parse(file: File, progress?: Progress): Promise<Parsed> {
  if (cache?.file === file) return cache.parsed;
  const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  const container = detectVideoContainer(head);
  const read = blobReader(file);
  let parsed: Parsed;
  if (container === "mp4" || container === "mov") parsed = { kind: "iso", container, movie: await demuxIso(read, file.size) };
  else if (container === "webm" || container === "mkv") parsed = { kind: "mkv", file: await demuxMkv(read, file.size, progress) };
  else throw new RemuxError("not_supported", container ?? "unknown");
  cache = { file, parsed };
  return parsed;
}

async function guard<T extends object>(work: () => Promise<T>): Promise<T | { error: RemuxCode; detail?: string }> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof RemuxError) return { error: err.code, detail: err.message };
    if (err instanceof RangeError) return { error: "too_big", detail: err.message };
    return { error: "damaged", detail: err instanceof Error ? err.message : String(err) };
  }
}

function keyframes(p: Parsed): number[] {
  if (p.kind === "iso") {
    const v = p.movie.tracks.find((t) => t.kind === "video");
    if (!v) return [];
    const out: number[] = [];
    for (let i = 0; i < v.samples.count; i++) if (v.samples.key[i]) out.push(presentation(v, i));
    return out.sort((a, b) => a - b);
  }
  const v = p.file.tracks.find((t) => t.kind === "video");
  const unit = p.file.scale / 1e9;
  return v ? p.file.blocks.filter((b) => b.track === v.number && b.key).map((b) => b.time * unit) : [];
}

export function plan(p: M["plan"]["payload"], progress?: Progress): Promise<M["plan"]["result"]> {
  return guard(async () => {
    const parsed = await parse(p.file, progress);
    const cut = parsed.kind === "iso" ? planIsoCut(parsed.movie, p.start, p.end) : planMkvCut(parsed.file, p.start, p.end);
    return { ...cut, keyframes: keyframes(parsed) };
  });
}

export function mute(p: M["mute"]["payload"], progress?: Progress): Promise<M["mute"]["result"]> {
  return guard(async () => {
    const parsed = await parse(p.file, progress);
    if (parsed.kind === "iso") {
      const r = muteIso(p.file, parsed.movie, parsed.container, p.keepTags);
      return { blob: r.blob, removed: r.removed.map((t) => t.format) };
    }
    const f = parsed.file;
    const audio = f.tracks.filter((t) => t.kind === "audio");
    if (!audio.length) throw new RemuxError("no_audio");
    const keep = new Set(f.tracks.filter((t) => t.kind === "video" || t.kind === "subtitle").map((t) => t.number));
    const blob = await muxMkv(p.file, blobReader(p.file), f, { keep, start: 0, end: Infinity, trimmed: false, keepTags: p.keepTags });
    return { blob, removed: audio.map((t) => t.codec) };
  });
}

export function trim(p: M["trim"]["payload"], progress?: Progress): Promise<M["trim"]["result"]> {
  return guard(async () => {
    const parsed = await parse(p.file, progress);
    if (parsed.kind === "iso") {
      const r = trimIso(p.file, parsed.movie, parsed.container, p.start, p.end, p.keepTags);
      return { blob: r.blob, ...r.plan };
    }
    const f = parsed.file;
    const cut = planMkvCut(f, p.start, p.end);
    const unit = f.scale / 1e9;
    if (cut.end - cut.start < 0.001) throw new RemuxError("empty_range");
    const keep = new Set(f.tracks.filter((t) => t.kind !== "other").map((t) => t.number));
    // Back to the exact block time of the keyframe, so rounding cannot skip it.
    const startUnits = Math.round(cut.start / unit);
    const blob = await muxMkv(p.file, blobReader(p.file), f, { keep, start: startUnits, end: Math.round(cut.end / unit), trimmed: true, keepTags: p.keepTags });
    return { blob, ...cut };
  });
}

export function convert(p: M["convert"]["payload"], progress?: Progress): Promise<M["convert"]["result"]> {
  return guard(async () => {
    const parsed = await parse(p.file, progress);
    const read = blobReader(p.file);
    if (parsed.kind === "iso") {
      if (p.target === "mkv") return mp4ToMkv(p.file, read, parsed.movie, p.keepTags);
      const r = convertIso(p.file, parsed.movie, p.target, p.keepTags);
      return { blob: r.blob, left: r.left.map((l) => ({ kind: l.track.kind, codec: l.track.format, reason: l.reason })) };
    }
    if (p.target !== "mp4") throw new RemuxError("not_supported");
    return mkvToMp4(p.file, read, parsed.file, p.keepTags);
  });
}

export function rotate(p: M["rotate"]["payload"], progress?: Progress): Promise<M["rotate"]["result"]> {
  return guard(async () => {
    const parsed = await parse(p.file, progress);
    if (parsed.kind !== "iso") throw new RemuxError("not_supported");
    const v = parsed.movie.tracks.find((t) => t.kind === "video");
    if (!v) throw new RemuxError("no_video");
    const from = matrixRotation(v.tkhd.matrix);
    return { blob: rotateIso(p.file, parsed.movie, p.deg, parsed.container), from, to: (from + p.deg) % 360 };
  });
}
