import type { PdfInspection } from "@/tools/pdf/shared/pdf-load";
import type { PageNumberOptions } from "./page-numbers";
import type { ImageWatermarkOptions, WatermarkImage } from "./image-watermark";
import type { BlankOptions, DuplicateOptions } from "./insert-pages";
import type { TextWatermarkOptions } from "./text-watermark";

/** Typed RPC surface of the PDF stamping worker. */
export type StampWorkerMethods = {
  inspect: { payload: { buffer: ArrayBuffer }; result: PdfInspection };
  number: { payload: { buffer: ArrayBuffer; options: PageNumberOptions }; result: { buffer: ArrayBuffer; pageCount: number; numbered: number } };
  textWatermark: { payload: { buffer: ArrayBuffer; options: TextWatermarkOptions }; result: { buffer: ArrayBuffer; pageCount: number; marked: number } };
  duplicate: { payload: { buffer: ArrayBuffer; options: DuplicateOptions }; result: { buffer: ArrayBuffer; pageCount: number; added: number; skippedWidgets: number } };
  blank: { payload: { buffer: ArrayBuffer; options: BlankOptions }; result: { buffer: ArrayBuffer; pageCount: number; added: number; skippedWidgets: number } };
  imageWatermark: { payload: { buffer: ArrayBuffer; image: { buffer: ArrayBuffer; kind: WatermarkImage["kind"] }; options: ImageWatermarkOptions }; result: { buffer: ArrayBuffer; pageCount: number; marked: number } };
};
