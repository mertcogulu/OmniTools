import type { DiffOptions, LineDiff } from "./diff";

/** Typed RPC surface of the diff worker. */
export type DiffWorkerMethods = {
  diff: { payload: { a: string; b: string; options: DiffOptions }; result: LineDiff };
};
