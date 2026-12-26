/** Puts the redacted PDF together; shared by the worker and the main-thread fallback. */
import { assembleRedacted } from "./redact";
import type { RedactWorkerMethods } from "./worker-api";

type M = RedactWorkerMethods;

export async function assemble(p: M["assemble"]["payload"]): Promise<M["assemble"]["result"]> {
  const out = await assembleRedacted(new Uint8Array(p.buffer), p.plan);
  return { buffer: out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer };
}
