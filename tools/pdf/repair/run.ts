/** Runs Repair PDF; shared by the worker and the main-thread fallback. */
import { repairPdf } from "./repair";
import type { RepairWorkerMethods } from "./worker-api";

type M = RepairWorkerMethods;

export async function repair(p: M["repair"]["payload"]): Promise<M["repair"]["result"]> {
  const r = await repairPdf(new Uint8Array(p.buffer));
  const buffer = r.bytes.buffer.slice(r.bytes.byteOffset, r.bytes.byteOffset + r.bytes.byteLength) as ArrayBuffer;
  return { buffer, report: r.report };
}
