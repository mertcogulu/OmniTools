/// <reference lib="webworker" />
import { serveWorker } from "@/lib/workers/serve";
import { repair } from "./run";
import type { RepairWorkerMethods } from "./worker-api";

serveWorker({
  repair: async (p: RepairWorkerMethods["repair"]["payload"]) => {
    const result = await repair(p);
    return { result, transfer: [result.buffer] };
  },
});
