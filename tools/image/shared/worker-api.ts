import type { Size } from "./geometry";
import type { ImageJob, ImageResult } from "./process";

/** Typed RPC surface of the image worker. */
export type ImageWorkerMethods = {
  /** Whether this browser can decode and draw images inside a worker. */
  supported: { payload: Record<string, never>; result: boolean };
  probe: { payload: { buffer: ArrayBuffer; mime: string }; result: Size };
  process: { payload: ImageJob; result: ImageResult };
};
