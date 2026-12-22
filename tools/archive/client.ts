import { WorkerClient } from "@/lib/workers/client";
import type { ArchiveWorkerMethods } from "./worker-api";

/** The archive worker; ZIP work never runs on the main thread. */
export function createArchiveClient(): WorkerClient<ArchiveWorkerMethods> {
  return new WorkerClient<ArchiveWorkerMethods>(
    () => new Worker(new URL("./archive.worker.ts", import.meta.url), { type: "module", name: "archive" }),
  );
}
