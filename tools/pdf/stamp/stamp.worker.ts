/// <reference lib="webworker" />
import { serveWorker } from "@/lib/workers/serve";
import { imageWatermark, inspect, number, textWatermark } from "./run";
import type { StampWorkerMethods } from "./worker-api";

type P<K extends keyof StampWorkerMethods> = StampWorkerMethods[K]["payload"];

serveWorker({
  inspect: async (p: P<"inspect">) => ({ result: await inspect(p) }),
  number: async (p: P<"number">) => {
    const result = await number(p);
    return { result, transfer: [result.buffer] };
  },
  imageWatermark: async (p: P<"imageWatermark">) => {
    const result = await imageWatermark(p);
    return { result, transfer: [result.buffer] };
  },
  textWatermark: async (p: P<"textWatermark">) => {
    const result = await textWatermark(p);
    return { result, transfer: [result.buffer] };
  },
});
