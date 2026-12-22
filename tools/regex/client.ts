import { WorkerClient } from "@/lib/workers/client";
import type { RegexWorkerMethods } from "./worker-api";

/**
 * Patterns run in a worker: a pattern with catastrophic backtracking can then
 * be stopped (the worker is terminated) instead of freezing the page.
 */
export function createRegexClient(): WorkerClient<RegexWorkerMethods> {
  return new WorkerClient<RegexWorkerMethods>(() => new Worker(new URL("./regex.worker.ts", import.meta.url), { type: "module", name: "regex" }));
}
