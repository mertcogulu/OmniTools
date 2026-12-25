import type { PdfInspection } from "@/tools/pdf/shared/pdf-load";
import type { PageNumberOptions } from "./page-numbers";
import type { ImageWatermarkOptions, WatermarkImage } from "./image-watermark";
import type { BlankOptions, DuplicateOptions } from "./insert-pages";
import type { CropOptions, ResizeOptions, ShownSize } from "./page-geometry";
import type { SignatureOptions } from "./signature";
import type { TextWatermarkOptions } from "./text-watermark";

/** Typed RPC surface of the PDF stamping worker. */
export type StampWorkerMethods = {
  inspect: { payload: { buffer: ArrayBuffer }; result: PdfInspection };
  number: { payload: { buffer: ArrayBuffer; options: PageNumberOptions }; result: { buffer: ArrayBuffer; pageCount: number; numbered: number } };
  textWatermark: { payload: { buffer: ArrayBuffer; options: TextWatermarkOptions }; result: { buffer: ArrayBuffer; pageCount: number; marked: number } };
  sizes: { payload: { buffer: ArrayBuffer }; result: ShownSize[] };
  crop: { payload: { buffer: ArrayBuffer; options: CropOptions }; result: { buffer: ArrayBuffer; pageCount: number; changed: number } };
  resize: { payload: { buffer: ArrayBuffer; options: ResizeOptions }; result: { buffer: ArrayBuffer; pageCount: number; changed: number } };
  duplicate: { payload: { buffer: ArrayBuffer; options: DuplicateOptions }; result: { buffer: ArrayBuffer; pageCount: number; added: number; skippedWidgets: number } };
  blank: { payload: { buffer: ArrayBuffer; options: BlankOptions }; result: { buffer: ArrayBuffer; pageCount: number; added: number; skippedWidgets: number } };
  signature: { payload: { buffer: ArrayBuffer; image: { buffer: ArrayBuffer; kind: WatermarkImage["kind"] }; options: SignatureOptions }; result: { buffer: ArrayBuffer; pageCount: number; signed: number } };
  imageWatermark: { payload: { buffer: ArrayBuffer; image: { buffer: ArrayBuffer; kind: WatermarkImage["kind"] }; options: ImageWatermarkOptions }; result: { buffer: ArrayBuffer; pageCount: number; marked: number } };
};
