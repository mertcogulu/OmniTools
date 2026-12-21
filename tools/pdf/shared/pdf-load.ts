/**
 * Shared, hardened loading of untrusted PDFs for every PDF tool.
 *
 * Pure and environment-agnostic (Web Worker, main thread, Node tests). Every
 * failure is mapped to a typed ToolError so the UI can explain it.
 */
import { PDFArray, PDFDict, PDFDocument, PDFName } from "pdf-lib";
import { ToolError } from "@/lib/validation/errors";
import { findPdfHeaderOffset } from "@/lib/validation/signatures";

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
