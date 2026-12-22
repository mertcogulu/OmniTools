import { WorkerClient } from "@/lib/workers/client";
import type { HashWorkerMethods } from "./worker-api";

/** Files are hashed in a worker so large files don't freeze the page. */
export function createHashClient(): WorkerClient<HashWorkerMethods> {
  return new WorkerClient<HashWorkerMethods>(() => new Worker(new URL("./hash.worker.ts", import.meta.url), { type: "module", name: "hash" }));
}
