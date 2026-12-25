/// <reference lib="webworker" />
import { serveWorker } from "@/lib/workers/serve";
import { merge, transcode } from "./run";
import type { TranscodeMethods } from "./worker-api";

serveWorker({
  transcode: async (p: TranscodeMethods["transcode"]["payload"], ctx) => ({ result: await transcode(p, ctx.progress) }),
  merge: async (p: TranscodeMethods["merge"]["payload"], ctx) => ({ result: await merge(p, ctx.progress) }),
});
