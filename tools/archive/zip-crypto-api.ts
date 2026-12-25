import type { ZipEncryption } from "./zip-crypto";

export interface CryptoEntry {
  index: number;
  path: string;
  dir: boolean;
  size: number;
  compressedSize: number;
  encryption: "none" | "aes" | "zipcrypto" | "other";
  /** AES key size in bits, for AES entries. */
  bits?: number;
  /** Compression method the reader can't handle (not store or deflate). */
  unsupported: boolean;
}

export type UnlockResult = { ok: true; files: number; blob?: Blob } | { ok: false; reason: "wrong_password" | "tampered" | "unsupported" | "corrupt"; path?: string };

/** Typed RPC surface of the encrypted-ZIP worker. */
export type ZipCryptoWorkerMethods = {
  create: { payload: { inputs: { file: Blob; path: string; lastModified: number }[]; password: string; encryption: ZipEncryption; level: 0 | 6 | 9 }; result: Blob };
  /** Load an archive and list it; it stays in the worker for `extract` and `extractAll`. */
  open: { payload: { file: Blob; maxEntries: number }; result: CryptoEntry[] };
  extract: { payload: { index: number; password: string }; result: { ok: true; blob: Blob } | { ok: false; reason: "wrong_password" | "tampered" | "unsupported" | "corrupt" } };
  /** Decrypt every file into a new, unencrypted ZIP; stops at the first failure. */
  extractAll: { payload: { password: string }; result: UnlockResult };
};
