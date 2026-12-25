/// <reference lib="webworker" />
import { ToolError } from "@/lib/validation/errors";
import { serveWorker } from "@/lib/workers/serve";
import { open7z, SevenZipExtractor, type SevenZipArchive, type SevenZipEntry } from "./sevenzip";
import { createZip } from "./zip-writer";

export type SevenZipWorkerMethods = {
  /** Read the archive's headers; it stays in the worker for `extract` and `zip`. */
  open: { payload: { file: Blob; password?: string; maxEntries: number }; result: { entries: SevenZipEntry[]; headerEncrypted: boolean } };
  extract: { payload: { index: number; password?: string }; result: Blob };
  /** Every extractable file of the open archive as one ZIP; files that fail are counted. */
  zip: { payload: { indices: number[]; password?: string }; result: { blob: Blob; failed: number } };
};

type P<M extends keyof SevenZipWorkerMethods> = SevenZipWorkerMethods[M]["payload"];

let archive: SevenZipArchive | null = null;
let extractor: SevenZipExtractor | null = null;

function extractorFor(password: string | undefined): SevenZipExtractor {
  if (!archive) throw new ToolError("unknown", { detail: "no open archive" });
  if (!extractor || extractor.password !== password) extractor = new SevenZipExtractor(archive, password);
  return extractor;
}

serveWorker({
  open: async (p: P<"open">) => {
    archive = null;
    extractor = null;
    const data = new Uint8Array(await p.file.arrayBuffer());
    archive = await open7z(data, { password: p.password, maxEntries: p.maxEntries });
    // The bytes stay here; the page gets the list without them.
    return { result: { entries: archive.entries, headerEncrypted: archive.headerEncrypted } };
  },
  extract: async (p: P<"extract">) => {
    const entry = archive?.entries[p.index];
    if (!entry) throw new ToolError("unknown", { detail: "no open archive" });
    const bytes = await extractorFor(p.password).extract(entry);
    return { result: new Blob([bytes as Uint8Array<ArrayBuffer>]) };
  },
  zip: async (p: P<"zip">, { progress }) => {
    if (!archive) throw new ToolError("unknown", { detail: "no open archive" });
    const x = extractorFor(p.password);
    // Folder by folder, so each solid block is decoded once.
    const entries = p.indices.map((i) => archive!.entries[i]!).sort((a, b) => a.folder - b.folder || a.offset - b.offset);
    const total = entries.reduce((s, e) => s + e.size, 0);
    let done = 0;
    let failed = 0;
    const inputs = [];
    for (const e of entries) {
      try {
        const bytes = await x.extract(e);
        inputs.push({ file: new Blob([bytes as Uint8Array<ArrayBuffer>]), path: e.path, lastModified: e.modified?.getTime() ?? Date.now() });
      } catch (err) {
        if (err instanceof ToolError && err.detail === "password") throw err;
        failed++;
      }
      done += e.size;
      progress(done, total * 2);
    }
    const blob = await createZip(inputs, "normal", (d, t) => progress(total + (t ? (d / t) * total : 0), total * 2));
    return { result: { blob, failed } };
  },
});
