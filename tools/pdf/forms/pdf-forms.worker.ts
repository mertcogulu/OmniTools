/// <reference lib="webworker" />
import { serveWorker } from "@/lib/workers/serve";
import { fill, flatten, links, read } from "./run";
import type { PdfFormsWorkerMethods } from "./worker-api";

type P<K extends keyof PdfFormsWorkerMethods> = PdfFormsWorkerMethods[K]["payload"];

serveWorker({
  read: async (p: P<"read">) => ({ result: await read(p) }),
  links: async (p: P<"links">) => ({ result: await links(p) }),
  fill: async (p: P<"fill">) => {
    const result = await fill(p);
    return { result, transfer: [result.buffer] };
  },
  flatten: async (p: P<"flatten">) => {
    const result = await flatten(p);
    return { result, transfer: [result.buffer] };
  },
});
