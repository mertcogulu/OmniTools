import type { RepairReport } from "./repair";

/** Typed RPC surface of the Repair PDF worker. */
export type RepairWorkerMethods = {
  repair: {
    payload: { buffer: ArrayBuffer };
    result: { buffer: ArrayBuffer; report: RepairReport };
  };
};
