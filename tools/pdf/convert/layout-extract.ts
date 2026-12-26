/**
 * Reads a page for layout reconstruction with PDF.js (browser or Node): every horizontal text
 * piece with its baseline, width, size and font style, and the box of every picture drawn, in
 * points from the shown page's top left (crop box and /Rotate applied). Unit-tested.
 * Library: PDF.js 6.5 (Apache-2.0).
 */
import type { PDFPageProxy } from "pdfjs-dist";
import type { LayoutImage, LayoutPage, LayoutRun } from "./layout";

type M = [number, number, number, number, number, number];
const mul = (m: M, n: M): M => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const apply = (m: M, x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]] as const;

interface FontInfo {
  name?: string;
  /** For fonts that aren't embedded, the standard font PDF.js stands in with ("Times"). */
  loadedName?: string;
  bold?: boolean;
  black?: boolean;
  italic?: boolean;
  isMonospace?: boolean;
}

/** The operator codes this reader needs (from `pdfjs-dist`'s OPS). */
export interface LayoutOps {
  save: number;
  restore: number;
  transform: number;
  paintImageXObject: number;
  paintImageXObjectRepeat: number;
  paintInlineImageXObject: number;
  paintFormXObjectBegin: number;
  paintFormXObjectEnd: number;
  constructPath: number;
  fill: number;
  eoFill: number;
  fillStroke: number;
  eoFillStroke: number;
  closeFillStroke: number;
  closeEOFillStroke: number;
}

export interface ExtractedPage {
  layout: LayoutPage;
  /** Picture keys in drawing order, with the PDF.js object id to decode (null for inline images). */
  objects: Map<string, { id: string | null; op: number }>;
  /** Text pieces left out because they run vertically or at an angle. */
  rotatedRuns: number;
}

export async function extractLayoutPage(page: PDFPageProxy, OPS: LayoutOps): Promise<ExtractedPage> {
  const viewport = page.getViewport({ scale: 1 });
  // The operator list loads the fonts, so their names and styles are known for the text.
  const ops = await page.getOperatorList();
  const content = await page.getTextContent();
  const fonts = new Map<string, FontInfo>();
  const fontOf = (name: string): FontInfo => {
    let f = fonts.get(name);
    if (!f) {
      try {
        f = (page.commonObjs.has(name) ? (page.commonObjs.get(name) as FontInfo) : null) ?? {};
      } catch {
        f = {};
      }
      fonts.set(name, f);
    }
    return f;
  };
  const runs: LayoutRun[] = [];
  let rotatedRuns = 0;
  for (const it of content.items) {
    if (!("str" in it) || !it.str) continue;
    const [a, b, c, d, e, f] = it.transform as M;
    const [x, y] = viewport.convertToViewportPoint(e, f) as [number, number];
    const len = Math.hypot(a, b) || 1;
    const [x2, y2] = viewport.convertToViewportPoint(e + a / len, f + b / len) as [number, number];
    const dx = x2 - x;
    const dy = y2 - y;
    if (dx <= 0 || Math.abs(dy) > Math.abs(dx) * 0.18) {
      if (it.str.trim()) rotatedRuns++;
      continue;
    }
    const size = Math.hypot(c, d) || it.height || len;
    const font = fontOf(it.fontName);
    const name = font.name ?? "";
    const family = content.styles[it.fontName]?.fontFamily ?? "";
    runs.push({
      str: it.str,
      x,
      y,
      w: it.width,
      size,
      ...(font.bold || font.black || /bold|black|heavy|semibold|demi/i.test(name) ? { bold: true } : {}),
      ...(font.italic || /italic|oblique/i.test(name) ? { italic: true } : {}),
      ...(font.isMonospace || family === "monospace" || /mono|courier|consol/i.test(name) ? { mono: true } : {}),
      ...(name || font.loadedName ? { font: name || font.loadedName } : {}),
    });
  }

  const images: LayoutImage[] = [];
  const marks: { x: number; y: number; w: number; h: number }[] = [];
  const fills = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const objects = new Map<string, { id: string | null; op: number }>();
  const stack: M[] = [];
  let ctm: M = [1, 0, 0, 1, 0, 0];
  ops.fnArray.forEach((fn, k) => {
    const args = ops.argsArray[k] as unknown[] | null;
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
    else if (fn === OPS.transform) ctm = mul(ctm, args as M);
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(ctm);
      const m = args?.[0] as M | null;
      if (Array.isArray(m) && m.length === 6) ctm = mul(ctm, m);
    } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
    else if (fn === OPS.constructPath) {
      // Small filled shapes can be list bullets drawn as vectors (browsers' "disc" and "square").
      const box = args?.[2] as ArrayLike<number> | undefined;
      if (!fills.has(args?.[0] as number) || !box || box.length < 4) return;
      const pts = [apply(ctm, box[0]!, box[1]!), apply(ctm, box[2]!, box[3]!)].map(([px, py]) => viewport.convertToViewportPoint(px, py) as [number, number]);
      const w = Math.abs(pts[1]![0] - pts[0]![0]);
      const h = Math.abs(pts[1]![1] - pts[0]![1]);
      if (w >= 1.2 && h >= 1.2 && w <= 9 && h <= 9 && w / h > 0.5 && w / h < 2 && marks.length < 2000) marks.push({ x: Math.min(pts[0]![0], pts[1]![0]), y: Math.min(pts[0]![1], pts[1]![1]), w, h });
    }
    else if (fn === OPS.paintImageXObject || fn === OPS.paintImageXObjectRepeat || fn === OPS.paintInlineImageXObject) {
      const pts = [apply(ctm, 0, 0), apply(ctm, 1, 0), apply(ctm, 1, 1), apply(ctm, 0, 1)].map(([px, py]) => viewport.convertToViewportPoint(px, py) as [number, number]);
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      const x0 = Math.max(0, Math.min(...xs));
      const y0 = Math.max(0, Math.min(...ys));
      const x1 = Math.min(viewport.width, Math.max(...xs));
      const y1 = Math.min(viewport.height, Math.max(...ys));
      if (x1 - x0 < 1 || y1 - y0 < 1) return;
      const id = fn === OPS.paintInlineImageXObject ? null : String(args?.[0]);
      const key = id ?? `inline-${k}`;
      // A picture drawn twice at the same place (some PDFs repeat a mask) counts once.
      if (images.some((im) => objects.get(im.key)?.id === id && id !== null && Math.abs(im.x - x0) < 1 && Math.abs(im.y - y0) < 1)) return;
      const unique = objects.has(key) ? `${key}@${k}` : key;
      objects.set(unique, { id, op: k });
      images.push({ key: unique, x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    }
  });
  return { layout: { width: viewport.width, height: viewport.height, runs, images, marks }, objects, rotatedRuns };
}
