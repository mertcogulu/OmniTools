/// <reference lib="webworker" />
import { serveWorker } from "@/lib/workers/serve";
import { diffLines } from "./diff";
import type { DiffWorkerMethods } from "./worker-api";

type P<M extends keyof DiffWorkerMethods> = DiffWorkerMethods[M]["payload"];

serveWorker({
  diff: async (p: P<"diff">) => ({ result: diffLines(p.a, p.b, p.options) }),
});
