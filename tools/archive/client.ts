import { WorkerClient } from "@/lib/workers/client";
import type { ArchiveWorkerMethods } from "./worker-api";
import type { ZipCryptoWorkerMethods } from "./zip-crypto-api";

/** The archive worker; ZIP work never runs on the main thread. */
export function createArchiveClient(): WorkerClient<ArchiveWorkerMethods> {
  return new WorkerClient<ArchiveWorkerMethods>(
    () => new Worker(new URL("./archive.worker.ts", import.meta.url), { type: "module", name: "archive" }),
  );
}

/** The encrypted-ZIP worker: key derivation, AES and ZipCrypto never run on the main thread. */
export function createZipCryptoClient(): WorkerClient<ZipCryptoWorkerMethods> {
  return new WorkerClient<ZipCryptoWorkerMethods>(
    () => new Worker(new URL("./zip-crypto.worker.ts", import.meta.url), { type: "module", name: "zip-crypto" }),
  );
}
