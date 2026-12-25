/** Runs Compress PDF; shared by the worker and the main-thread fallback. */
import { canvasRecompress } from "./canvas-recompress";
import { compressPdf } from "./compress";
import type { CompressWorkerMethods } from "./worker-api";

type M = CompressWorkerMethods;

export async function compress(p: M["compress"]["payload"], onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<M["compress"]["result"]> {
  const r = await compressPdf(new Uint8Array(p.buffer), p.level, canvasRecompress, onProgress, signal);
  const buffer = r.bytes.buffer.slice(r.bytes.byteOffset, r.bytes.byteOffset + r.bytes.byteLength) as ArrayBuffer;
  return { buffer, before: r.before, after: r.after, images: r.images, recompressed: r.recompressed, unchanged: r.unchanged };
}
