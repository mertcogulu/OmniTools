/// <reference lib="webworker" />
import { serveWorker } from "@/lib/workers/serve";
import { edit, read, strip } from "./run";
import type { PdfMetadataWorkerMethods } from "./worker-api";

type P<K extends keyof PdfMetadataWorkerMethods> = PdfMetadataWorkerMethods[K]["payload"];

serveWorker({
  read: async (p: P<"read">) => ({ result: await read(p) }),
  edit: async (p: P<"edit">) => {
    const result = await edit(p);
    return { result, transfer: [result.buffer] };
  },
  strip: async (p: P<"strip">) => {
    const result = await strip(p);
    return { result, transfer: [result.buffer] };
  },
});
