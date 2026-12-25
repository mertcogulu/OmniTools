/** Stamping operations shared by the worker and the main-thread fallback. */
import { inspectPdf } from "@/tools/pdf/shared/pdf-load";
import { addPageNumbers } from "./page-numbers";
import { addImageWatermark } from "./image-watermark";
import { duplicatePages, insertBlankPages } from "./insert-pages";
import { cropPages, readPageSizes, resizePages } from "./page-geometry";
import { addSignature } from "./signature";
import { addTextWatermark } from "./text-watermark";
import type { StampWorkerMethods } from "./worker-api";

type M = StampWorkerMethods;

export const inspect = (p: M["inspect"]["payload"]) => inspectPdf(new Uint8Array(p.buffer));

const own = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

export async function textWatermark(p: M["textWatermark"]["payload"]): Promise<M["textWatermark"]["result"]> {
  const r = await addTextWatermark(new Uint8Array(p.buffer), p.options);
  return { buffer: own(r.bytes), pageCount: r.pageCount, marked: r.marked };
}

export const sizes = (p: M["sizes"]["payload"]) => readPageSizes(new Uint8Array(p.buffer));

export async function crop(p: M["crop"]["payload"]): Promise<M["crop"]["result"]> {
  const r = await cropPages(new Uint8Array(p.buffer), p.options);
  return { buffer: own(r.bytes), pageCount: r.pageCount, changed: r.changed };
}

export async function resize(p: M["resize"]["payload"]): Promise<M["resize"]["result"]> {
  const r = await resizePages(new Uint8Array(p.buffer), p.options);
  return { buffer: own(r.bytes), pageCount: r.pageCount, changed: r.changed };
}

export async function duplicate(p: M["duplicate"]["payload"]): Promise<M["duplicate"]["result"]> {
  const r = await duplicatePages(new Uint8Array(p.buffer), p.options);
  return { buffer: own(r.bytes), pageCount: r.pageCount, added: r.added, skippedWidgets: r.skippedWidgets };
}

export async function blank(p: M["blank"]["payload"]): Promise<M["blank"]["result"]> {
  const r = await insertBlankPages(new Uint8Array(p.buffer), p.options);
  return { buffer: own(r.bytes), pageCount: r.pageCount, added: r.added, skippedWidgets: r.skippedWidgets };
}

export async function imageWatermark(p: M["imageWatermark"]["payload"]): Promise<M["imageWatermark"]["result"]> {
  const r = await addImageWatermark(new Uint8Array(p.buffer), { bytes: new Uint8Array(p.image.buffer), kind: p.image.kind }, p.options);
  return { buffer: own(r.bytes), pageCount: r.pageCount, marked: r.marked };
}

export async function signature(p: M["signature"]["payload"]): Promise<M["signature"]["result"]> {
  const r = await addSignature(new Uint8Array(p.buffer), { bytes: new Uint8Array(p.image.buffer), kind: p.image.kind }, p.options);
  return { buffer: own(r.bytes), pageCount: r.pageCount, signed: r.signed };
}

export async function number(p: M["number"]["payload"]): Promise<M["number"]["result"]> {
  const r = await addPageNumbers(new Uint8Array(p.buffer), p.options);
  const buffer = r.bytes.buffer.slice(r.bytes.byteOffset, r.bytes.byteOffset + r.bytes.byteLength) as ArrayBuffer;
  return { buffer, pageCount: r.pageCount, numbered: r.numbered };
}
