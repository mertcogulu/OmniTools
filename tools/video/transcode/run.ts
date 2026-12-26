/** Re-encoding, shared by the worker and the main-thread fallback. */
import { aviToMp4, mp4ToAvi } from "../avi/convert";
import { RemuxError } from "../remux/iso-demux";
import { transcode as run } from "./engine";
import { mergeVideos } from "./merge";
import type { TranscodeMethods } from "./worker-api";

type M = TranscodeMethods;

export async function transcode(p: M["transcode"]["payload"], progress?: (done: number, total: number) => void): Promise<M["transcode"]["result"]> {
  try {
    return await run(p.file, p.options, progress);
  } catch (err) {
    return failure(err);
  }
}

export async function merge(p: M["merge"]["payload"], progress?: (done: number, total: number) => void): Promise<M["merge"]["result"]> {
  try {
    return await mergeVideos(p.files, p.options, progress);
  } catch (err) {
    return failure(err);
  }
}

export async function avi(p: M["avi"]["payload"], progress?: (done: number, total: number) => void): Promise<M["avi"]["result"]> {
  try {
    return p.direction === "avi-to-mp4" ? await aviToMp4(p.file, progress) : await mp4ToAvi(p.file, { pcm: p.pcm }, progress);
  } catch (err) {
    return failure(err);
  }
}

function failure(err: unknown): { error: M["merge"]["result"]["error"]; detail: string } {
  if (err instanceof RemuxError) return { error: err.code, detail: err.message };
  if (err instanceof RangeError) return { error: "too_big", detail: err.message };
  return { error: "damaged", detail: err instanceof Error ? err.message : String(err) };
}
