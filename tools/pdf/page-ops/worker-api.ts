import type { PdfInspection } from "@/tools/pdf/shared/pdf-load";
import type { PagePlanEntry, PageOpsWarningCode } from "./engine";

export interface PageOpsOutput {
  buffer: ArrayBuffer;
  /** "pdf" for one document, "zip" when Split produced several. */
  kind: "pdf" | "zip";
  pageCount: number;
  /** Page lists of each produced document (Split only). */
  parts?: number[][];
  warnings: PageOpsWarningCode[];
}

/** Typed RPC surface of the shared page-operations worker. */
export type PageOpsWorkerMethods = {
  inspect: { payload: { buffer: ArrayBuffer }; result: PdfInspection };
  assemble: { payload: { buffer: ArrayBuffer; plan: PagePlanEntry[] }; result: PageOpsOutput };
  rotate: { payload: { buffer: ArrayBuffer; rotations: number[] }; result: PageOpsOutput };
  split: { payload: { buffer: ArrayBuffer; parts: number[][]; baseName: string }; result: PageOpsOutput };
};
