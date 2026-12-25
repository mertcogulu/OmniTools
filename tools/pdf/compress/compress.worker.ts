/// <reference lib="webworker" />
import { serveWorker } from "@/lib/workers/serve";
import { compress } from "./run";
import type { CompressWorkerMethods } from "./worker-api";

serveWorker({
  compress: async (p: CompressWorkerMethods["compress"]["payload"], ctx) => {
    const result = await compress(p, ctx.progress);
    return { result, transfer: [result.buffer] };
  },
});
