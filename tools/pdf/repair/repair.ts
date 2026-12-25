/**
 * Repair PDF (unit-tested; pdf-lib 1.17.1, MIT). Reads a damaged PDF as far
 * as it can and writes a clean copy:
 *
 * - pdf-lib reads the objects themselves rather than trusting the
 *   cross-reference table, so a wrong `startxref`, broken offsets or a missing
 *   trailer are rebuilt from the objects (the catalog is found by its type);
 * - stream lengths are taken from where `endstream` really is;
 * - a file cut off inside an object (an interrupted download) is read up to
 *   its last complete object;
 * - the page list is rebuilt from the page objects that survive, keeping the
 *   order and the size, resources and rotation pages inherit;
 * - links to objects that are missing or unreadable are removed (a page whose
 *   content was lost comes out blank instead of breaking the file), and pages
 *   that lost their size get US Letter;
 * - objects nothing uses are dropped and the copy is written with a classic
 *   cross-reference table, which every reader understands.
 *
 * It never invents content: what was lost stays lost, and the report says
 * what was done.
 */
import { PDFArray, PDFDict, PDFDocument, PDFInvalidObject, PDFName, PDFNumber, PDFRef, PDFStream, type PDFObject } from "pdf-lib";
import { ToolError } from "@/lib/validation/errors";
import { findPdfHeaderOffset } from "@/lib/validation/signatures";

export interface RepairReport {
  /** `startxref` did not point at a cross-reference table or stream. */
  xrefDamaged: boolean;
  /** No trailer: the catalog was found by its type. */
  trailerMissing: boolean;
  /** The file ended inside an object and was read up to the last complete one. */
  truncated: boolean;
  /** Objects that could not be read and were dropped. */
  invalidObjects: number;
  /** Streams whose declared length was wrong. */
  lengthsFixed: number;
  pageTreeRebuilt: boolean;
  /** Links to missing or unreadable objects that were removed. */
  missingRefs: number;
  /** Pages that had no valid size and got US Letter. */
  sizesAdded: number;
  pages: number;
}

export interface RepairResult {
  bytes: Uint8Array;
  report: RepairReport;
}

const LOAD = { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false } as const;
const INHERITED = ["Resources", "MediaBox", "CropBox", "Rotate"].map((n) => PDFName.of(n));
const TYPE = PDFName.of("Type");
const KIDS = PDFName.of("Kids");
const PARENT = PDFName.of("Parent");
const MEDIA_BOX = PDFName.of("MediaBox");
const LETTER = [0, 0, 612, 792];

const latin1 = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return s;
};

/** Whether the last `startxref` points at "xref" or at an object (a cross-reference stream). */
function xrefOk(text: string, header: number): boolean {
  const m = [...text.matchAll(/startxref\s+(\d+)/g)].at(-1);
  if (!m) return false;
  return [Number(m[1]), Number(m[1]) + header].some((at) => {
    const head = text.slice(at, at + 32);
    return /^\s*xref\b/.test(head) || /^\s*\d+\s+\d+\s+obj\b/.test(head);
  });
}

/** Streams whose `/Length` is not the length pdf-lib found by `endstream`. */
function wrongLengths(doc: PDFDocument): number {
  let n = 0;
  for (const [, o] of doc.context.enumerateIndirectObjects()) {
    if (!(o instanceof PDFStream)) continue;
    const len = o.dict.lookup(PDFName.of("Length"));
    if (!(len instanceof PDFNumber) || len.asNumber() !== o.getContentsSize()) n++;
  }
  return n;
}

/**
 * The largest object number used or referenced anywhere. New objects must be
 * numbered above it, or a dangling reference to a lost object would point at
 * them.
 */
function largestNumber(doc: PDFDocument): number {
  let max = doc.context.largestObjectNumber;
  const stack: PDFObject[] = [];
  for (const [ref, o] of doc.context.enumerateIndirectObjects()) {
    max = Math.max(max, ref.objectNumber);
    stack.push(o);
  }
  const t = doc.context.trailerInfo;
  for (const v of [t.Root, t.Info, t.Encrypt, t.ID]) if (v) stack.push(v as PDFObject);
  while (stack.length) {
    const o = stack.pop()!;
    if (o instanceof PDFRef) max = Math.max(max, o.objectNumber);
    else if (o instanceof PDFDict) for (const [, v] of o.entries()) stack.push(v);
    else if (o instanceof PDFArray) for (const v of o.asArray()) stack.push(v);
    else if (o instanceof PDFStream) stack.push(o.dict);
  }
  return max;
}

function validBox(o: PDFObject | undefined, doc: PDFDocument): boolean {
  const box = o instanceof PDFRef ? doc.context.lookup(o) : o;
  if (!(box instanceof PDFArray) || box.size() !== 4) return false;
  const v = box.asArray().map((x) => (x instanceof PDFRef ? doc.context.lookup(x) : x));
  if (!v.every((x) => x instanceof PDFNumber)) return false;
  const [x0, y0, x1, y1] = (v as PDFNumber[]).map((x) => x.asNumber());
  return Math.abs(x1 - x0) >= 1 && Math.abs(y1 - y0) >= 1;
}

export async function repairPdf(bytes: Uint8Array): Promise<RepairResult> {
  if (bytes.byteLength === 0) throw new ToolError("empty_file");
  const header = findPdfHeaderOffset(bytes);
  if (header < 0) throw new ToolError("not_pdf");
  const text = latin1(bytes);
  const report: RepairReport = {
    xrefDamaged: !xrefOk(text, header),
    trailerMissing: !/\btrailer\b/.test(text) && !/\/Type\s*\/XRef\b/.test(text),
    truncated: false,
    invalidObjects: 0,
    lengthsFixed: 0,
    pageTreeRebuilt: false,
    missingRefs: 0,
    sizesAdded: 0,
    pages: 0,
  };

  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, LOAD);
  } catch (err) {
    if (err instanceof RangeError) throw ToolError.from(err);
    // Cut off inside an object: read up to the last complete one.
    const end = text.lastIndexOf("endobj");
    if (end < 0) throw new ToolError("corrupt", { detail: String(err) });
    try {
      doc = await PDFDocument.load(bytes.subarray(0, end + 6), LOAD);
      report.truncated = true;
    } catch (e) {
      throw new ToolError("corrupt", { detail: String(e) });
    }
  }
  if (doc.isEncrypted) throw new ToolError("encrypted");
  const ctx = doc.context;
  let catalog: PDFDict;
  try {
    catalog = doc.catalog;
  } catch {
    throw new ToolError("corrupt", { detail: "no catalog" });
  }
  if (!(catalog instanceof PDFDict)) throw new ToolError("corrupt", { detail: "no catalog" });

  for (const [ref, o] of ctx.enumerateIndirectObjects()) {
    if (o instanceof PDFInvalidObject) {
      ctx.delete(ref);
      report.invalidObjects++;
    }
  }
  report.lengthsFixed = wrongLengths(doc);
  ctx.largestObjectNumber = largestNumber(doc);
  const live = (o: PDFObject | undefined): PDFObject | undefined => (o instanceof PDFRef ? ctx.lookup(o) : o);

  // Walk the page tree in order, carrying inherited attributes down to the pages.
  const pages: PDFRef[] = [];
  const pageSet = new Set<PDFRef>();
  let treeProblems = 0;
  const visited = new Set<PDFObject>();
  const walk = (ref: PDFObject | undefined, inherited: Map<PDFName, PDFObject>, depth: number): void => {
    const node = live(ref);
    if (!(node instanceof PDFDict) || visited.has(node) || depth > 64) {
      treeProblems++;
      return;
    }
    visited.add(node);
    const here = new Map(inherited);
    for (const k of INHERITED) {
      const v = node.get(k);
      if (v !== undefined) here.set(k, v);
    }
    const type = node.lookup(TYPE);
    const kids = live(node.get(KIDS));
    if (type === PDFName.of("Page") || (!(kids instanceof PDFArray) && type !== PDFName.of("Pages"))) {
      if (!(ref instanceof PDFRef) || pageSet.has(ref)) {
        treeProblems++;
        return;
      }
      for (const [k, v] of here) if (node.get(k) === undefined) node.set(k, v);
      pages.push(ref);
      pageSet.add(ref);
      return;
    }
    if (!(kids instanceof PDFArray)) {
      treeProblems++;
      return;
    }
    for (const kid of kids.asArray()) walk(kid, here, depth + 1);
  };
  const root = catalog.get(PDFName.of("Pages"));
  walk(root, new Map(), 0);
  const rootNode = live(root);
  const count = rootNode instanceof PDFDict ? rootNode.lookup(PDFName.of("Count")) : undefined;
  if (!(count instanceof PDFNumber) || count.asNumber() !== pages.length) treeProblems++;

  // Pages cut off from the tree: all of them if the tree is gone, else those whose parent is lost.
  const loose = ctx
    .enumerateIndirectObjects()
    .filter(([r, o]) => o instanceof PDFDict && !pageSet.has(r) && o.lookup(TYPE) === PDFName.of("Page") && (!pages.length || !(live(o.get(PARENT)) instanceof PDFDict)))
    .sort(([a], [b]) => a.objectNumber - b.objectNumber)
    .map(([r]) => r);
  if (loose.length) treeProblems++;
  pages.push(...loose);
  if (!pages.length) throw new ToolError("no_pages");

  // A fresh, flat page tree.
  const treeRef = ctx.register(ctx.obj({ Type: "Pages", Kids: pages, Count: pages.length }));
  for (const r of pages) {
    const page = ctx.lookup(r) as PDFDict;
    page.set(TYPE, PDFName.of("Page"));
    page.set(PARENT, treeRef);
    if (!validBox(page.get(MEDIA_BOX), doc)) {
      page.set(MEDIA_BOX, ctx.obj(LETTER));
      report.sizesAdded++;
    }
  }
  catalog.set(PDFName.of("Pages"), treeRef);
  report.pageTreeRebuilt = treeProblems > 0;

  // Remove links to objects that are gone, and collect what is still used.
  const used = new Set<PDFRef>();
  const missing = (v: PDFObject) => v instanceof PDFRef && ctx.lookup(v) === undefined;
  const t = ctx.trailerInfo;
  t.Root = ctx.getObjectRef(catalog) ?? t.Root;
  if (t.Info && missing(t.Info as PDFObject)) t.Info = undefined;
  const stack: PDFObject[] = [];
  for (const v of [t.Root, t.Info]) if (v) stack.push(v as PDFObject);
  while (stack.length) {
    const o = stack.pop()!;
    if (o instanceof PDFRef) {
      if (used.has(o)) continue;
      used.add(o);
      const v = ctx.lookup(o);
      if (v) stack.push(v);
      continue;
    }
    const dict = o instanceof PDFStream ? o.dict : o instanceof PDFDict ? o : null;
    if (dict) {
      for (const [k, v] of dict.entries()) {
        if (missing(v)) {
          dict.delete(k);
          report.missingRefs++;
        } else stack.push(v);
      }
    } else if (o instanceof PDFArray) {
      for (let i = o.size() - 1; i >= 0; i--) {
        if (missing(o.get(i))) {
          o.remove(i);
          report.missingRefs++;
        } else stack.push(o.get(i));
      }
    }
  }
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!used.has(ref)) ctx.delete(ref);

  report.pages = pages.length;
  const out = await doc.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false });
  return { bytes: out, report };
}
