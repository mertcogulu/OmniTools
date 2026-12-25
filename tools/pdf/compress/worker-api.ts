import type { CompressLevel } from "./compress";

/** Typed RPC surface of the Compress PDF worker. */
export type CompressWorkerMethods = {
  compress: {
    payload: { buffer: ArrayBuffer; level: CompressLevel };
    result: { buffer: ArrayBuffer; before: number; after: number; images: number; recompressed: number; unchanged: boolean };
  };
};
