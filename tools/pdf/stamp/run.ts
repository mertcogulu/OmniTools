/** Stamping operations shared by the worker and the main-thread fallback. */
import { inspectPdf } from "@/tools/pdf/shared/pdf-load";
import { addPageNumbers } from "./page-numbers";
import type { StampWorkerMethods } from "./worker-api";

type M = StampWorkerMethods;

export const inspect = (p: M["inspect"]["payload"]) => inspectPdf(new Uint8Array(p.buffer));

export async function number(p: M["number"]["payload"]): Promise<M["number"]["result"]> {
  const r = await addPageNumbers(new Uint8Array(p.buffer), p.options);
  const buffer = r.bytes.buffer.slice(r.bytes.byteOffset, r.bytes.byteOffset + r.bytes.byteLength) as ArrayBuffer;
  return { buffer, pageCount: r.pageCount, numbered: r.numbered };
}
