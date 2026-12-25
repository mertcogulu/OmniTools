import type { InputImageKind, LayoutOptions } from "./engine";

/** Typed RPC surface of the Images to PDF worker. */
export type ImagesToPdfWorkerMethods = {
  convert: {
    payload: { files: { name: string; buffer: ArrayBuffer }[]; accept: InputImageKind[]; layout: LayoutOptions };
    result: { buffer: ArrayBuffer; pageCount: number };
  };
};
