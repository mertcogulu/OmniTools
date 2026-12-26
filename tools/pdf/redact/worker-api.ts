import type { PagePlan } from "./redact";

/** Typed RPC surface of the Redact PDF worker. */
export type RedactWorkerMethods = {
  assemble: { payload: { buffer: ArrayBuffer; plan: PagePlan[] }; result: { buffer: ArrayBuffer } };
};
