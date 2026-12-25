import type { ProtectOptions } from "./protect";

export type UnlockOutcome =
  | { kind: "unlocked"; buffer: ArrayBuffer; method: string; owner: boolean; pages: number }
  | { kind: "not_encrypted" | "wrong_password" | "needs_owner" | "unsupported" };

/** Typed RPC surface of the PDF password worker. */
export type CryptWorkerMethods = {
  protect: { payload: { buffer: ArrayBuffer; options: ProtectOptions }; result: { buffer: ArrayBuffer } };
  unlock: { payload: { buffer: ArrayBuffer; password: string }; result: UnlockOutcome };
};
