/**
 * PDF metadata: read, edit and remove the document information dictionary and
 * the XMP metadata packets. Pure and environment-agnostic (worker, main thread,
 * Node tests). Library: pdf-lib 1.17.1 (MIT).
 *
 * pdf-lib writes every object it holds, reachable or not, so removing a key is
 * not enough: whatever is no longer reachable from the catalog (the old
 * information dictionary, XMP streams, leftovers of earlier revisions) is
 * deleted before saving.
 */
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRef, PDFStream, type PDFObject } from "pdf-lib";
import { throwIfAborted } from "@/lib/validation/errors";
import { loadPdf } from "@/tools/pdf/shared/pdf-load";

export const TEXT_FIELDS = ["title", "author", "subject", "keywords", "creator", "producer"] as const;
export type TextField = (typeof TEXT_FIELDS)[number];

export interface PdfMetadata {
  title: string;
  author: string;
  subject: string;
  keywords: string;
  creator: string;
  producer: string;
  /** ISO 8601, or null when absent or unreadable. */
  created: string | null;
  modified: string | null;
}

export interface MetadataReport {
  fields: PdfMetadata;
  /** Other entries of the information dictionary, such as "Company". */
  otherKeys: string[];
  /** XMP packets anywhere in the file (the document's and those of pages, images, fonts). */
  xmpCount: number;
  /** Application private data (/PieceInfo) dictionaries. */
  pieceInfoCount: number;
  pageCount: number;
}

const INFO_KEYS: Record<TextField | "created" | "modified", string> = {
  title: "Title",
  author: "Author",
  subject: "Subject",
  keywords: "Keywords",
  creator: "Creator",
  producer: "Producer",
  created: "CreationDate",
  modified: "ModDate",
};
const STANDARD_KEYS = new Set([...Object.values(INFO_KEYS), "Trapped"]);

function infoDict(doc: PDFDocument): PDFDict | undefined {
  const info = doc.context.trailerInfo.Info;
  const dict = info instanceof PDFRef ? doc.context.lookup(info) : info;
  return dict instanceof PDFDict ? dict : undefined;
}

function safe<T>(f: () => T): T | undefined {
  try {
    return f();
  } catch {
    return undefined;
  }
}

function dictOf(obj: PDFObject | undefined): PDFDict | undefined {
  if (obj instanceof PDFDict) return obj;
  if (obj instanceof PDFStream) return obj.dict;
  return undefined;
}

function countKey(doc: PDFDocument, key: PDFName): number {
  let n = 0;
  for (const [, obj] of doc.context.enumerateIndirectObjects()) if (dictOf(obj)?.has(key)) n++;
  // The catalog is indirect, so it was counted above; direct page dictionaries don't exist in valid files.
  return n;
}

const iso = (d: Date | undefined) => (d && !Number.isNaN(d.getTime()) ? d.toISOString() : null);

function report(doc: PDFDocument): MetadataReport {
  const info = infoDict(doc);
  const fields: PdfMetadata = {
    title: safe(() => doc.getTitle()) ?? "",
    author: safe(() => doc.getAuthor()) ?? "",
    subject: safe(() => doc.getSubject()) ?? "",
    keywords: safe(() => doc.getKeywords()) ?? "",
    creator: safe(() => doc.getCreator()) ?? "",
    producer: safe(() => doc.getProducer()) ?? "",
    created: iso(safe(() => doc.getCreationDate())),
    modified: iso(safe(() => doc.getModificationDate())),
  };
  const otherKeys = info ? info.keys().map((k) => k.decodeText()).filter((k) => !STANDARD_KEYS.has(k)) : [];
  return {
    fields,
    otherKeys,
    xmpCount: countKey(doc, PDFName.of("Metadata")),
    pieceInfoCount: countKey(doc, PDFName.of("PieceInfo")),
    pageCount: doc.getPageCount(),
  };
}

/** Delete every indirect object that the catalog and the information dictionary don't reach. */
export function pruneUnreachable(doc: PDFDocument): number {
  const ctx = doc.context;
  const seen = new Set<string>();
  const stack: PDFObject[] = [];
  const roots = [ctx.trailerInfo.Root, ctx.trailerInfo.Info].filter((o): o is PDFObject => !!o);
  stack.push(...roots);
  while (stack.length) {
    const obj = stack.pop()!;
    if (obj instanceof PDFRef) {
      if (seen.has(obj.tag)) continue;
      seen.add(obj.tag);
      const target = ctx.lookup(obj);
      if (target) stack.push(target);
    } else if (obj instanceof PDFDict) {
      for (const [, v] of obj.entries()) stack.push(v);
    } else if (obj instanceof PDFStream) {
      stack.push(obj.dict);
    } else if (obj instanceof PDFArray) {
      for (let i = 0; i < obj.size(); i++) stack.push(obj.get(i));
    }
  }
  let removed = 0;
  for (const [ref] of ctx.enumerateIndirectObjects()) {
    if (!seen.has(ref.tag)) {
      ctx.delete(ref);
      removed++;
    }
  }
  return removed;
}

/** Remove `key` from every dictionary and stream in the file; returns how many were found. */
function removeKeyEverywhere(doc: PDFDocument, key: PDFName): number {
  let n = 0;
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    const dict = dictOf(obj);
    if (dict?.has(key)) {
      dict.delete(key);
      n++;
    }
  }
  return n;
}

async function save(doc: PDFDocument): Promise<Uint8Array> {
  pruneUnreachable(doc);
  return doc.save({ useObjectStreams: true, updateFieldAppearances: false });
}

export async function readPdfMetadata(bytes: Uint8Array): Promise<MetadataReport> {
  return report(await loadPdf(bytes));
}

export interface WriteResult {
  bytes: Uint8Array;
  report: MetadataReport;
}

/**
 * Replace the standard fields; an empty value removes the entry. Other entries
 * of the information dictionary are kept. XMP packets of the document are
 * removed, since readers prefer them and they would still show the old values.
 */
export async function writePdfMetadata(bytes: Uint8Array, fields: PdfMetadata, signal?: AbortSignal): Promise<WriteResult> {
  const doc = await loadPdf(bytes);
  throwIfAborted(signal);
  let info = infoDict(doc);
  if (!info) {
    info = doc.context.obj({});
    doc.context.trailerInfo.Info = doc.context.register(info);
  }
  for (const f of TEXT_FIELDS) {
    const v = fields[f].trim();
    if (!v) info.delete(PDFName.of(INFO_KEYS[f]));
  }
  if (fields.title.trim()) doc.setTitle(fields.title.trim());
  if (fields.author.trim()) doc.setAuthor(fields.author.trim());
  if (fields.subject.trim()) doc.setSubject(fields.subject.trim());
  if (fields.keywords.trim()) {
    doc.setKeywords([fields.keywords.trim()]);
  }
  if (fields.creator.trim()) doc.setCreator(fields.creator.trim());
  if (fields.producer.trim()) doc.setProducer(fields.producer.trim());
  for (const [f, setter] of [
    ["created", (d: Date) => doc.setCreationDate(d)],
    ["modified", (d: Date) => doc.setModificationDate(d)],
  ] as const) {
    const v = fields[f];
    const d = v ? new Date(v) : null;
    if (d && !Number.isNaN(d.getTime())) setter(d);
    else info.delete(PDFName.of(INFO_KEYS[f]));
  }
  doc.catalog.delete(PDFName.of("Metadata"));
  throwIfAborted(signal);
  const out = await save(doc);
  return { bytes: out, report: await readPdfMetadata(out) };
}

export interface StripResult extends WriteResult {
  removed: { infoEntries: number; xmp: number; pieceInfo: number };
}

/**
 * Remove the information dictionary, every XMP packet and every /PieceInfo
 * (application private data). Page content, fonts, images, links, forms and
 * bookmarks are kept.
 */
export async function stripPdfMetadata(bytes: Uint8Array, signal?: AbortSignal): Promise<StripResult> {
  const doc = await loadPdf(bytes);
  throwIfAborted(signal);
  const info = infoDict(doc);
  const infoEntries = info ? info.keys().length : 0;
  delete doc.context.trailerInfo.Info;
  const xmp = removeKeyEverywhere(doc, PDFName.of("Metadata"));
  const pieceInfo = removeKeyEverywhere(doc, PDFName.of("PieceInfo"));
  throwIfAborted(signal);
  const out = await save(doc);
  return { bytes: out, report: await readPdfMetadata(out), removed: { infoEntries, xmp, pieceInfo } };
}
