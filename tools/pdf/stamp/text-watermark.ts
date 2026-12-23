/**
 * Add a text watermark to PDF pages (unit-tested). Pure and environment-
 * agnostic; library: pdf-lib 1.17.1 (MIT). The original document is edited in
 * place, so forms, links, bookmarks and metadata are kept.
 *
 * Layout is worked out on the page as it is shown (inside the crop box and
 * after /Rotate), so a diagonal mark runs corner to corner on rotated and
 * cropped pages as well. Text is drawn over the content with a transparency
 * of its own, so it shows on scanned pages, whose opaque images would hide
 * anything drawn underneath.
 */
import { StandardFonts, degrees, type PDFDocument, type PDFFont } from "pdf-lib";
import { ToolError, throwIfAborted } from "@/lib/validation/errors";
import { loadPdf } from "@/tools/pdf/shared/pdf-load";
import { cropBox, hexToRgb, shownSize, toUserSpace, unsupportedChars } from "./page-numbers";

export const WATERMARK_FONTS = { helvetica: StandardFonts.HelveticaBold, times: StandardFonts.TimesRomanBold, courier: StandardFonts.CourierBold } as const;
export type WatermarkFont = keyof typeof WATERMARK_FONTS;

export interface TextWatermarkOptions {
  /** One or more lines. */
  text: string;
  font: WatermarkFont;
  /** Points; null fits a single mark to the page. */
  size: number | null;
  /** Counter-clockwise degrees, as seen on the page. */
  angle: number;
  /** 0–1. */
  opacity: number;
  /** "#rrggbb". */
  color: string;
  layout: "center" | "tile";
  /** 0-based page indices; null for every page. */
  pages: number[] | null;
}

export const DEFAULT_TEXT_WATERMARK: TextWatermarkOptions = { text: "", font: "helvetica", size: null, angle: 45, opacity: 0.25, color: "#d32f2f", layout: "center", pages: null };

export const MAX_WATERMARK_LINES = 4;
const LINE_GAP = 1.2;
/** Share of the page a fitted mark may take in each direction. */
const FIT = 0.8;
/** Cap height of the bold standard fonts, as a share of the size. */
const CAP = 0.72;

export function watermarkLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, MAX_WATERMARK_LINES);
}

/** Width and height of the text block at size 1: widest line, and cap height plus line gaps. */
function blockAtUnitSize(font: PDFFont, lines: string[]) {
  const w = Math.max(...lines.map((l) => font.widthOfTextAtSize(l, 1)));
  const h = CAP + (lines.length - 1) * LINE_GAP;
  return { w, h };
}

/** Size of the axis-aligned box around a w × h block turned by `angle`. */
export function rotatedBounds(w: number, h: number, angle: number) {
  const a = (angle * Math.PI) / 180;
  const c = Math.abs(Math.cos(a));
  const s = Math.abs(Math.sin(a));
  return { width: w * c + h * s, height: w * s + h * c };
}

/** The largest size at which the turned block fits inside `FIT` of the page. */
export function fittedSize(unitW: number, unitH: number, angle: number, page: { width: number; height: number }): number {
  const b = rotatedBounds(unitW, unitH, angle);
  return Math.min((FIT * page.width) / b.width, (FIT * page.height) / b.height);
}

/** Centres of the repeated marks on a shown page: a staggered grid that covers it edge to edge. */
export function tileCentres(page: { width: number; height: number }, cell: { width: number; height: number }): { x: number; y: number }[] {
  const sx = cell.width * 1.5;
  const sy = cell.height * 2.2;
  const out: { x: number; y: number }[] = [];
  for (let row = 0, y = page.height / 2 - Math.ceil(page.height / 2 / sy) * sy; y <= page.height + sy / 2; row++, y += sy) {
    const shift = row % 2 ? sx / 2 : 0;
    for (let x = page.width / 2 - Math.ceil(page.width / 2 / sx) * sx - shift; x <= page.width + sx / 2; x += sx) out.push({ x, y });
  }
  return out;
}

export interface WatermarkResult {
  bytes: Uint8Array;
  pageCount: number;
  marked: number;
}

export async function addTextWatermark(bytes: Uint8Array, o: TextWatermarkOptions, signal?: AbortSignal): Promise<WatermarkResult> {
  const doc = await loadPdf(bytes);
  return watermarkDocument(doc, o, signal);
}

export async function watermarkDocument(doc: PDFDocument, o: TextWatermarkOptions, signal?: AbortSignal): Promise<WatermarkResult> {
  const lines = watermarkLines(o.text);
  if (!lines.length) throw new ToolError("unsupported_output", { detail: "empty text" });
  const font = await doc.embedFont(WATERMARK_FONTS[o.font]);
  const bad = unsupportedChars(font, lines.join(""));
  if (bad.length) throw new ToolError("unsupported_output", { detail: `characters ${bad.join("")}` });
  const pages = doc.getPages();
  const targets = o.pages ?? pages.map((_, i) => i);
  if (!targets.length || targets.some((i) => !Number.isInteger(i) || i < 0 || i >= pages.length)) throw new ToolError("invalid_pages");
  const color = hexToRgb(o.color);
  const opacity = Math.min(1, Math.max(0.05, o.opacity));
  const unit = blockAtUnitSize(font, lines);
  const rad = (o.angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  for (const [n, i] of targets.entries()) {
    if (n % 25 === 0) throwIfAborted(signal);
    const page = pages[i]!;
    const box = cropBox(page);
    const rotation = page.getRotation().angle;
    const shown = shownSize(box, rotation);
    const size = o.size ?? fittedSize(unit.w, unit.h, o.angle, shown) * (o.layout === "tile" ? 0.3 : 1);
    const block = { w: unit.w * size, h: unit.h * size };
    const centres = o.layout === "tile" ? tileCentres(shown, rotatedBounds(block.w, block.h, o.angle)) : [{ x: shown.width / 2, y: shown.height / 2 }];
    for (const c of centres) {
      lines.forEach((line, k) => {
        // Each line is centred on the block's vertical axis; offsets are in the text's own frame.
        const lx = -font.widthOfTextAtSize(line, size) / 2;
        const ly = block.h / 2 - CAP * size - k * LINE_GAP * size;
        const dx = c.x + lx * cos - ly * sin;
        const dy = c.y + lx * sin + ly * cos;
        const p = toUserSpace(box, rotation, dx, dy);
        page.drawText(line, { x: p.x, y: p.y, size, font, color, opacity, rotate: degrees(p.angle + o.angle) });
      });
    }
  }
  throwIfAborted(signal);
  const out = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
  return { bytes: out, pageCount: pages.length, marked: targets.length };
}
