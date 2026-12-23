import type { PdfInspection } from "@/tools/pdf/shared/pdf-load";
import type { PageNumberOptions } from "./page-numbers";
import type { TextWatermarkOptions } from "./text-watermark";

/** Typed RPC surface of the PDF stamping worker. */
export type StampWorkerMethods = {
  inspect: { payload: { buffer: ArrayBuffer }; result: PdfInspection };
  number: { payload: { buffer: ArrayBuffer; options: PageNumberOptions }; result: { buffer: ArrayBuffer; pageCount: number; numbered: number } };
  textWatermark: { payload: { buffer: ArrayBuffer; options: TextWatermarkOptions }; result: { buffer: ArrayBuffer; pageCount: number; marked: number } };
};
