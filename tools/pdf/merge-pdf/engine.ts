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
import { PDFArray, PDFDict, PDFDocument, PDFName } from "pdf-lib";
import { ToolError, throwIfAborted } from "@/lib/validation/errors";
import { findPdfHeaderOffset } from "@/lib/validation/signatures";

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

export interface PdfInspection {
  pageCount: number;
  hasForm: boolean;
  hasOutline: boolean;
}

/** Load one untrusted PDF, mapping every failure to a typed, user-facing error. */
export async function loadPdf(bytes: Uint8Array, fileIndex = 0): Promise<PDFDocument> {
  if (bytes.byteLength === 0) throw new ToolError("empty_file", { fileIndex });
  if (findPdfHeaderOffset(bytes) < 0) throw new ToolError("not_pdf", { fileIndex });

  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, {
      // Never execute or rewrite anything; we only read objects.
      updateMetadata: false,
      // Parse encrypted files far enough to detect the /Encrypt dictionary, then
      // reject them below with a clear message. (pdf-lib's EncryptedPDFError is
      // compiled to ES5 and cannot be detected reliably with instanceof.)
      ignoreEncryption: true,
      throwOnInvalidObject: false,
    });
  } catch (err) {
    if (err instanceof RangeError) throw ToolError.from(err);
    throw new ToolError("corrupt", { fileIndex, detail: err instanceof Error ? err.message : String(err) });
  }

  // Copying pages out of an encrypted file would yield unreadable content.
  // Unlocking with a known password is a separate, consent-based tool.
  if (doc.isEncrypted) throw new ToolError("encrypted", { fileIndex });

  let pageCount: number;
  try {
    pageCount = doc.getPageCount();
  } catch (err) {
    throw new ToolError("corrupt", { fileIndex, detail: err instanceof Error ? err.message : String(err) });
  }
  if (pageCount === 0) throw new ToolError("no_pages", { fileIndex });
  return doc;
}

function catalogHas(doc: PDFDocument, key: string): boolean {
  const value = doc.catalog.lookup(PDFName.of(key));
  return value !== undefined && value !== null;
}

function hasFormFields(doc: PDFDocument): boolean {
  const acroForm = doc.catalog.lookup(PDFName.of("AcroForm"));
  if (!(acroForm instanceof PDFDict)) return false;
  const fields = acroForm.lookup(PDFName.of("Fields"));
  return fields instanceof PDFArray && fields.size() > 0;
}

export function describePdf(doc: PDFDocument): PdfInspection {
  return {
    pageCount: doc.getPageCount(),
    hasForm: hasFormFields(doc),
    hasOutline: catalogHas(doc, "Outlines"),
  };
}

/** Parse a single PDF and report what the merge will do with it. */
export async function inspectPdf(bytes: Uint8Array): Promise<PdfInspection> {
  return describePdf(await loadPdf(bytes));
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
