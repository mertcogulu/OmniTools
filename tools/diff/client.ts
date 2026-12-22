import { WorkerClient } from "@/lib/workers/client";
import type { DiffWorkerMethods } from "./worker-api";

/** Large comparisons run in a worker so the page stays responsive and can cancel. */
export function createDiffClient(): WorkerClient<DiffWorkerMethods> {
  return new WorkerClient<DiffWorkerMethods>(() => new Worker(new URL("./diff.worker.ts", import.meta.url), { type: "module", name: "diff" }));
}
