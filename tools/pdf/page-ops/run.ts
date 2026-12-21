/**
 * Runs a page operation and packages the result. Shared by the worker and the
 * main-thread fallback so both behave identically.
 */
import { inspectPdf } from "@/tools/pdf/shared/pdf-load";
import { zipFiles } from "@/tools/pdf/shared/zip";
import { assemblePages, rotatePages, splitPdf, type PageOpsOptions } from "./engine";
import { partLabel } from "./ranges";
import type { PageOpsOutput, PageOpsWorkerMethods } from "./worker-api";

type Payload<M extends keyof PageOpsWorkerMethods> = PageOpsWorkerMethods[M]["payload"];

function toBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export const inspect = (p: Payload<"inspect">) => inspectPdf(new Uint8Array(p.buffer));

export async function assemble(p: Payload<"assemble">, options?: PageOpsOptions): Promise<PageOpsOutput> {
  const r = await assemblePages(new Uint8Array(p.buffer), p.plan, options);
  return { buffer: toBuffer(r.bytes), kind: "pdf", pageCount: r.pageCount, warnings: r.warnings };
}

export async function rotate(p: Payload<"rotate">, options?: PageOpsOptions): Promise<PageOpsOutput> {
  const r = await rotatePages(new Uint8Array(p.buffer), p.rotations, options);
  return { buffer: toBuffer(r.bytes), kind: "pdf", pageCount: r.pageCount, warnings: [] };
}

export async function split(p: Payload<"split">, options: PageOpsOptions = {}): Promise<PageOpsOutput> {
  const total = p.parts.length + 1; // one step per part, plus packaging
  const r = await splitPdf(new Uint8Array(p.buffer), p.parts, {
    signal: options.signal,
    onProgress: (done) => options.onProgress?.(done, total),
  });
  const pageCount = r.files.reduce((n, f) => n + f.pageCount, 0);
  const parts = r.files.map((f) => f.pages);
  if (r.files.length === 1) return { buffer: toBuffer(r.files[0].bytes), kind: "pdf", pageCount, parts, warnings: r.warnings };
  const zip = zipFiles(r.files.map((f) => ({ name: `${p.baseName}-${partLabel(f.pages)}.pdf`, bytes: f.bytes })));
  options.onProgress?.(total, total);
  return { buffer: toBuffer(zip), kind: "zip", pageCount, parts, warnings: r.warnings };
}
