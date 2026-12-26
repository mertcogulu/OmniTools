/** Writes the annotations; shared by the worker and the main-thread fallback. */
import { annotatePdf } from "./annotate";
import type { AnnotateWorkerMethods } from "./worker-api";

type M = AnnotateWorkerMethods;

export async function annotate(p: M["annotate"]["payload"]): Promise<M["annotate"]["result"]> {
  const out = await annotatePdf(new Uint8Array(p.buffer), p.options);
  return { buffer: out.bytes.buffer.slice(out.bytes.byteOffset, out.bytes.byteOffset + out.bytes.byteLength) as ArrayBuffer, added: out.added, pages: out.pages, pageCount: out.pageCount };
}
