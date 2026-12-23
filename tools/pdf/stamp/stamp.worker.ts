/// <reference lib="webworker" />
import { serveWorker } from "@/lib/workers/serve";
import { inspect, number, textWatermark } from "./run";
import type { StampWorkerMethods } from "./worker-api";

type P<K extends keyof StampWorkerMethods> = StampWorkerMethods[K]["payload"];

serveWorker({
  inspect: async (p: P<"inspect">) => ({ result: await inspect(p) }),
  number: async (p: P<"number">) => {
    const result = await number(p);
    return { result, transfer: [result.buffer] };
  },
  textWatermark: async (p: P<"textWatermark">) => {
    const result = await textWatermark(p);
    return { result, transfer: [result.buffer] };
  },
});
