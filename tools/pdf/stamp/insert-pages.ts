/**
 * Duplicate PDF pages and insert blank pages (unit-tested). Pure and
 * environment-agnostic; library: pdf-lib 1.17.1 (MIT).
 *
 * Unlike Extract or Reorder (which copy pages into a new file), both edit the
 * original document, so bookmarks, form fields, links, metadata and the
 * document's other structures stay as they were; pages are only added.
 *
 * A duplicate is a new page object that shares the original's content stream
 * and resources (fonts, images), so the file barely grows. Attributes a page
 * inherits from the page tree are written onto the copy, because it is placed
 * directly under the root. Link annotations are copied; form-field widgets are
 * not, since a field shown on two pages would be one field edited in two
 * places: the copy shows the field's printed appearance only through its
 * content, which is reported.
 */
import { degrees, PDFArray, PDFDict, PDFName, PDFPage, PDFPageLeaf, PDFRef, type PDFDocument } from "pdf-lib";
import { ToolError, throwIfAborted } from "@/lib/validation/errors";
import { loadPdf } from "@/tools/pdf/shared/pdf-load";

export interface DuplicateOptions {
  /** 0-based pages to duplicate. */
  pages: number[];
  /** Copies of each page, 1–20. */
  copies: number;
  /** "after-each": 1 1′ 2 2′; "at-end": 1 2 3 1′ 2′. */
  placement: "after-each" | "at-end";
}

export type BlankSize = "match" | "a4" | "letter";

export interface BlankOptions {
  /** 0-based pages next to which blanks go. */
  pages: number[];
  where: "before" | "after";
  /** Blank pages at each place, 1–20. */
  count: number;
  /** "match" copies the size and orientation of the page it sits next to. */
  size: BlankSize;
}

export const MAX_COPIES = 20;
/** Hard cap on the resulting page count, to keep memory and output sane. */
export const MAX_RESULT_PAGES = 5000;

export const PAPER: Record<Exclude<BlankSize, "match">, [number, number]> = { a4: [595.28, 841.89], letter: [612, 792] };

export interface InsertResult {
  bytes: Uint8Array;
  pageCount: number;
  added: number;
  /** Pages whose form fields were not duplicated. */
  skippedWidgets: number;
}

/** Final order of pages for a duplicate plan: source index per output page (copies marked with `copy`). */
export function duplicatePlan(pageCount: number, o: DuplicateOptions): { source: number; copy: boolean }[] {
  const chosen = new Set(o.pages);
  const out: { source: number; copy: boolean }[] = [];
  for (let i = 0; i < pageCount; i++) {
    out.push({ source: i, copy: false });
    if (o.placement === "after-each" && chosen.has(i)) for (let c = 0; c < o.copies; c++) out.push({ source: i, copy: true });
  }
  if (o.placement === "at-end") for (let c = 0; c < o.copies; c++) for (const i of [...chosen].sort((a, b) => a - b)) out.push({ source: i, copy: true });
  return out;
}

/** Final order for a blank plan: source index, or the page a blank is sized after (`blank`). */
export function blankPlan(pageCount: number, o: BlankOptions): { source: number; blank: boolean }[] {
  const chosen = new Set(o.pages);
  const out: { source: number; blank: boolean }[] = [];
  for (let i = 0; i < pageCount; i++) {
    const blanks = chosen.has(i) ? Array.from({ length: o.count }, () => ({ source: i, blank: true })) : [];
    if (o.where === "before") out.push(...blanks);
    out.push({ source: i, blank: false });
    if (o.where === "after") out.push(...blanks);
  }
  return out;
}

function check(pages: number[], pageCount: number, perPlace: number, extra: number) {
  if (!pages.length || pages.some((p) => !Number.isInteger(p) || p < 0 || p >= pageCount)) throw new ToolError("invalid_pages");
  if (!Number.isInteger(perPlace) || perPlace < 1 || perPlace > MAX_COPIES) throw new ToolError("invalid_pages", { detail: `count ${perPlace}` });
  if (pageCount + extra > MAX_RESULT_PAGES) throw new ToolError("output_too_large");
}

const INHERITED = ["Resources", "MediaBox", "CropBox", "Rotate"].map((k) => PDFName.of(k));

/** A new page that shows the same content as `page`. Returns whether it left out form widgets. */
function clonePage(doc: PDFDocument, page: PDFPage): { page: PDFPage; skipped: boolean } {
  const src = page.node;
  const leaf = PDFPageLeaf.fromMapWithContext(new Map(), doc.context);
  for (const [key, value] of src.entries()) {
    if (key === PDFName.of("Parent") || key === PDFName.of("Annots") || key === PDFName.of("StructParents") || key === PDFName.of("B")) continue;
    leaf.set(key, value);
  }
  for (const key of INHERITED) {
    // getInheritableAttribute walks up the page tree; write the value onto the copy itself.
    const value = src.getInheritableAttribute(key);
    if (value !== undefined && !leaf.has(key)) leaf.set(key, value);
  }
  const ref = doc.context.register(leaf);
  let skipped = false;
  const annots = src.Annots();
  if (annots) {
    const copied: PDFRef[] = [];
    for (let i = 0; i < annots.size(); i++) {
      const a = annots.lookup(i);
      if (!(a instanceof PDFDict)) continue;
      if (a.get(PDFName.of("Subtype")) === PDFName.of("Widget")) {
        skipped = true;
        continue;
      }
      // Popups belong to their parent annotation; they are dropped with it below.
      if (a.get(PDFName.of("Subtype")) === PDFName.of("Popup")) continue;
      const c = a.clone(doc.context);
      c.set(PDFName.of("P"), ref);
      c.delete(PDFName.of("Popup"));
      c.delete(PDFName.of("StructParent"));
      copied.push(doc.context.register(c));
    }
    if (copied.length) leaf.set(PDFName.of("Annots"), doc.context.obj(copied) as PDFArray);
  }
  return { page: PDFPage.of(leaf, ref, doc), skipped };
}

async function finish(doc: PDFDocument, added: number, skippedWidgets: number, signal?: AbortSignal): Promise<InsertResult> {
  throwIfAborted(signal);
  const bytes = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
  return { bytes, pageCount: doc.getPageCount(), added, skippedWidgets };
}

export async function duplicatePages(bytes: Uint8Array, o: DuplicateOptions, signal?: AbortSignal): Promise<InsertResult> {
  const doc = await loadPdf(bytes);
  const originals = doc.getPages();
  const pages = [...new Set(o.pages)];
  check(pages, originals.length, o.copies, pages.length * o.copies);
  const plan = duplicatePlan(originals.length, { ...o, pages });
  let skippedWidgets = 0;
  const cloneSkipped = new Set<number>();
  plan.forEach((entry, index) => {
    if (index % 50 === 0) throwIfAborted(signal);
    if (!entry.copy) return;
    const { page, skipped } = clonePage(doc, originals[entry.source]!);
    if (skipped && !cloneSkipped.has(entry.source)) {
      cloneSkipped.add(entry.source);
      skippedWidgets++;
    }
    doc.insertPage(index, page);
  });
  return finish(doc, pages.length * o.copies, skippedWidgets, signal);
}

/** Size and rotation of a blank page placed next to `page`. */
export function blankSizeFor(page: PDFPage, size: BlankSize): { width: number; height: number; rotate: number } {
  if (size !== "match") {
    const [w, h] = PAPER[size];
    return { width: w, height: h, rotate: 0 };
  }
  const c = page.getCropBox();
  return { width: c.width, height: c.height, rotate: page.getRotation().angle };
}

export async function insertBlankPages(bytes: Uint8Array, o: BlankOptions, signal?: AbortSignal): Promise<InsertResult> {
  const doc = await loadPdf(bytes);
  const originals = doc.getPages();
  const pages = [...new Set(o.pages)];
  check(pages, originals.length, o.count, pages.length * o.count);
  const plan = blankPlan(originals.length, { ...o, pages });
  plan.forEach((entry, index) => {
    if (index % 50 === 0) throwIfAborted(signal);
    if (!entry.blank) return;
    const s = blankSizeFor(originals[entry.source]!, o.size);
    const page = doc.insertPage(index, [s.width, s.height]);
    if (s.rotate) page.setRotation(degrees(s.rotate));
  });
  return finish(doc, pages.length * o.count, 0, signal);
}
