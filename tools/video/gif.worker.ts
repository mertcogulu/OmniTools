/// <reference lib="webworker" />
import { serveWorker } from "@/lib/workers/serve";
import { encode } from "./run";
import type { GifWorkerMethods } from "./worker-api";

serveWorker({
  encode: async (p: GifWorkerMethods["encode"]["payload"], ctx) => {
    const result = encode(p, ctx.progress);
    return { result, transfer: [result.buffer] };
  },
});
