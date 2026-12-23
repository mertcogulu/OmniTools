/**
 * Crop PDF pages and resize PDF pages (unit-tested). Pure and environment-
 * agnostic; library: pdf-lib 1.17.1 (MIT). Both edit the original document,
 * so bookmarks, forms, links and metadata stay.
 *
 * Margins and sizes are given for the page as it is shown, so "top" is the
 * visible top of a rotated page.
 *
 * Crop sets the crop box, the area readers show and print. It hides what lies
 * outside but does not delete it: the content is still in the file and can be
 * brought back by any editor. The tool says so; it is not a redaction tool.
 *
 * Resize scales each page's content to fit a new paper size, centred, by
 * putting the page's own content streams between a transformation and a
 * restore. The content-stream list is rebuilt for each page rather than
 * edited, because duplicated pages may share it. Annotation rectangles are
 * moved and scaled the same way, so links and form fields stay on what they
 * belong to.
 */
import { concatTransformationMatrix, PDFArray, PDFDict, PDFName, PDFNumber, popGraphicsState, pushGraphicsState, type PDFDocument, type PDFPage } from "pdf-lib";
import { ToolError, throwIfAborted } from "@/lib/validation/errors";
import { loadPdf } from "@/tools/pdf/shared/pdf-load";
import { cropBox, shownSize, type Box } from "./page-numbers";

export const MM = 72 / 25.4;
/** The smallest page side either tool will produce, in points (about 10 mm). */
export const MIN_SIDE = 28;

export interface Margins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface ShownSize {
  width: number;
  height: number;
}

/** Sizes of every page as shown (crop box, after /Rotate), in points. */
export async function readPageSizes(bytes: Uint8Array): Promise<ShownSize[]> {
  const doc = await loadPdf(bytes);
  return doc.getPages().map((p) => shownSize(cropBox(p), p.getRotation().angle));
}

/** Margins on the shown page turned into margins on the page's own box. */
export function marginsToUserSpace(m: Margins, rotation: number): Margins {
  const r = ((rotation % 360) + 360) % 360;
  if (r === 90) return { left: m.top, right: m.bottom, bottom: m.left, top: m.right };
  if (r === 180) return { left: m.right, right: m.left, bottom: m.top, top: m.bottom };
  if (r === 270) return { left: m.bottom, right: m.top, bottom: m.right, top: m.left };
  return { ...m };
}

const BOXES = ["BleedBox", "TrimBox", "ArtBox"] as const;

function boxArray(doc: PDFDocument, b: Box) {
  return doc.context.obj([b.x, b.y, b.x + b.width, b.y + b.height]);
}

function readBox(page: PDFPage, name: string): Box | null {
  const arr = page.node.lookupMaybe(PDFName.of(name), PDFArray);
  if (!arr || arr.size() !== 4) return null;
  const n = arr.asArray().map((v) => (v instanceof PDFNumber ? v.asNumber() : NaN));
  if (n.some((v) => !Number.isFinite(v))) return null;
  const [x1, y1, x2, y2] = n as [number, number, number, number];
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
}

function intersect(a: Box, b: Box): Box {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return { x, y, width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x), height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y) };
}

function targets(pages: number[] | null, count: number): number[] {
  const list = pages ?? Array.from({ length: count }, (_, i) => i);
  if (!list.length || list.some((i) => !Number.isInteger(i) || i < 0 || i >= count)) throw new ToolError("invalid_pages");
  return list;
}

export interface GeometryResult {
  bytes: Uint8Array;
  pageCount: number;
  changed: number;
}

export interface CropOptions {
  /** Points, on the shown page. */
  margins: Margins;
  pages: number[] | null;
}

export async function cropPages(bytes: Uint8Array, o: CropOptions, signal?: AbortSignal): Promise<GeometryResult> {
  const doc = await loadPdf(bytes);
  const pages = doc.getPages();
  const list = targets(o.pages, pages.length);
  if (Object.values(o.margins).some((v) => !Number.isFinite(v) || v < 0)) throw new ToolError("invalid_pages", { detail: "negative margin" });
  for (const [n, i] of list.entries()) {
    if (n % 50 === 0) throwIfAborted(signal);
    const page = pages[i]!;
    const box = cropBox(page);
    const m = marginsToUserSpace(o.margins, page.getRotation().angle);
    const next: Box = { x: box.x + m.left, y: box.y + m.bottom, width: box.width - m.left - m.right, height: box.height - m.top - m.bottom };
    if (next.width < MIN_SIDE || next.height < MIN_SIDE) throw new ToolError("output_too_large", { detail: `crop leaves page ${i + 1} too small` });
    page.node.set(PDFName.of("CropBox"), boxArray(doc, next));
    // Boxes that may stick out of the new crop box are trimmed to it.
    for (const name of BOXES) {
      const b = readBox(page, name);
      if (b) page.node.set(PDFName.of(name), boxArray(doc, intersect(b, next)));
    }
  }
  throwIfAborted(signal);
  return { bytes: await doc.save({ useObjectStreams: true, updateFieldAppearances: false }), pageCount: pages.length, changed: list.length };
}

export type PaperSize = "a3" | "a4" | "a5" | "letter" | "legal";
/** Portrait sizes in points. */
export const PAPER_SIZES: Record<PaperSize, [number, number]> = { a3: [841.89, 1190.55], a4: [595.28, 841.89], a5: [419.53, 595.28], letter: [612, 792], legal: [612, 1008] };

export interface ResizeOptions {
  /** Portrait width and height in points. */
  size: [number, number];
  /** "auto" keeps each page's own orientation. */
  orientation: "auto" | "portrait" | "landscape";
  /** Space kept free on every side, in points. */
  margin: number;
  pages: number[] | null;
}

/** Shown size of the new page, and the scale and offsets (on the shown page) that fit the old one into it. */
export function fitPlan(old: ShownSize, o: Pick<ResizeOptions, "size" | "orientation" | "margin">) {
  const [pw, ph] = o.size;
  const landscape = o.orientation === "landscape" || (o.orientation === "auto" && old.width > old.height);
  const target = landscape ? { width: Math.max(pw, ph), height: Math.min(pw, ph) } : { width: Math.min(pw, ph), height: Math.max(pw, ph) };
  const room = { width: target.width - 2 * o.margin, height: target.height - 2 * o.margin };
  if (room.width < MIN_SIDE || room.height < MIN_SIDE) throw new ToolError("invalid_pages", { detail: "margin too large" });
  const scale = Math.min(room.width / old.width, room.height / old.height);
  return { target, scale, dx: (target.width - old.width * scale) / 2, dy: (target.height - old.height * scale) / 2 };
}

/** Matrix taking a point of the old page's user space to the new page's user space. */
function userMatrix(box: Box, rotation: number, newUser: ShownSize, scale: number, shownDx: number, shownDy: number): [number, number, number, number, number, number] {
  const r = ((rotation % 360) + 360) % 360;
  // The shown offsets, expressed along the page's own axes (see marginsToUserSpace).
  const sx = scale * box.width;
  const sy = scale * box.height;
  let ox: number;
  let oy: number;
  if (r === 90) [ox, oy] = [newUser.width - shownDy - sx, shownDx];
  else if (r === 180) [ox, oy] = [newUser.width - shownDx - sx, newUser.height - shownDy - sy];
  else if (r === 270) [ox, oy] = [shownDy, newUser.height - shownDx - sy];
  else [ox, oy] = [shownDx, shownDy];
  return [scale, 0, 0, scale, ox - scale * box.x, oy - scale * box.y];
}

function transformRect(arr: PDFArray, m: [number, number, number, number, number, number], doc: PDFDocument): PDFArray | null {
  const n = arr.asArray().map((v) => (v instanceof PDFNumber ? v.asNumber() : NaN));
  if (n.length % 2 || n.some((v) => !Number.isFinite(v))) return null;
  const out: number[] = [];
  for (let i = 0; i < n.length; i += 2) out.push(m[0] * n[i]! + m[4], m[3] * n[i + 1]! + m[5]);
  return doc.context.obj(out);
}

export async function resizePages(bytes: Uint8Array, o: ResizeOptions, signal?: AbortSignal): Promise<GeometryResult> {
  const doc = await loadPdf(bytes);
  const pages = doc.getPages();
  const list = targets(o.pages, pages.length);
  for (const [n, i] of list.entries()) {
    if (n % 25 === 0) throwIfAborted(signal);
    const page = pages[i]!;
    const box = cropBox(page);
    const rotation = page.getRotation().angle;
    const shown = shownSize(box, rotation);
    const plan = fitPlan(shown, o);
    const quarter = ((rotation % 180) + 180) % 180 === 90;
    const newUser = quarter ? { width: plan.target.height, height: plan.target.width } : plan.target;
    const m = userMatrix(box, rotation, newUser, plan.scale, plan.dx, plan.dy);

    const contents = page.node.Contents();
    if (contents) {
      const start = doc.context.register(doc.context.contentStream([pushGraphicsState(), concatTransformationMatrix(...m)]));
      const end = doc.context.register(doc.context.contentStream([popGraphicsState()]));
      const old = contents instanceof PDFArray ? contents.asArray() : [page.node.get(PDFName.of("Contents"))!];
      // A new list: the old one may be shared with duplicated pages.
      page.node.set(PDFName.of("Contents"), doc.context.obj([start, ...old, end]));
    }
    const media = { x: 0, y: 0, ...newUser };
    page.node.set(PDFName.of("MediaBox"), boxArray(doc, media));
    page.node.set(PDFName.of("CropBox"), boxArray(doc, media));
    for (const name of BOXES) page.node.delete(PDFName.of(name));

    const annots = page.node.Annots();
    if (annots) {
      for (let k = 0; k < annots.size(); k++) {
        const a = annots.lookup(k);
        if (!(a instanceof PDFDict)) continue;
        for (const key of ["Rect", "QuadPoints"]) {
          const arr = a.lookupMaybe(PDFName.of(key), PDFArray);
          const moved = arr && transformRect(arr, m, doc);
          if (moved) a.set(PDFName.of(key), moved);
        }
      }
    }
  }
  throwIfAborted(signal);
  return { bytes: await doc.save({ useObjectStreams: true, updateFieldAppearances: false }), pageCount: pages.length, changed: list.length };
}
