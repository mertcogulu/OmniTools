/// <reference lib="webworker" />
import { serveWorker } from "@/lib/workers/serve";
import { canProcessHere, probeImage, processImage } from "./process";
import type { ImageWorkerMethods } from "./worker-api";

type P<M extends keyof ImageWorkerMethods> = ImageWorkerMethods[M]["payload"];

serveWorker({
  supported: async () => ({ result: canProcessHere() }),
  probe: async (payload: P<"probe">) => ({ result: await probeImage(payload.buffer, payload.mime) }),
  process: async (payload: P<"process">) => {
    const result = await processImage(payload);
    return { result, transfer: [result.buffer] };
  },
});
