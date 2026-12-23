/// <reference lib="webworker" />
import { ToolError } from "@/lib/validation/errors";
import { serveWorker } from "@/lib/workers/serve";
import { listTarBlob } from "./archive-inspect";
import { convertArchive } from "./convert";
import { createTar, gunzipFile, gzipFile, tarEntries } from "./tar";
import type { ArchiveWorkerMethods } from "./worker-api";
import { extractEntry, listZip, type ZipEntry } from "./zip-reader";
import { createZip } from "./zip-writer";

type P<M extends keyof ArchiveWorkerMethods> = ArchiveWorkerMethods[M]["payload"];

// The open archive, kept in the worker so entries can be extracted on demand:
// a ZIP's bytes (entries are inflated from them), or a TAR as a Blob (entries are slices).
let archive: { kind: "zip"; data: Uint8Array; entries: ZipEntry[] } | { kind: "tar"; blob: Blob; entries: ZipEntry[]; skipped: number } | null = null;

serveWorker({
  create: async (payload: P<"create">, { progress }) => {
    const format = payload.format ?? "zip";
    if (format === "zip") return { result: await createZip(payload.inputs, payload.level, progress) };
    return { result: await createTar(payload.inputs, format === "tgz" ? (payload.level === "max" ? 9 : 6) : null, progress) };
  },
  open: async (payload: P<"open">, { progress }) => {
    archive = null;
    const format = payload.format ?? "zip";
    if (format === "zip") {
      const data = new Uint8Array(await payload.file.arrayBuffer());
      const { entries } = listZip(data, { maxEntries: payload.maxEntries });
      archive = { kind: "zip", data, entries };
      return { result: entries };
    }
    const blob = format === "tgz" ? await gunzipFile(payload.file, payload.maxUnpacked ?? 2 * 1024 ** 3, progress) : payload.file;
    const { entries, skipped } = tarEntries((await listTarBlob(blob, payload.maxEntries)).items);
    archive = { kind: "tar", blob, entries, skipped };
    return { result: entries };
  },
  skipped: async () => ({ result: archive?.kind === "tar" ? archive.skipped : 0 }),
  extract: async (payload: P<"extract">, { progress }) => {
    const entry = archive?.entries[payload.index];
    if (!archive || !entry) throw new ToolError("unknown", { detail: "no open archive" });
    if (archive.kind === "tar") return { result: archive.blob.slice(entry.offset, entry.offset + entry.size) };
    const bytes = extractEntry(archive.data, entry, (done) => progress(done, entry.size));
    return { result: new Blob([bytes as Uint8Array<ArrayBuffer>]) };
  },
  gzip: async (payload: P<"gzip">, { progress }) => ({ result: await gzipFile(payload.file, payload.name, payload.mtime, payload.level, progress) }),
  gunzip: async (payload: P<"gunzip">, { progress }) => ({ result: await gunzipFile(payload.file, payload.maxOutput, progress) }),
  convert: async (payload: P<"convert">, { progress }) => ({ result: await convertArchive(payload.file, payload.options, progress) }),
});
