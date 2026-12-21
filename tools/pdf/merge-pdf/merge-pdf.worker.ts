/// <reference lib="webworker" />
import { serveWorker } from "@/lib/workers/serve";
import { inspectPdf, mergePdfs } from "./engine";
import type { MergePdfWorkerMethods } from "./worker-api";

type P<M extends keyof MergePdfWorkerMethods> = MergePdfWorkerMethods[M]["payload"];

serveWorker({
  inspect: async (payload: P<"inspect">) => {
    const result = await inspectPdf(new Uint8Array(payload.buffer));
    return { result };
  },
  merge: async (payload: P<"merge">, { progress }) => {
    const out = await mergePdfs(
      payload.files.map((f) => ({ name: f.name, bytes: new Uint8Array(f.buffer) })),
      { onProgress: (p) => progress(p.done, p.total) },
    );
    // Copy into a standalone ArrayBuffer so it can be transferred without copying again.
    const buffer = out.bytes.buffer.slice(out.bytes.byteOffset, out.bytes.byteOffset + out.bytes.byteLength) as ArrayBuffer;
    return {
      result: { buffer, pageCount: out.pageCount, sourcePageCounts: out.sourcePageCounts, warnings: out.warnings },
      transfer: [buffer],
    };
  },
});
