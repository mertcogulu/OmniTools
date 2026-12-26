/**
 * Annotate PDF (unit-tested): highlights, freehand ink, rectangles, ellipses, arrows and sticky
 * notes, written as standard PDF annotations with their own appearance streams, so Acrobat,
 * Preview, browsers and printers show them the same way and they stay editable. Optionally the
 * drawings are painted into the page content instead (notes always stay notes). No fonts are
 * needed: note text lives in the annotation and the reader shows it in its own font.
 * Library: pdf-lib 1.17.1 (MIT) for the document structure.
 */
import { PDFHexString, PDFName, PDFString, popGraphicsState, pushGraphicsState, drawObject, type PDFDocument, type PDFPage, type PDFRef } from "pdf-lib";
import { ToolError, throwIfAborted } from "@/lib/validation/errors";
import { loadPdf } from "@/tools/pdf/shared/pdf-load";
import { cropBox, shownSize, toUserSpace } from "@/tools/pdf/stamp/page-numbers";

export type AnnotKind = "highlight" | "ink" | "rect" | "ellipse" | "arrow" | "note";

/** One annotation; positions are shares (0–1) of the page as shown, from the top left. */
export interface Annot {
  kind: AnnotKind;
  page: number;
  /** #rrggbb */
  color: string;
  /** Stroke width in points (ink, rect, ellipse, arrow). */
  width: number;
  /** Box of a highlight, rectangle or ellipse; for a note, x/y is where its icon sits. */
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  /** Ink: one list of points per stroke. Arrow: [[start], [end]]. */
  points?: [number, number][][];
  text?: string;
}

export interface AnnotateOptions {
  annotations: Annot[];
  /** Paint drawings into the page instead of adding annotations. Notes stay annotations. */
  flatten: boolean;
  /** Date written into the annotations (ISO). */
  date?: string;
}

export interface AnnotateResult {
  bytes: Uint8Array;
  pageCount: number;
  added: number;
  pages: number;
}

const NOTE_SIZE = 20;
const n = (v: number) => {
  const s = (Math.round(v * 100) / 100).toFixed(2).replace(/\.?0+$/, "");
  return s === "-0" ? "0" : s;
};

export function hexColor(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  const v = m ? parseInt(m[1]!, 16) : 0;
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));

/** Maps shares of the shown page to the page's own coordinates (points, origin bottom left). */
export function pageMapper(page: PDFPage) {
  const box = cropBox(page);
  const rotation = page.getRotation().angle;
  const shown = shownSize(box, rotation);
  const map = (u: number, v: number) => {
    const p = toUserSpace(box, rotation, clamp01(u) * shown.width, (1 - clamp01(v)) * shown.height);
    return { x: p.x, y: p.y };
  };
  return { map, shown, box, rotation };
}

interface Built {
  subtype: string;
  rect: [number, number, number, number];
  /** Appearance stream operators, in page coordinates. */
  ops: string;
  extra: Record<string, unknown>;
  multiply?: boolean;
}

function bounds(pts: { x: number; y: number }[], pad: number): [number, number, number, number] {
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
}

const K = 0.5522847498;

function ellipsePath(cx: number, cy: number, rx: number, ry: number) {
  return [
    `${n(cx + rx)} ${n(cy)} m`,
    `${n(cx + rx)} ${n(cy + ry * K)} ${n(cx + rx * K)} ${n(cy + ry)} ${n(cx)} ${n(cy + ry)} c`,
    `${n(cx - rx * K)} ${n(cy + ry)} ${n(cx - rx)} ${n(cy + ry * K)} ${n(cx - rx)} ${n(cy)} c`,
    `${n(cx - rx)} ${n(cy - ry * K)} ${n(cx - rx * K)} ${n(cy - ry)} ${n(cx)} ${n(cy - ry)} c`,
    `${n(cx + rx * K)} ${n(cy - ry)} ${n(cx + rx)} ${n(cy - ry * K)} ${n(cx + rx)} ${n(cy)} c`,
  ].join("\n");
}

/** Arrowhead lines at the end point, as page coordinates. */
export function arrowHead(x1: number, y1: number, x2: number, y2: number, width: number) {
  const len = Math.max(8, width * 4);
  const a = Math.atan2(y2 - y1, x2 - x1);
  const spread = Math.PI / 7;
  return [
    { x: x2 - len * Math.cos(a - spread), y: y2 - len * Math.sin(a - spread) },
    { x: x2 - len * Math.cos(a + spread), y: y2 - len * Math.sin(a + spread) },
  ];
}

/** Geometry and appearance of one annotation on its page. */
export function build(a: Annot, map: (u: number, v: number) => { x: number; y: number }): Built | null {
  const [r, g, b] = hexColor(a.color);
  const rgb = `${n(r)} ${n(g)} ${n(b)}`;
  const w = Math.min(50, Math.max(0.25, a.width || 1));
  const corners = () => {
    const x = clamp01(a.x ?? 0);
    const y = clamp01(a.y ?? 0);
    const p1 = map(x, y);
    const p2 = map(clamp01(x + (a.w ?? 0)), clamp01(y + (a.h ?? 0)));
    return { x1: Math.min(p1.x, p2.x), y1: Math.min(p1.y, p2.y), x2: Math.max(p1.x, p2.x), y2: Math.max(p1.y, p2.y) };
  };
  switch (a.kind) {
    case "highlight": {
      const c = corners();
      if (c.x2 - c.x1 < 0.5 || c.y2 - c.y1 < 0.5) return null;
      return {
        subtype: "Highlight",
        rect: [c.x1, c.y1, c.x2, c.y2],
        ops: `/GS0 gs\n${rgb} rg\n${n(c.x1)} ${n(c.y1)} ${n(c.x2 - c.x1)} ${n(c.y2 - c.y1)} re\nf`,
        extra: { QuadPoints: [c.x1, c.y2, c.x2, c.y2, c.x1, c.y1, c.x2, c.y1].map((v) => Math.round(v * 100) / 100) },
        multiply: true,
      };
    }
    case "rect":
    case "ellipse": {
      const c = corners();
      if (c.x2 - c.x1 < 0.5 || c.y2 - c.y1 < 0.5) return null;
      const body =
        a.kind === "rect"
          ? `${n(c.x1)} ${n(c.y1)} ${n(c.x2 - c.x1)} ${n(c.y2 - c.y1)} re\nS`
          : `${ellipsePath((c.x1 + c.x2) / 2, (c.y1 + c.y2) / 2, (c.x2 - c.x1) / 2, (c.y2 - c.y1) / 2)}\nS`;
      return {
        subtype: a.kind === "rect" ? "Square" : "Circle",
        rect: [c.x1 - w / 2, c.y1 - w / 2, c.x2 + w / 2, c.y2 + w / 2],
        ops: `${n(w)} w\n${rgb} RG\n${body}`,
        extra: { BS: { W: w, S: "S" }, RD: [w / 2, w / 2, w / 2, w / 2] },
      };
    }
    case "ink": {
      const strokes = (a.points ?? []).map((s) => s.map(([u, v]) => map(u, v))).filter((s) => s.length);
      if (!strokes.length) return null;
      const path = strokes
        .map((s) => {
          const [first, ...rest] = s;
          const segs = rest.length ? rest : [first!];
          return [`${n(first!.x)} ${n(first!.y)} m`, ...segs.map((p) => `${n(p.x)} ${n(p.y)} l`)].join("\n");
        })
        .join("\n");
      return {
        subtype: "Ink",
        rect: bounds(strokes.flat(), w),
        ops: `${n(w)} w\n1 J\n1 j\n${rgb} RG\n${path}\nS`,
        extra: { InkList: strokes.map((s) => s.flatMap((p) => [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100])), BS: { W: w, S: "S" } },
      };
    }
    case "arrow": {
      const [s, e] = a.points?.[0] ?? [];
      if (!s || !e) return null;
      const p1 = map(s[0], s[1]);
      const p2 = map(e[0], e[1]);
      if (Math.hypot(p2.x - p1.x, p2.y - p1.y) < 1) return null;
      const [h1, h2] = arrowHead(p1.x, p1.y, p2.x, p2.y, w);
      return {
        subtype: "Line",
        rect: bounds([p1, p2, h1!, h2!], w),
        ops: `${n(w)} w\n1 J\n1 j\n${rgb} RG\n${n(p1.x)} ${n(p1.y)} m\n${n(p2.x)} ${n(p2.y)} l\nS\n${n(h1!.x)} ${n(h1!.y)} m\n${n(p2.x)} ${n(p2.y)} l\n${n(h2!.x)} ${n(h2!.y)} l\nS`,
        extra: { L: [p1.x, p1.y, p2.x, p2.y].map((v) => Math.round(v * 100) / 100), LE: ["None", "OpenArrow"], BS: { W: w, S: "S" } },
      };
    }
    case "note": {
      const p = map(a.x ?? 0, a.y ?? 0);
      const x = p.x;
      const y = p.y - NOTE_SIZE;
      const s = NOTE_SIZE;
      // A note card with a folded corner and three lines.
      const ops = [
        `${rgb} rg`,
        "0.25 0.25 0.25 RG",
        "0.8 w",
        `${n(x + 1)} ${n(y + 1)} m ${n(x + s - 6)} ${n(y + 1)} l ${n(x + s - 1)} ${n(y + 6)} l ${n(x + s - 1)} ${n(y + s - 1)} l ${n(x + 1)} ${n(y + s - 1)} l h B`,
        `${n(x + s - 6)} ${n(y + 1)} m ${n(x + s - 6)} ${n(y + 6)} l ${n(x + s - 1)} ${n(y + 6)} l S`,
        "0.6 w",
        ...[0, 1, 2].map((k) => `${n(x + 4)} ${n(y + s - 6 - k * 4)} m ${n(x + s - 4 - (k === 2 ? 5 : 0))} ${n(y + s - 6 - k * 4)} l S`),
      ].join("\n");
      return { subtype: "Text", rect: [x, y, x + s, y + s], ops, extra: { Name: "Comment", Open: false } };
    }
    default:
      return null;
  }
}

function pdfDate(iso?: string) {
  const d = iso ? new Date(iso) : new Date();
  const t = Number.isNaN(d.getTime()) ? new Date(0) : d;
  const p = (v: number) => String(v).padStart(2, "0");
  return `D:${t.getUTCFullYear()}${p(t.getUTCMonth() + 1)}${p(t.getUTCDate())}${p(t.getUTCHours())}${p(t.getUTCMinutes())}${p(t.getUTCSeconds())}Z`;
}

function appearance(doc: PDFDocument, b: Built): PDFRef {
  const ctx = doc.context;
  const resources = b.multiply ? { ExtGState: { GS0: { Type: "ExtGState", BM: "Multiply", ca: 1, CA: 1 } } } : {};
  const stream = ctx.flateStream(b.ops, { Type: "XObject", Subtype: "Form", FormType: 1, BBox: b.rect.map((v) => Math.round(v * 100) / 100), Resources: resources });
  return ctx.register(stream);
}

export async function annotatePdf(bytes: Uint8Array, o: AnnotateOptions, signal?: AbortSignal): Promise<AnnotateResult> {
  const doc = await loadPdf(bytes);
  const pages = doc.getPages();
  if (!o.annotations.length) throw new ToolError("invalid_pages", { detail: "nothing to add" });
  if (o.annotations.some((a) => !Number.isInteger(a.page) || a.page < 0 || a.page >= pages.length)) throw new ToolError("invalid_pages");
  const ctx = doc.context;
  const date = PDFString.of(pdfDate(o.date));
  const mappers = new Map<number, ReturnType<typeof pageMapper>>();
  const touched = new Set<number>();
  let added = 0;
  for (const [i, a] of o.annotations.entries()) {
    if (i % 50 === 0) throwIfAborted(signal);
    const page = pages[a.page]!;
    let m = mappers.get(a.page);
    if (!m) mappers.set(a.page, (m = pageMapper(page)));
    if (a.kind === "note" && !a.text?.trim()) continue;
    const b = build(a, m.map);
    if (!b) continue;
    const ap = appearance(doc, b);
    if (o.flatten && a.kind !== "note") {
      const name = page.node.newXObject("Annot", ap);
      page.pushOperators(pushGraphicsState(), drawObject(name), popGraphicsState());
    } else {
      const [r, g, bl] = hexColor(a.color);
      const dict = ctx.obj({
        Type: "Annot",
        Subtype: b.subtype,
        Rect: b.rect.map((v) => Math.round(v * 100) / 100),
        C: [r, g, bl].map((v) => Math.round(v * 1000) / 1000),
        F: a.kind === "note" ? 28 : 4,
        P: page.ref,
        ...b.extra,
      });
      dict.set(PDFName.of("M"), date);
      dict.set(PDFName.of("CreationDate"), date);
      dict.set(PDFName.of("NM"), PDFString.of(`tulyra-${a.page + 1}-${i + 1}`));
      if (a.text?.trim()) dict.set(PDFName.of("Contents"), PDFHexString.fromText(a.text.trim()));
      dict.set(PDFName.of("AP"), ctx.obj({ N: ap }));
      page.node.addAnnot(ctx.register(dict));
    }
    touched.add(a.page);
    added++;
  }
  if (!added) throw new ToolError("invalid_pages", { detail: "nothing to add" });
  throwIfAborted(signal);
  const out = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
  return { bytes: out, pageCount: pages.length, added, pages: touched.size };
}
