/** Printable graph, dot, isometric and lined paper as vector PDF pages (unit-tested). */
import { PDFDocument, rgb } from "pdf-lib";

export type PaperSize = "a4" | "letter" | "a5" | "legal";
/** Page sizes in PDF points (1/72 inch), portrait. */
export const PAGE_SIZES: Record<PaperSize, [number, number]> = {
  a4: [595.28, 841.89],
  letter: [612, 792],
  a5: [419.53, 595.28],
  legal: [612, 1008],
};
export const MM = 72 / 25.4;

export type PaperKind = "grid" | "dot" | "isometric" | "lined";

export interface PaperOptions {
  kind: PaperKind;
  size: PaperSize;
  landscape: boolean;
  /** Grid or line spacing in mm. */
  spacing: number;
  /** Heavier line every N grid lines (grid only; 0 = none). */
  majorEvery: number;
  /** Page margin in mm. */
  margin: number;
  /** Line width in points. */
  weight: number;
  color: string;
  /** Lined paper: empty band at the top in mm. */
  header: number;
  /** Lined paper: vertical margin line this many mm from the left edge (0 = none). */
  marginLine: number;
}

export interface Segment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
  /** Margin line drawn in red. */
  accent?: boolean;
}

export interface PaperGeometry {
  width: number;
  height: number;
  segments: Segment[];
  dots: { x: number; y: number; r: number }[];
}

/** Clips the infinite line through (px, py) with direction (dx, dy) to the box (Liang–Barsky). */
function clipLine(px: number, py: number, dx: number, dy: number, x0: number, y0: number, x1: number, y1: number): [number, number, number, number] | null {
  let t0 = -Infinity;
  let t1 = Infinity;
  const edges: [number, number][] = [
    [-dx, px - x0],
    [dx, x1 - px],
    [-dy, py - y0],
    [dy, y1 - py],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return null;
    } else {
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
    }
  }
  if (t0 > t1) return null;
  return [px + t0 * dx, py + t0 * dy, px + t1 * dx, py + t1 * dy];
}

/** Coordinates use a top-left origin with y pointing down (like SVG); the PDF writer flips them. */
export function paperGeometry(o: PaperOptions): PaperGeometry {
  const [pw, ph] = PAGE_SIZES[o.size];
  const [width, height] = o.landscape ? [ph, pw] : [pw, ph];
  const s = Math.max(1, o.spacing) * MM;
  const m = Math.max(0, o.margin) * MM;
  const x0 = m;
  const y0 = m;
  const x1 = width - m;
  const y1 = height - m;
  const segments: Segment[] = [];
  const dots: PaperGeometry["dots"] = [];
  // Fit a whole number of cells, centred in the printable area.
  const cols = Math.floor((x1 - x0) / s + 1e-9);
  const rows = Math.floor((y1 - y0) / s + 1e-9);
  const gx = x0 + (x1 - x0 - cols * s) / 2;
  const gy = y0 + (y1 - y0 - rows * s) / 2;
  const major = (i: number) => o.majorEvery > 0 && i % o.majorEvery === 0;

  if (o.kind === "grid") {
    for (let i = 0; i <= cols; i++) segments.push({ x1: gx + i * s, y1: gy, x2: gx + i * s, y2: gy + rows * s, width: major(i) ? o.weight * 2.5 : o.weight });
    for (let j = 0; j <= rows; j++) segments.push({ x1: gx, y1: gy + j * s, x2: gx + cols * s, y2: gy + j * s, width: major(j) ? o.weight * 2.5 : o.weight });
  } else if (o.kind === "dot") {
    for (let i = 0; i <= cols; i++) for (let j = 0; j <= rows; j++) dots.push({ x: gx + i * s, y: gy + j * s, r: Math.max(0.3, o.weight) });
  } else if (o.kind === "isometric") {
    // Equilateral triangles of side s: vertical lines plus lines at ±30° from horizontal.
    const h = (s * Math.sqrt(3)) / 2;
    const n = Math.floor((x1 - x0) / h + 1e-9);
    const startX = x0 + ((x1 - x0) - n * h) / 2;
    for (let i = 0; i <= n; i++) segments.push({ x1: startX + i * h, y1: y0, x2: startX + i * h, y2: y1, width: o.weight });
    const t = Math.tan(Math.PI / 6);
    const span = (x1 - x0) * t + (y1 - y0);
    for (const dir of [1, -1]) {
      for (let k = -Math.ceil(span / s); k <= Math.ceil(span / s); k++) {
        const c = clipLine(startX, y0 + k * s, 1, dir * t, x0, y0, x1, y1);
        if (c) segments.push({ x1: c[0], y1: c[1], x2: c[2], y2: c[3], width: o.weight });
      }
    }
  } else {
    const top = y0 + Math.max(0, o.header) * MM;
    for (let y = top + s; y <= y1 + 1e-6; y += s) segments.push({ x1: x0, y1: y, x2: x1, y2: y, width: o.weight });
    if (o.marginLine > 0) {
      const x = o.marginLine * MM;
      if (x > 0 && x < width) segments.push({ x1: x, y1: 0, x2: x, y2: height, width: o.weight * 1.5, accent: true });
    }
  }
  return { width, height, segments, dots };
}

export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const v = m ? parseInt(m[1]!, 16) : 0x999999;
  return [(v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

export async function paperPdf(o: PaperOptions, pages: number): Promise<Uint8Array> {
  const g = paperGeometry(o);
  const doc = await PDFDocument.create();
  doc.setTitle(`${o.kind} paper`);
  doc.setProducer("Tulyra");
  doc.setCreator("Tulyra");
  const [r, gr, b] = hexToRgb(o.color);
  const color = rgb(r, gr, b);
  const accent = rgb(0.86, 0.2, 0.2);
  for (let p = 0; p < Math.max(1, Math.min(50, pages)); p++) {
    const page = doc.addPage([g.width, g.height]);
    for (const sgm of g.segments)
      page.drawLine({ start: { x: sgm.x1, y: g.height - sgm.y1 }, end: { x: sgm.x2, y: g.height - sgm.y2 }, thickness: sgm.width, color: sgm.accent ? accent : color });
    for (const d of g.dots) page.drawCircle({ x: d.x, y: g.height - d.y, size: d.r, color });
  }
  return doc.save();
}
