/** Encodes the GIF; shared by the worker and the main-thread fallback. */
import { encodeGif } from "./gif-encode";
import type { GifWorkerMethods } from "./worker-api";

type M = GifWorkerMethods;

export function encode(p: M["encode"]["payload"], progress?: (done: number, total: number) => void): M["encode"]["result"] {
  const out = encodeGif(
    p.frames.map((f, i) => ({ rgba: new Uint8Array(f), delay: p.delays[i] ?? 10 })),
    { width: p.width, height: p.height, colours: p.colours, dither: p.dither, loop: p.loop, onProgress: progress },
  );
  return { buffer: out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer };
}
