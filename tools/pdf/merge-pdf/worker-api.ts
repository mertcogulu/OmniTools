import type { MergeWarning, PdfInspection } from "./engine";

/** Typed RPC surface of the Merge PDF worker. */
export type MergePdfWorkerMethods = {
  inspect: { payload: { buffer: ArrayBuffer }; result: PdfInspection };
  merge: {
    payload: { files: { name: string; buffer: ArrayBuffer }[] };
    result: { buffer: ArrayBuffer; pageCount: number; sourcePageCounts: number[]; warnings: MergeWarning[] };
  };
};
