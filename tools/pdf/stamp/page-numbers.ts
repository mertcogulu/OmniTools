/**
 * Add PDF page numbers (unit-tested). Pure and environment-agnostic; library:
 * pdf-lib 1.17.1 (MIT). The original document is edited in place, so forms,
 * links, bookmarks and metadata are kept; pdf-lib wraps the existing page
 * content in q/Q, so a page that leaves its graphics state changed can't move
 * the numbers.
 *
 * Positions are taken on the page as it is shown: inside the crop box and
 * after the page's /Rotate, so numbers sit at the visible bottom of rotated
 * and cropped pages too.
 */
import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { ToolError, throwIfAborted } from "@/lib/validation/errors";
import { loadPdf } from "@/tools/pdf/shared/pdf-load";

export type VAlign = "top" | "bottom";
export type HAlign = "left" | "center" | "right";

export interface PageNumberOptions {
  vertical: VAlign;
  horizontal: HAlign;
  /** Text with {n} for the number and {total} for the count, e.g. "Page {n} of {total}". */
  template: string;
  /** Number given to the first numbered page. */
  startAt: number;
  /** 1-based page where numbering begins; earlier pages (a cover) get none. */
  fromPage: number;
  /** Font size in points. */
  size: number;
  /** Distance from the edge in points. */
  margin: number;
  /** "#rrggbb". */
  color: string;
  /** Mirror left/right on even pages, as in printed books. */
  mirror: boolean;
}

export const DEFAULT_PAGE_NUMBERS: PageNumberOptions = { vertical: "bottom", horizontal: "center", template: "{n}", startAt: 1, fromPage: 1, size: 11, margin: 28, color: "#000000", mirror: false };

/** The text for one page. `{total}` counts the numbered pages, as shown on them. */
export function pageLabel(template: string, n: number, total: number): string {
  return template.replace(/\{n\}/g, String(n)).replace(/\{total\}/g, String(total));
}

/**
 * Characters outside WinAnsi, the encoding of the standard PDF fonts, which
 * every reader has. Embedding a Unicode font would need a font file.
 */
export function unsupportedChars(font: PDFFont, text: string): string[] {
  const bad = new Set<string>();
  for (const ch of text) {
    try {
      font.encodeText(ch);
    } catch {
      bad.add(ch);
    }
  }
  return [...bad];
}

/** The 27 characters Windows-1252 adds in 0x80–0x9F. */
const CP1252_EXTRA = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";

/** Same answer as `unsupportedChars`, without loading a font: for instant feedback while typing. */
export function winAnsiUnsupported(text: string): string[] {
  const bad = new Set<string>();
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    const ok = (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || CP1252_EXTRA.includes(ch);
    if (!ok) bad.add(ch);
  }
  return [...bad];
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Map a point on the shown page (origin bottom-left, after rotation) to the
 * page's own coordinates, and give the angle text must be drawn at so it reads
 * upright. `rotation` is the page's clockwise /Rotate.
 */
export function toUserSpace(box: Box, rotation: number, dx: number, dy: number): { x: number; y: number; angle: number } {
  const r = ((rotation % 360) + 360) % 360;
  const { x, y, width: w, height: h } = box;
  if (r === 90) return { x: x + w - dy, y: y + dx, angle: 90 };
  if (r === 180) return { x: x + w - dx, y: y + h - dy, angle: 180 };
  if (r === 270) return { x: x + dy, y: y + h - dx, angle: 270 };
  return { x: x + dx, y: y + dy, angle: 0 };
}

/** Size of the page as shown. */
export function shownSize(box: Box, rotation: number): { width: number; height: number } {
  const quarter = (((rotation % 360) + 360) % 360) % 180 === 90;
  return quarter ? { width: box.height, height: box.width } : { width: box.width, height: box.height };
}

export function hexToRgb(hex: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  const v = m ? parseInt(m[1]!, 16) : 0;
  return rgb(((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255);
}

export function cropBox(page: PDFPage): Box {
  const c = page.getCropBox();
  const m = page.getMediaBox();
  // A crop box larger than the media box is clipped by readers to the media box.
  const x = Math.max(c.x, m.x);
  const y = Math.max(c.y, m.y);
  return { x, y, width: Math.min(c.x + c.width, m.x + m.width) - x, height: Math.min(c.y + c.height, m.y + m.height) - y };
}

export interface NumberResult {
  bytes: Uint8Array;
  pageCount: number;
  numbered: number;
}

export async function addPageNumbers(bytes: Uint8Array, o: PageNumberOptions, signal?: AbortSignal): Promise<NumberResult> {
  const doc = await loadPdf(bytes);
  return numberDocument(doc, o, signal);
}

export async function numberDocument(doc: PDFDocument, o: PageNumberOptions, signal?: AbortSignal): Promise<NumberResult> {
  const pages = doc.getPages();
  if (!Number.isInteger(o.fromPage) || o.fromPage < 1 || o.fromPage > pages.length) throw new ToolError("invalid_pages", { detail: `fromPage ${o.fromPage}` });
  if (!o.template.includes("{n}")) throw new ToolError("invalid_pages", { detail: "template without {n}" });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const numbered = pages.length - o.fromPage + 1;
  const total = o.startAt + numbered - 1;
  const sample = pageLabel(o.template, total, total);
  const bad = unsupportedChars(font, sample);
  if (bad.length) throw new ToolError("unsupported_output", { detail: `characters ${bad.join("")}` });
  const color = hexToRgb(o.color);
  for (let i = o.fromPage - 1; i < pages.length; i++) {
    if (i % 50 === 0) throwIfAborted(signal);
    const page = pages[i]!;
    const text = pageLabel(o.template, o.startAt + i - (o.fromPage - 1), total);
    const box = cropBox(page);
    const rotation = page.getRotation().angle;
    const shown = shownSize(box, rotation);
    const tw = font.widthOfTextAtSize(text, o.size);
    // Cap height of Helvetica is about 0.72 em; keep the glyphs, not the baseline, at the margin.
    const ascent = o.size * 0.72;
    let h = o.horizontal;
    if (o.mirror && h !== "center" && (o.startAt + i - (o.fromPage - 1)) % 2 === 0) h = h === "left" ? "right" : "left";
    const dx = h === "left" ? o.margin : h === "right" ? shown.width - o.margin - tw : (shown.width - tw) / 2;
    const dy = o.vertical === "bottom" ? o.margin : shown.height - o.margin - ascent;
    const p = toUserSpace(box, rotation, dx, dy);
    page.drawText(text, { x: p.x, y: p.y, size: o.size, font, color, rotate: degrees(p.angle) });
  }
  throwIfAborted(signal);
  const out = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
  return { bytes: out, pageCount: pages.length, numbered };
}
