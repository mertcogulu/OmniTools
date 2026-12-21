/// <reference lib="webworker" />
import { serveWorker } from "@/lib/workers/serve";
import { assemble, inspect, rotate, split } from "./run";
import type { PageOpsWorkerMethods } from "./worker-api";

type P<M extends keyof PageOpsWorkerMethods> = PageOpsWorkerMethods[M]["payload"];

serveWorker({
  inspect: async (payload: P<"inspect">) => ({ result: await inspect(payload) }),
  assemble: async (payload: P<"assemble">, { progress }) => {
    const result = await assemble(payload, { onProgress: progress });
    return { result, transfer: [result.buffer] };
  },
  rotate: async (payload: P<"rotate">, { progress }) => {
    const result = await rotate(payload, { onProgress: progress });
    return { result, transfer: [result.buffer] };
  },
  split: async (payload: P<"split">, { progress }) => {
    const result = await split(payload, { onProgress: progress });
    return { result, transfer: [result.buffer] };
  },
});
