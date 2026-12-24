/** Runs a forms operation; shared by the worker and the main-thread fallback. */
import { extractLinks, fillForm, flattenForm, FlattenUnicodeError, readForm } from "./engine";
import type { PdfFormsWorkerMethods } from "./worker-api";

type M = PdfFormsWorkerMethods;
const toBuffer = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

export const read = (p: M["read"]["payload"]) => readForm(new Uint8Array(p.buffer));
export const links = (p: M["links"]["payload"]) => extractLinks(new Uint8Array(p.buffer));

export async function fill(p: M["fill"]["payload"]): Promise<M["fill"]["result"]> {
  try {
    const r = await fillForm(new Uint8Array(p.buffer), p.values, { flatten: p.flatten });
    return { buffer: toBuffer(r.bytes), filled: r.filled, viewerDrawn: r.viewerDrawn, skipped: r.skipped, flattened: r.flattened };
  } catch (err) {
    // Not a failure of the file: the page explains which fields block flattening.
    if (err instanceof FlattenUnicodeError) return { buffer: new ArrayBuffer(0), filled: 0, viewerDrawn: [], skipped: [], flattened: false, blocked: err.fields };
    throw err;
  }
}

export async function flatten(p: M["flatten"]["payload"]): Promise<M["flatten"]["result"]> {
  const r = await flattenForm(new Uint8Array(p.buffer));
  return { buffer: toBuffer(r.bytes), flattened: r.flattened, keptAppearance: r.keptAppearance };
}
