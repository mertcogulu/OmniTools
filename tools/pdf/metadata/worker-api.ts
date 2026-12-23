import type { MetadataReport, PdfMetadata, StripResult } from "./engine";

/** Typed RPC surface of the PDF metadata worker. */
export type PdfMetadataWorkerMethods = {
  read: { payload: { buffer: ArrayBuffer }; result: MetadataReport };
  edit: { payload: { buffer: ArrayBuffer; fields: PdfMetadata }; result: { buffer: ArrayBuffer; report: MetadataReport } };
  strip: { payload: { buffer: ArrayBuffer }; result: { buffer: ArrayBuffer; report: MetadataReport; removed: StripResult["removed"] } };
};
