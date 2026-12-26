/// <reference lib="webworker" />
import { serveWorker } from "@/lib/workers/serve";
import { create7z, type SevenZipInput, type SevenZipOptions, type SevenZipResult } from "./sevenzip-writer";

export type SevenZipCreateWorkerMethods = {
  create: { payload: { inputs: SevenZipInput[]; options: SevenZipOptions }; result: SevenZipResult };
};

serveWorker({
  create: async (p: SevenZipCreateWorkerMethods["create"]["payload"], { progress }) => ({ result: await create7z(p.inputs, p.options, progress) }),
});
