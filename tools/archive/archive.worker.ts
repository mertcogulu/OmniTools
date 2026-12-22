/// <reference lib="webworker" />
import { ToolError } from "@/lib/validation/errors";
import { serveWorker } from "@/lib/workers/serve";
import type { ArchiveWorkerMethods } from "./worker-api";
import { extractEntry, listZip, type ZipEntry } from "./zip-reader";
import { createZip } from "./zip-writer";

type P<M extends keyof ArchiveWorkerMethods> = ArchiveWorkerMethods[M]["payload"];

// The open archive: kept in the worker so entries can be extracted on demand.
let archive: { data: Uint8Array; entries: ZipEntry[] } | null = null;

serveWorker({
  create: async (payload: P<"create">, { progress }) => ({ result: await createZip(payload.inputs, payload.level, progress) }),
  open: async (payload: P<"open">) => {
    archive = null;
    const data = new Uint8Array(await payload.file.arrayBuffer());
    const { entries } = listZip(data, { maxEntries: payload.maxEntries });
    archive = { data, entries };
    return { result: entries };
  },
  extract: async (payload: P<"extract">, { progress }) => {
    const entry = archive?.entries[payload.index];
    if (!archive || !entry) throw new ToolError("unknown", { detail: "no open archive" });
    const bytes = extractEntry(archive.data, entry, (done) => progress(done, entry.size));
    return { result: new Blob([bytes as Uint8Array<ArrayBuffer>]) };
  },
});
