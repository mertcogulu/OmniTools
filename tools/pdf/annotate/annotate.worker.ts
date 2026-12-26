/// <reference lib="webworker" />
import { serveWorker } from "@/lib/workers/serve";
import { annotate } from "./run";
import type { AnnotateWorkerMethods } from "./worker-api";

serveWorker({
  annotate: async (p: AnnotateWorkerMethods["annotate"]["payload"]) => {
    const result = await annotate(p);
    return { result, transfer: [result.buffer] };
  },
});
