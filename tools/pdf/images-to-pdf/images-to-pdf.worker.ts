/// <reference lib="webworker" />
import { serveWorker } from "@/lib/workers/serve";
import { imagesToPdf } from "./engine";
import { decodeWebp } from "./webp";
import type { ImagesToPdfWorkerMethods } from "./worker-api";

type P<M extends keyof ImagesToPdfWorkerMethods> = ImagesToPdfWorkerMethods[M]["payload"];

serveWorker({
  convert: async (payload: P<"convert">, { progress }) => {
    const out = await imagesToPdf(
      payload.files.map((f) => ({ name: f.name, bytes: new Uint8Array(f.buffer) })),
      { ...payload.layout, accept: payload.accept, decodeWebp, onProgress: progress },
    );
    // Copy into a standalone ArrayBuffer so it can be transferred without copying again.
    const buffer = out.bytes.buffer.slice(out.bytes.byteOffset, out.bytes.byteOffset + out.bytes.byteLength) as ArrayBuffer;
    return { result: { buffer, pageCount: out.pageCount }, transfer: [buffer] };
  },
});
