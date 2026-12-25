/** Re-encoding, shared by the worker and the main-thread fallback. */
import { RemuxError } from "../remux/iso-demux";
import { transcode as run } from "./engine";
import type { TranscodeMethods } from "./worker-api";

type M = TranscodeMethods;

export async function transcode(p: M["transcode"]["payload"], progress?: (done: number, total: number) => void): Promise<M["transcode"]["result"]> {
  try {
    return await run(p.file, p.options, progress);
  } catch (err) {
    if (err instanceof RemuxError) return { error: err.code, detail: err.message };
    if (err instanceof RangeError) return { error: "too_big", detail: err.message };
    return { error: "damaged", detail: err instanceof Error ? err.message : String(err) };
  }
}
