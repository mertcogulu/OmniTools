import type { FieldValue, FormReport, PdfLink } from "./engine";

/** Typed RPC surface of the PDF forms worker. */
export type PdfFormsWorkerMethods = {
  read: { payload: { buffer: ArrayBuffer }; result: FormReport };
  fill: { payload: { buffer: ArrayBuffer; values: Record<string, FieldValue>; flatten: boolean }; result: { buffer: ArrayBuffer; filled: number; viewerDrawn: string[]; skipped: string[]; flattened: boolean; blocked?: string[] } };
  flatten: { payload: { buffer: ArrayBuffer }; result: { buffer: ArrayBuffer; flattened: number; keptAppearance: number } };
  links: { payload: { buffer: ArrayBuffer }; result: { pageCount: number; links: PdfLink[] } };
};
