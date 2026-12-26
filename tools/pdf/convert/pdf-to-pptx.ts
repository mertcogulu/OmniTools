/**
 * PDF pages as PowerPoint slides: text lines grouped into text boxes where they stand on the page
 * (same size and line spacing, overlapping columns), with their fonts, sizes, bold, italics and
 * the colours they were drawn in, over a picture of the page without its text, over white with
 * the page's pictures, or as pictures of the pages only. Own code.
 */
import { EMU_PER_PT, MAX_SLIDE_EMU, MIN_SLIDE_EMU, type PptxParagraph, type PptxRun, type PptxSlide, type PptxTextBox } from "@/tools/office/pptx-writer";
import { linesOf, median, type LayoutPage, type LayoutRun, type Seg } from "./layout";

export type SlideMode = "look" | "white" | "pictures";

/** Where text was drawn when the page was rendered (points from the top left) and its colour. */
export interface Glyph {
  x: number;
  y: number;
  /** RRGGBB, or "" for a pattern or gradient. */
  color: string;
}
export interface PageInput {
  layout: LayoutPage;
  /** Media key of the page's picture (without its text in "look" mode). */
  background?: string;
  /** Pictures kept as objects ("white" mode): layout image key → media key. */
  pictures?: Map<string, string>;
  /** Text drawn when the page was rendered; absent when it wasn't. */
  glyphs?: Glyph[];
}
export interface SlideStats {
  slides: number;
  textBoxes: number;
  pictures: number;
  /** Pages of another shape than the first, fitted on the slide. */
  fitted: number;
  /** Pages without text, kept as pictures ("white" mode). */
  textless: number;
}
export interface SlidesResult {
  slides: PptxSlide[];
  /** Slide size in EMU. */
  width: number;
  height: number;
  stats: SlideStats;
}

const FAMILIES: [RegExp, string][] = [
  [/times|tnr|liberationserif|nimbusrom|tinos/i, "Times New Roman"],
  [/arial|helvetica|liberationsans|nimbussans|arimo/i, "Arial"],
  [/calibri|carlito/i, "Calibri"],
  [/cambria|caladea/i, "Cambria"],
  [/courier|cousine|liberationmono/i, "Courier New"],
  [/consolas/i, "Consolas"],
  [/georgia/i, "Georgia"],
  [/verdana/i, "Verdana"],
  [/tahoma/i, "Tahoma"],
  [/trebuchet/i, "Trebuchet MS"],
  [/garamond/i, "Garamond"],
  [/segoe\s?ui/i, "Segoe UI"],
  [/century\s?gothic/i, "Century Gothic"],
  [/book\s?antiqua|palatino/i, "Palatino Linotype"],
];

/** A font family PowerPoint can show for a PDF font name ("ABCDEF+SourceSansPro-Bold" → "Source Sans Pro"). */
export function fontFamily(pdfName: string | undefined, mono: boolean | undefined, fallback: string): string {
  const name = (pdfName ?? "").replace(/^[A-Z]{6}\+/, "");
  for (const [re, family] of FAMILIES) if (re.test(name)) return family;
  if (mono) return "Courier New";
  const base = name
    .replace(/[-,_].*$/, "")
    .replace(/(PSMT|PS|MT)$/, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim();
  return /^[A-Za-z][A-Za-z ]{1,40}$/.test(base) ? base : fallback;
}

const hex = (c: string) => /^[0-9A-F]{6}$/.test(c);
const light = (c: string) => {
  const v = parseInt(c, 16);
  return (0.299 * ((v >> 16) & 255) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255)) / 255 > 0.82;
};

/** The colour most of a run's glyphs were drawn in: undefined when none was drawn there. */
function colourOf(r: LayoutRun, buckets: Map<number, Glyph[]>): string | undefined {
  const counts = new Map<string, number>();
  const reach = Math.max(1, r.size * 0.4);
  for (let y = Math.floor(r.y - reach); y <= Math.ceil(r.y + reach); y++) {
    for (const g of buckets.get(y) ?? []) {
      if (Math.abs(g.y - r.y) <= reach && g.x >= r.x - r.size * 0.3 && g.x <= r.x + r.w + r.size * 0.3) counts.set(g.color, (counts.get(g.color) ?? 0) + 1);
    }
  }
  if (!counts.size) return undefined;
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]![0];
}

interface Group {
  segs: Seg[];
  x0: number;
  x1: number;
  lastY: number;
  size: number;
  gap: number;
}

/** Lines of text grouped into boxes: lines below one another, of one size and spacing, that overlap. */
export function groupLines(page: LayoutPage): Seg[][] {
  const segs = linesOf(page).flatMap((l) => l.segs);
  const groups: Group[] = [];
  let active: Group[] = [];
  for (const s of segs) {
    active = active.filter((g) => s.y - g.lastY <= 2.5 * Math.max(g.size, s.size));
    let best: Group | undefined;
    let bestGap = Infinity;
    for (const g of active) {
      const gap = s.y - g.lastY;
      const size = Math.max(g.size, s.size);
      if (gap <= 0.3 * size || gap > 1.9 * size) continue;
      if (Math.abs(g.size - s.size) > 0.25 * size) continue;
      const overlap = Math.min(s.x1, g.x1) - Math.max(s.x0, g.x0);
      if (overlap < 0.5 * Math.min(s.x1 - s.x0, g.x1 - g.x0)) continue;
      if (g.gap && Math.abs(gap - g.gap) > 0.35 * g.gap) continue;
      if (gap < bestGap) {
        best = g;
        bestGap = gap;
      }
    }
    if (best) {
      best.gap = best.gap || bestGap;
      best.segs.push(s);
      best.x0 = Math.min(best.x0, s.x0);
      best.x1 = Math.max(best.x1, s.x1);
      best.lastY = s.y;
    } else {
      const g = { segs: [s], x0: s.x0, x1: s.x1, lastY: s.y, size: s.size, gap: 0 };
      groups.push(g);
      active.push(g);
    }
  }
  return groups.map((g) => g.segs);
}

/** Runs of a line with the same look, spaces added where the gaps are. */
function runsOf(seg: Seg, look: (r: LayoutRun) => Omit<PptxRun, "text"> | null): PptxRun[] {
  const out: PptxRun[] = [];
  let end = -Infinity;
  for (const r of seg.runs) {
    const style = look(r);
    const str = r.str.replace(/\s+/g, " ");
    if (!style || !str) {
      end = Math.max(end, r.x + r.w);
      continue;
    }
    const last = out[out.length - 1];
    const space = last && r.x - end > r.size * 0.18 && !/\s$/.test(last.text) && !/^\s/.test(str) ? " " : "";
    if (last && last.size === style.size && !!last.bold === !!style.bold && !!last.italic === !!style.italic && last.font === style.font && last.color === style.color) last.text += space + str;
    else {
      if (last && space) last.text += space;
      out.push({ text: str, ...style });
    }
    end = Math.max(end, r.x + r.w);
  }
  if (out.length) {
    out[0]!.text = out[0]!.text.replace(/^\s+/, "");
    out[out.length - 1]!.text = out[out.length - 1]!.text.replace(/\s+$/, "");
  }
  return out.filter((r) => r.text);
}

export function pagesToSlides(pages: PageInput[], o: { mode: SlideMode; font: string }): SlidesResult {
  const first = pages[0]?.layout ?? { width: 720, height: 405 };
  // The slide takes the first page's size, within PowerPoint's limits.
  const fit = Math.min(MAX_SLIDE_EMU / (first.width * EMU_PER_PT), MAX_SLIDE_EMU / (first.height * EMU_PER_PT), 1);
  const grow = Math.max(MIN_SLIDE_EMU / (first.width * EMU_PER_PT * fit), MIN_SLIDE_EMU / (first.height * EMU_PER_PT * fit), 1);
  const width = Math.round(first.width * EMU_PER_PT * fit * grow);
  const height = Math.round(first.height * EMU_PER_PT * fit * grow);
  const stats: SlideStats = { slides: pages.length, textBoxes: 0, pictures: 0, fitted: 0, textless: 0 };
  const fits = (l: { width: number; height: number }) => Math.abs(l.width / l.height - width / height) < (width / height) * 0.01;
  // Page pictures are slide backgrounds (they can't be moved by mistake) when every page has the
  // slide's shape; otherwise all are pictures, since some readers mix up the two in one deck.
  const asBackground = pages.every((p) => fits(p.layout));

  const slides = pages.map((page): PptxSlide => {
    const { layout } = page;
    const scale = Math.min(width / (layout.width * EMU_PER_PT), height / (layout.height * EMU_PER_PT));
    const offX = (width - layout.width * EMU_PER_PT * scale) / 2;
    const offY = (height - layout.height * EMU_PER_PT * scale) / 2;
    if (!fits(layout)) stats.fitted++;
    const emu = (pt: number) => pt * EMU_PER_PT * scale;
    const slide: PptxSlide = { shapes: [] };
    const hasText = layout.runs.some((r) => r.str.trim());
    const background = page.background && (o.mode !== "white" || !hasText) ? page.background : undefined;
    if (o.mode === "white" && !hasText && background) stats.textless++;
    if (background) {
      if (asBackground) slide.background = background;
      else slide.shapes.push({ type: "picture", x: offX, y: offY, w: emu(layout.width), h: emu(layout.height), media: background, name: "Page" });
    }
    if (o.mode === "pictures") return slide;

    if (o.mode === "white" && page.pictures) {
      for (const im of layout.images) {
        const media = page.pictures.get(im.key);
        if (!media) continue;
        slide.shapes.push({ type: "picture", x: offX + emu(im.x), y: offY + emu(im.y), w: emu(im.w), h: emu(im.h), media });
        stats.pictures++;
      }
    }

    const buckets = new Map<number, Glyph[]>();
    for (const g of page.glyphs ?? []) {
      const key = Math.round(g.y);
      const list = buckets.get(key);
      if (list) list.push(g);
      else buckets.set(key, [g]);
    }
    const look = (r: LayoutRun): Omit<PptxRun, "text"> | null => {
      let color: string | undefined;
      if (page.glyphs) {
        const c = colourOf(r, buckets);
        if (c === undefined) {
          // Text drawn nowhere is invisible (a scan's text layer), or drawn as shapes (Type 3 fonts,
          // patterns) and so part of the page picture. On white slides only text over a picture
          // (a scan's) is left out; the rest is all there is of it.
          if (o.mode === "look") return null;
          const cx = r.x + r.w / 2;
          if (layout.images.some((im) => cx >= im.x && cx <= im.x + im.w && r.y >= im.y && r.y <= im.y + im.h)) return null;
        }
        color = c && hex(c) ? c : undefined;
        if (color && o.mode === "white" && light(color)) color = undefined;
        if (color === "000000") color = undefined;
      }
      return {
        size: Math.round(r.size * scale * 2) / 2 || 1,
        ...(r.bold ? { bold: true } : {}),
        ...(r.italic ? { italic: true } : {}),
        font: fontFamily(r.font, r.mono, o.font),
        ...(color ? { color } : {}),
      };
    };

    for (const segs of groupLines(layout)) {
      const paragraphs: PptxParagraph[] = [];
      const kept: Seg[] = [];
      for (const s of segs) {
        const runs = runsOf(s, look);
        if (!runs.length) continue;
        paragraphs.push({ runs });
        kept.push(s);
      }
      if (!kept.length) continue;
      const x0 = Math.min(...kept.map((s) => s.x0));
      const x1 = Math.max(...kept.map((s) => s.x1));
      const size = median(kept.map((s) => s.size));
      const gaps = kept.slice(1).map((s, k) => s.y - kept[k]!.y);
      const spacing = gaps.length ? median(gaps) : size * 1.2;
      let align: PptxParagraph["align"] = "l";
      if (kept.length > 1 && Math.max(...kept.map((s) => s.x0)) - x0 > 1.5) {
        if (x1 - Math.min(...kept.map((s) => s.x1)) <= 1.5) align = "r";
        else {
          const centres = kept.map((s) => (s.x0 + s.x1) / 2);
          if (Math.max(...centres) - Math.min(...centres) <= Math.max(2, size * 0.2)) align = "ctr";
        }
      }
      paragraphs.forEach((p, k) => {
        if (align !== "l") p.align = align;
        else if (kept[k]!.x0 - x0 > 1) p.indent = emu(kept[k]!.x0 - x0);
      });
      // The first baseline sits where a line of this spacing puts it below the box's top.
      const top = kept[0]!.y - ((spacing - 1.117 * size) / 2 + 0.905 * size);
      const box: PptxTextBox = {
        type: "text",
        x: offX + emu(x0),
        y: offY + emu(top),
        w: emu(x1 - x0 + (align === "l" ? 2 : 0)),
        h: emu(kept[kept.length - 1]!.y - kept[0]!.y + spacing),
        lineSpacing: Math.round(spacing * scale * 10) / 10,
        paragraphs,
      };
      slide.shapes.push(box);
      stats.textBoxes++;
    }
    return slide;
  });
  return { slides, width, height, stats };
}
