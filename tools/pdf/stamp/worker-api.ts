import type { PdfInspection } from "@/tools/pdf/shared/pdf-load";
import type { PageNumberOptions } from "./page-numbers";

/** Typed RPC surface of the PDF stamping worker. */
export type StampWorkerMethods = {
  inspect: { payload: { buffer: ArrayBuffer }; result: PdfInspection };
  number: { payload: { buffer: ArrayBuffer; options: PageNumberOptions }; result: { buffer: ArrayBuffer; pageCount: number; numbered: number } };
};
