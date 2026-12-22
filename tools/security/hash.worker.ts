/// <reference lib="webworker" />
import { serveWorker } from "@/lib/workers/serve";
import { hashBlob } from "./hash";
import type { HashWorkerMethods } from "./worker-api";

type P<M extends keyof HashWorkerMethods> = HashWorkerMethods[M]["payload"];

serveWorker({
  hashFile: async (payload: P<"hashFile">, { progress }) => ({ result: await hashBlob(payload.algorithm, payload.file, progress) }),
});
