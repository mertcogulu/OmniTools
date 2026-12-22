import type { RegexResult } from "./regex";

/** Typed RPC surface of the regex worker. */
export type RegexWorkerMethods = {
  run: { payload: { pattern: string; flags: string; text: string; replacement: string | null }; result: RegexResult };
};
