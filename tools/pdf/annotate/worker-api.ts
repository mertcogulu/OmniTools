import type { AnnotateOptions } from "./annotate";

/** Typed RPC surface of the Annotate PDF worker. */
export type AnnotateWorkerMethods = {
  annotate: {
    payload: { buffer: ArrayBuffer; options: AnnotateOptions };
    result: { buffer: ArrayBuffer; added: number; pages: number; pageCount: number };
  };
};
