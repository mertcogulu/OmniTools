/// <reference lib="webworker" />
import { serveWorker } from "@/lib/workers/serve";
import { protect, unlock } from "./run";
import type { CryptWorkerMethods } from "./worker-api";

serveWorker({
  protect: async (p: CryptWorkerMethods["protect"]["payload"]) => {
    const result = await protect(p);
    return { result, transfer: [result.buffer] };
  },
  unlock: async (p: CryptWorkerMethods["unlock"]["payload"]) => {
    const result = await unlock(p);
    return { result, transfer: result.kind === "unlocked" ? [result.buffer] : [] };
  },
});
