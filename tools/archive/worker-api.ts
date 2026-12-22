import type { ZipEntry } from "./zip-reader";
import type { ZipInput, ZipLevel } from "./zip-writer";

/** Typed RPC surface of the archive worker. */
export type ArchiveWorkerMethods = {
  create: { payload: { inputs: ZipInput[]; level: ZipLevel }; result: Blob };
  /** Load an archive into the worker and list it; it stays there for `extract`. */
  open: { payload: { file: Blob; maxEntries: number }; result: ZipEntry[] };
  extract: { payload: { index: number }; result: Blob };
};
