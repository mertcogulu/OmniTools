import type { HashAlgorithm } from "./hash";

/** Typed RPC surface of the hash worker. */
export type HashWorkerMethods = {
  hashFile: { payload: { file: Blob; algorithm: HashAlgorithm }; result: Uint8Array };
};
