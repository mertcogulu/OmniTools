/// <reference lib="webworker" />
import { serveWorker } from "@/lib/workers/serve";
import { assemble } from "./run";
import type { RedactWorkerMethods } from "./worker-api";

serveWorker({
  assemble: async (p: RedactWorkerMethods["assemble"]["payload"]) => {
    const result = await assemble(p);
    return { result, transfer: [result.buffer] };
  },
});
