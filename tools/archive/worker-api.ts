import type { ConvertOptions, ConvertResult } from "./convert";
import type { GzipLevel } from "./tar";
import type { ZipEntry } from "./zip-reader";
import type { ZipInput, ZipLevel } from "./zip-writer";

export type ArchiveFormatId = "zip" | "tar" | "tgz";

/** Typed RPC surface of the archive worker. */
export type ArchiveWorkerMethods = {
  create: { payload: { inputs: ZipInput[]; level: ZipLevel; format?: ArchiveFormatId }; result: Blob };
  /** Load an archive into the worker and list it; it stays there for `extract`. */
  open: { payload: { file: Blob; maxEntries: number; format?: ArchiveFormatId; maxUnpacked?: number }; result: ZipEntry[] };
  /** TAR entries of the open archive that aren't files or folders (links, devices): not extractable. */
  skipped: { payload: Record<string, never>; result: number };
  extract: { payload: { index: number }; result: Blob };
  gzip: { payload: { file: Blob; name: string; mtime: number; level: GzipLevel }; result: Blob };
  gunzip: { payload: { file: Blob; maxOutput: number }; result: Blob };
  /** Convert a whole archive between ZIP, TAR and TAR.GZ. */
  convert: { payload: { file: Blob; options: ConvertOptions }; result: ConvertResult };
};
