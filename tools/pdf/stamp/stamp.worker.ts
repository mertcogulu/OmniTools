/// <reference lib="webworker" />
import { serveWorker } from "@/lib/workers/serve";
import { blank, crop, duplicate, imageWatermark, inspect, number, resize, signature, sizes, textWatermark } from "./run";
import type { StampWorkerMethods } from "./worker-api";

type P<K extends keyof StampWorkerMethods> = StampWorkerMethods[K]["payload"];

serveWorker({
  inspect: async (p: P<"inspect">) => ({ result: await inspect(p) }),
  number: async (p: P<"number">) => {
    const result = await number(p);
    return { result, transfer: [result.buffer] };
  },
  sizes: async (p: P<"sizes">) => ({ result: await sizes(p) }),
  crop: async (p: P<"crop">) => {
    const result = await crop(p);
    return { result, transfer: [result.buffer] };
  },
  resize: async (p: P<"resize">) => {
    const result = await resize(p);
    return { result, transfer: [result.buffer] };
  },
  duplicate: async (p: P<"duplicate">) => {
    const result = await duplicate(p);
    return { result, transfer: [result.buffer] };
  },
  blank: async (p: P<"blank">) => {
    const result = await blank(p);
    return { result, transfer: [result.buffer] };
  },
  imageWatermark: async (p: P<"imageWatermark">) => {
    const result = await imageWatermark(p);
    return { result, transfer: [result.buffer] };
  },
  signature: async (p: P<"signature">) => {
    const result = await signature(p);
    return { result, transfer: [result.buffer] };
  },
  textWatermark: async (p: P<"textWatermark">) => {
    const result = await textWatermark(p);
    return { result, transfer: [result.buffer] };
  },
});
