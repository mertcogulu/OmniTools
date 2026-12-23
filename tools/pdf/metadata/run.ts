/** Runs a metadata operation; shared by the worker and the main-thread fallback. */
import { readPdfMetadata, stripPdfMetadata, writePdfMetadata } from "./engine";
import type { PdfMetadataWorkerMethods } from "./worker-api";

type M = PdfMetadataWorkerMethods;
const toBuffer = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

export const read = (p: M["read"]["payload"]) => readPdfMetadata(new Uint8Array(p.buffer));

export async function edit(p: M["edit"]["payload"], signal?: AbortSignal): Promise<M["edit"]["result"]> {
  const r = await writePdfMetadata(new Uint8Array(p.buffer), p.fields, signal);
  return { buffer: toBuffer(r.bytes), report: r.report };
}

export async function strip(p: M["strip"]["payload"], signal?: AbortSignal): Promise<M["strip"]["result"]> {
  const r = await stripPdfMetadata(new Uint8Array(p.buffer), signal);
  return { buffer: toBuffer(r.bytes), report: r.report, removed: r.removed };
}
