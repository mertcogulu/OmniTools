/**
 * Merge PDF engine.
 *
 * Pure, environment-agnostic logic (runs in a Web Worker, on the main thread as
 * a fallback, and in Node for tests). It never touches the network or the DOM.
 *
 * Library: pdf-lib 1.17.1 (MIT). Pages are copied object-by-object into a new
 * document, so page content, fonts, images and annotations are preserved
 * byte-for-byte where possible. Known, disclosed limitations (see warnings):
 * interactive form fields lose interactivity and document outlines (bookmarks)
 * are not carried over, because pdf-lib copies pages, not document-level
 * structures.
 */
import { PDFDocument } from "pdf-lib";
import { ToolError, throwIfAborted } from "@/lib/validation/errors";
import { describePdf, loadPdf } from "@/tools/pdf/shared/pdf-load";

export { describePdf, inspectPdf, loadPdf, type PdfInspection } from "@/tools/pdf/shared/pdf-load";

export interface PdfSource {
  /** Display name; used only for error reporting, never written to output. */
  name: string;
  bytes: Uint8Array;
}

export type MergeWarningCode = "forms_not_preserved" | "outline_not_preserved";

export interface MergeWarning {
  code: MergeWarningCode;
  fileIndex: number;
}

export interface MergeProgress {
  /** Completed steps (one per input document, plus one for writing output). */
  done: number;
  total: number;
}

export interface MergeOptions {
  signal?: AbortSignal;
  onProgress?: (progress: MergeProgress) => void;
}

export interface MergeResult {
  bytes: Uint8Array;
  pageCount: number;
  /** Page count contributed by each input, in input order. */
  sourcePageCounts: number[];
  warnings: MergeWarning[];
}

/**
 * Merge PDFs in the given order into a new document.
 * Throws ToolError for invalid input or cancellation.
 */
export async function mergePdfs(sources: readonly PdfSource[], options: MergeOptions = {}): Promise<MergeResult> {
  const { signal, onProgress } = options;
  if (sources.length < 2) throw new ToolError("too_few_files");

  const total = sources.length + 1;
  const merged = await PDFDocument.create({ updateMetadata: false });
  const sourcePageCounts: number[] = [];
  const warnings: MergeWarning[] = [];

  onProgress?.({ done: 0, total });

  for (let i = 0; i < sources.length; i++) {
    throwIfAborted(signal);
    const src = await loadPdf(sources[i].bytes, i);
    throwIfAborted(signal);

    const info = describePdf(src);
    if (info.hasForm) warnings.push({ code: "forms_not_preserved", fileIndex: i });
    if (info.hasOutline) warnings.push({ code: "outline_not_preserved", fileIndex: i });

    let pages;
    try {
      pages = await merged.copyPages(src, src.getPageIndices());
    } catch (err) {
      if (err instanceof RangeError) throw ToolError.from(err);
      throw new ToolError("corrupt", { fileIndex: i, detail: err instanceof Error ? err.message : String(err) });
    }
    for (const page of pages) merged.addPage(page);
    sourcePageCounts.push(pages.length);
    onProgress?.({ done: i + 1, total });
  }

  throwIfAborted(signal);

  const now = new Date();
  merged.setProducer("OmniTools Merge PDF (pdf-lib)");
  merged.setCreator("OmniTools");
  merged.setCreationDate(now);
  merged.setModificationDate(now);

  let bytes: Uint8Array;
  try {
    bytes = await merged.save({ useObjectStreams: true });
  } catch (err) {
    throw ToolError.from(err);
  }
  throwIfAborted(signal);
  onProgress?.({ done: total, total });

  return {
    bytes,
    pageCount: merged.getPageCount(),
    sourcePageCounts,
    warnings,
  };
}
