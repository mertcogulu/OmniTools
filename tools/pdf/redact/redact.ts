/**
 * Secure PDF redaction (unit-tested; pdf-lib 1.17.1).
 *
 * Covering text with a black rectangle is not redaction: the text stays in
 * the file and can be selected, copied or extracted. Here every page with a
 * redaction box is replaced by an image of the page (rendered by PDF.js in the
 * browser) with the boxes painted solid black, so nothing under them survives.
 * Pages without boxes are copied unchanged.
 *
 * The output is a new document that carries only the pages: bookmarks,
 * attachments, form fields, scripts, document properties and XMP metadata
 * of the original are not copied, because any of them can repeat the
 * redacted text.
 */
import { PDFDocument } from "pdf-lib";
import { ToolError } from "@/lib/validation/errors";
import { loadPdf } from "@/tools/pdf/shared/pdf-load";

/** A box as shares (0–1) of the page as shown (after /Rotate), from the top-left. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type PagePlan =
  | { kind: "keep"; index: number }
  /** The page as an image, already redacted, at the shown page size in points. */
  | { kind: "image"; bytes: Uint8Array; type: "jpeg" | "png"; widthPt: number; heightPt: number };

export async function assembleRedacted(src: Uint8Array, plan: PagePlan[]): Promise<Uint8Array> {
  const source = await loadPdf(src);
  const out = await PDFDocument.create({ updateMetadata: false });
  const keep = plan.flatMap((p) => (p.kind === "keep" ? [p.index] : []));
  if (keep.some((i) => i < 0 || i >= source.getPageCount())) throw new ToolError("invalid_pages");
  const copied = await out.copyPages(source, keep);
  let k = 0;
  for (const p of plan) {
    if (p.kind === "keep") {
      out.addPage(copied[k++]);
      continue;
    }
    const img = p.type === "png" ? await out.embedPng(p.bytes) : await out.embedJpg(p.bytes);
    const page = out.addPage([p.widthPt, p.heightPt]);
    page.drawImage(img, { x: 0, y: 0, width: p.widthPt, height: p.heightPt });
  }
  return out.save({ addDefaultPage: false, updateFieldAppearances: false });
}

/** Clamp a box to the page and drop empty ones. */
export function normalizeBox(b: Box): Box | null {
  const x0 = Math.max(0, Math.min(1, Math.min(b.x, b.x + b.w)));
  const y0 = Math.max(0, Math.min(1, Math.min(b.y, b.y + b.h)));
  const x1 = Math.max(0, Math.min(1, Math.max(b.x, b.x + b.w)));
  const y1 = Math.max(0, Math.min(1, Math.max(b.y, b.y + b.h)));
  return x1 - x0 < 0.002 || y1 - y0 < 0.002 ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** One piece of text on a page and its box (shares of the shown page). */
export interface TextItem extends Box {
  str: string;
  hasEOL?: boolean;
  /** Text running up or down the shown page: a match covers the whole piece. */
  vertical?: boolean;
  /** Where each character starts, as shares of the piece's width (one more entry than characters, 0 to 1). */
  offsets?: number[];
  /** Horizontal padding per side, as a share of the page width. */
  padX?: number;
}

/** Case folding that keeps every character one character long (so positions map back), Turkish i included. */
function fold(ch: string): string {
  if ("İIıi".includes(ch)) return "i";
  const l = ch.toLowerCase();
  return l.length === 1 ? l : ch;
}

/**
 * Boxes covering every occurrence of `query` on a page, also across pieces of
 * text (a name split into "Jane" and " Doe"). The part of a piece that matches
 * is estimated from its share of the characters, then padded slightly.
 */
export function findTextBoxes(items: readonly TextItem[], query: string, opts: { matchCase?: boolean } = {}): Box[] {
  const q = query.trim();
  if (!q) return [];
  const f = (s: string) => (opts.matchCase ? s : Array.from(s, fold).join(""));
  // The page as one string, remembering which item and offset each character came from.
  let text = "";
  const owner: { item: number; offset: number }[] = [];
  items.forEach((it, i) => {
    const chars = Array.from(it.str);
    chars.forEach((ch, o) => {
      text += ch;
      owner.push({ item: i, offset: o });
    });
    if (it.hasEOL) {
      text += "\n";
      owner.push({ item: -1, offset: 0 });
    }
  });
  const hay = Array.from(f(text));
  const needle = Array.from(f(q.replace(/\s+/g, " ")));
  const boxes: Box[] = [];
  const isSpace = (c: string) => /\s/.test(c);
  for (let start = 0; start + needle.length <= hay.length; start++) {
    // Whitespace in the query matches any run of whitespace (or a line break) in the text.
    let i = start;
    let j = 0;
    while (j < needle.length && i < hay.length) {
      if (isSpace(needle[j])) {
        if (!isSpace(hay[i])) break;
        while (i < hay.length && isSpace(hay[i])) i++;
        j++;
      } else if (hay[i] === needle[j]) {
        i++;
        j++;
      } else break;
    }
    if (j < needle.length) continue;
    // Group the matched characters by item.
    const spans = new Map<number, { from: number; to: number }>();
    for (let c = start; c < i; c++) {
      const o = owner[c];
      if (o.item < 0) continue;
      const s = spans.get(o.item);
      if (s) s.to = o.offset + 1;
      else spans.set(o.item, { from: o.offset, to: o.offset + 1 });
    }
    for (const [idx, s] of spans) {
      const it = items[idx];
      if (it.vertical) {
        const b = normalizeBox({ x: it.x - 0.004, y: it.y - 0.004, w: it.w + 0.008, h: it.h + 0.008 });
        if (b) boxes.push(b);
        continue;
      }
      const n = Array.from(it.str).length || 1;
      const at = (k: number) => (it.offsets && it.offsets.length === n + 1 ? it.offsets[k] : k / n);
      const padX = it.padX ?? Math.min(0.004, it.w / n / 4);
      const padY = it.h * 0.15;
      const x0 = it.x + it.w * at(s.from);
      const x1 = it.x + it.w * at(s.to);
      const b = normalizeBox({ x: x0 - padX, y: it.y - padY, w: x1 - x0 + 2 * padX, h: it.h + 2 * padY });
      if (b) boxes.push(b);
    }
    start = i - 1;
  }
  return boxes;
}
