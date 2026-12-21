/**
 * Page-operations engine for Split, Extract, Delete, Reorder and Rotate PDF.
 *
 * Pure and environment-agnostic (Web Worker, main-thread fallback, Node tests);
 * it never touches the network or the DOM. Library: pdf-lib 1.17.1 (MIT).
 *
 * Two strategies, chosen per tool:
 *  - assemble / split copy the chosen pages into a new document. Page content,
 *    fonts, images and annotations are kept; document-level structures
 *    (bookmarks, interactive form fields) cannot follow single pages, which is
 *    reported as a warning, exactly like Merge PDF.
 *  - rotate edits the original document in place, so nothing is lost: only the
 *    /Rotate entry of the affected pages changes.
 */
import { PDFDocument, degrees } from "pdf-lib";
import { ToolError, throwIfAborted } from "@/lib/validation/errors";
import { describePdf, loadPdf } from "@/tools/pdf/shared/pdf-load";

export type Rotation = 0 | 90 | 180 | 270;

/** One output page: which source page (0-based) and extra clockwise rotation. */
export interface PagePlanEntry {
  source: number;
  rotate?: Rotation;
}

export type PageOpsWarningCode = "forms_not_preserved" | "outline_not_preserved";

export interface PageOpsOptions {
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

export interface PdfOutput {
  bytes: Uint8Array;
  pageCount: number;
}

export interface AssembleResult extends PdfOutput {
  warnings: PageOpsWarningCode[];
}

export interface SplitResult {
  files: (PdfOutput & { pages: number[] })[];
  warnings: PageOpsWarningCode[];
}

const PRODUCER = "OmniTools (pdf-lib)";

export function normalizeRotation(value: number): Rotation {
  return ((((Math.round(value / 90) * 90) % 360) + 360) % 360) as Rotation;
}

function assertPages(pages: readonly number[], pageCount: number): void {
  if (pages.length === 0) throw new ToolError("invalid_pages", { detail: "no pages selected" });
  for (const p of pages) {
    if (!Number.isInteger(p) || p < 0 || p >= pageCount) throw new ToolError("invalid_pages", { detail: `page index ${p}` });
  }
}

function structureWarnings(src: PDFDocument): PageOpsWarningCode[] {
  const info = describePdf(src);
  const warnings: PageOpsWarningCode[] = [];
  if (info.hasForm) warnings.push("forms_not_preserved");
  if (info.hasOutline) warnings.push("outline_not_preserved");
  return warnings;
}

async function copyInto(src: PDFDocument, plan: readonly PagePlanEntry[]): Promise<PDFDocument> {
  const out = await PDFDocument.create();
  const copied = await out.copyPages(
    src,
    plan.map((p) => p.source),
  );
  copied.forEach((page, i) => {
    const extra = plan[i].rotate ?? 0;
    if (extra) page.setRotation(degrees(normalizeRotation(page.getRotation().angle + extra)));
    out.addPage(page);
  });
  const title = src.getTitle();
  if (title) out.setTitle(title);
  out.setProducer(PRODUCER);
  out.setCreator(PRODUCER);
  return out;
}

/**
 * Build a new PDF from the plan, in plan order. Covers Extract (selected
 * pages), Delete (the pages that remain) and Reorder (all pages, new order).
 */
export async function assemblePages(bytes: Uint8Array, plan: readonly PagePlanEntry[], options: PageOpsOptions = {}): Promise<AssembleResult> {
  const { signal, onProgress } = options;
  const src = await loadPdf(bytes);
  assertPages(
    plan.map((p) => p.source),
    src.getPageCount(),
  );
  throwIfAborted(signal);
  onProgress?.(0, 2);
  const out = await copyInto(src, plan);
  throwIfAborted(signal);
  onProgress?.(1, 2);
  const result = await out.save({ useObjectStreams: true });
  throwIfAborted(signal);
  onProgress?.(2, 2);
  return { bytes: result, pageCount: out.getPageCount(), warnings: structureWarnings(src) };
}

/**
 * Rotate pages in place. `rotations[i]` is the extra clockwise rotation for
 * page i (missing entries mean 0). Everything else in the file is preserved.
 */
export async function rotatePages(bytes: Uint8Array, rotations: readonly number[], options: PageOpsOptions = {}): Promise<PdfOutput> {
  const { signal, onProgress } = options;
  const doc = await loadPdf(bytes);
  const pages = doc.getPages();
  if (rotations.length > pages.length) throw new ToolError("invalid_pages", { detail: "more rotations than pages" });
  onProgress?.(0, 2);
  rotations.forEach((r, i) => {
    const extra = normalizeRotation(r);
    if (extra) pages[i].setRotation(degrees(normalizeRotation(pages[i].getRotation().angle + extra)));
  });
  doc.setProducer(PRODUCER);
  throwIfAborted(signal);
  onProgress?.(1, 2);
  const result = await doc.save({ useObjectStreams: true });
  throwIfAborted(signal);
  onProgress?.(2, 2);
  return { bytes: result, pageCount: pages.length };
}

/** Split into one new PDF per part; each part lists 0-based source pages. */
export async function splitPdf(bytes: Uint8Array, parts: readonly (readonly number[])[], options: PageOpsOptions = {}): Promise<SplitResult> {
  const { signal, onProgress } = options;
  const src = await loadPdf(bytes);
  if (parts.length === 0) throw new ToolError("invalid_pages", { detail: "no parts" });
  for (const part of parts) assertPages(part, src.getPageCount());
  const files: SplitResult["files"] = [];
  onProgress?.(0, parts.length);
  for (const part of parts) {
    throwIfAborted(signal);
    const out = await copyInto(
      src,
      part.map((source) => ({ source })),
    );
    files.push({ bytes: await out.save({ useObjectStreams: true }), pageCount: out.getPageCount(), pages: [...part] });
    onProgress?.(files.length, parts.length);
  }
  return { files, warnings: structureWarnings(src) };
}
