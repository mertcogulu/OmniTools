/**
 * The presentation editor's model: a deck of slides in the shared slide model (the one the PPTX,
 * ODP and PPT readers produce and the PPTX and ODP writers take), and the edits made to it. Every
 * edit returns new objects and leaves the old ones as they were, so the history can keep them.
 */
import type { Presentation } from "../pptx";
import type { PptxBullet, PptxCell, PptxParagraph, PptxPicture, PptxRun, PptxShape, PptxSlide, PptxTable, PptxTextBox } from "../pptx-writer";
import { cellAt, numberLabel } from "../slide-render";
import { escapeHtml, parseXml, type XNode } from "../xml";

export interface EditDeck {
  /** Slide size in EMU. */
  width: number;
  height: number;
  slides: PptxSlide[];
  /** Pictures by key; only ever added to. */
  media: Map<string, Uint8Array>;
  title?: string;
}
export type SlideLayout = "title" | "content" | "blank";
export type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

/** 16:9 at 13.33 × 7.5 inches, PowerPoint's default. */
export const WIDE = { width: 12_192_000, height: 6_858_000 };
const EMU_PT = 12_700;
/** PowerPoint's own insets for text boxes. */
const INSETS: [number, number, number, number] = [91_440, 45_720, 91_440, 45_720];
const BULLET: PptxBullet = { char: "\u2022" };
const BULLET_INDENT = 342_900;
/** The smallest box an edit makes, in EMU (about 0.1 inch). */
export const MIN_BOX = 91_440;

export function deckFrom(p: Presentation): EditDeck {
  return { width: p.width, height: p.height, slides: p.slides, media: p.media, title: p.title };
}

/** Text sizes follow the slide's height, so a 4:3 or portrait deck gets proportionate text. */
const ptFor = (deck: { height: number }, pt: number) => Math.max(8, Math.round((pt * deck.height) / WIDE.height));
const box = (type: "text", x: number, y: number, w: number, h: number, paragraphs: PptxParagraph[], extra: Partial<PptxTextBox> = {}): PptxTextBox => ({
  type,
  x: Math.round(x),
  y: Math.round(y),
  w: Math.round(w),
  h: Math.round(h),
  paragraphs,
  wrap: true,
  insets: INSETS,
  ...extra,
});
const emptyParagraph = (size: number, extra: Partial<PptxParagraph> = {}): PptxParagraph => ({ runs: [], size, ...extra });

/** A new slide: a title with a subtitle, a title with bulleted text, or nothing. Its text boxes start empty. */
export function layoutSlide(deck: { width: number; height: number }, layout: SlideLayout): PptxSlide {
  const { width: W, height: H } = deck;
  if (layout === "blank") return { shapes: [] };
  if (layout === "title")
    return {
      shapes: [
        box("text", W * 0.08, H * 0.25, W * 0.84, H * 0.25, [emptyParagraph(ptFor(deck, 54), { align: "ctr" })], { anchor: "b", title: true }),
        box("text", W * 0.12, H * 0.53, W * 0.76, H * 0.17, [emptyParagraph(ptFor(deck, 24), { align: "ctr" })]),
      ],
    };
  return {
    shapes: [
      box("text", W * 0.06, H * 0.05, W * 0.88, H * 0.16, [emptyParagraph(ptFor(deck, 40))], { anchor: "ctr", title: true }),
      box("text", W * 0.06, H * 0.25, W * 0.88, H * 0.66, [emptyParagraph(ptFor(deck, 24), { bullet: BULLET, indent: BULLET_INDENT, firstLine: -BULLET_INDENT, spaceBefore: 6 })]),
    ],
  };
}

export function newDeck(): EditDeck {
  return { ...WIDE, slides: [layoutSlide(WIDE, "title")], media: new Map() };
}

/** The font most of the deck's text is in: the default for text without one. */
export function mainFont(slides: PptxSlide[]): string {
  const count = new Map<string, number>();
  for (const s of slides)
    for (const sh of s.shapes) {
      const paragraphs = sh.type === "text" ? sh.paragraphs : sh.type === "table" ? sh.rows.flatMap((r) => r.cells.flatMap((c) => c.paragraphs)) : [];
      for (const p of paragraphs) for (const r of p.runs) if (r.font) count.set(r.font, (count.get(r.font) ?? 0) + r.text.length);
    }
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "Calibri";
}

/* ---------- slides ---------- */

export const withSlides = (deck: EditDeck, slides: PptxSlide[]): EditDeck => ({ ...deck, slides });
export const replaceSlide = (deck: EditDeck, i: number, slide: PptxSlide): EditDeck => withSlides(deck, deck.slides.map((s, k) => (k === i ? slide : s)));
export const insertSlide = (deck: EditDeck, at: number, slide: PptxSlide): EditDeck => withSlides(deck, [...deck.slides.slice(0, at), slide, ...deck.slides.slice(at)]);
export const deleteSlide = (deck: EditDeck, i: number): EditDeck => withSlides(deck, deck.slides.filter((_, k) => k !== i));
/** Moves slide `from` so that it ends up at index `to`. */
export function moveSlide(deck: EditDeck, from: number, to: number): EditDeck {
  if (from === to || to < 0 || to >= deck.slides.length) return deck;
  const slides = [...deck.slides];
  const [s] = slides.splice(from, 1);
  slides.splice(to, 0, s!);
  return withSlides(deck, slides);
}
/** A copy of a slide: shapes are copied too, pictures share their media. */
export const copySlide = (s: PptxSlide): PptxSlide => structuredClone(s);

/* ---------- shapes ---------- */

export const replaceShape = (slide: PptxSlide, i: number, shape: PptxShape): PptxSlide => ({ ...slide, shapes: slide.shapes.map((s, k) => (k === i ? shape : s)) });

/** The cell starting at grid column `col` of row `row`, or null. */
export function cellOf(t: PptxTable, row: number, col: number): PptxCell | null {
  const i = cellAt(t, row, col);
  return i < 0 ? null : t.rows[row]!.cells[i]!;
}

/** A table with the cell starting at grid column `col` of row `row` changed. */
export function replaceCell(t: PptxTable, row: number, col: number, f: (c: PptxCell) => PptxCell): PptxTable {
  const i = cellAt(t, row, col);
  if (i < 0) return t;
  const cells = t.rows[row]!.cells.slice();
  cells[i] = f(cells[i]!);
  const rows = t.rows.slice();
  rows[row] = { ...t.rows[row]!, cells };
  return { ...t, rows };
}
export const deleteShape = (slide: PptxSlide, i: number): PptxSlide => ({ ...slide, shapes: slide.shapes.filter((_, k) => k !== i) });
export const addShape = (slide: PptxSlide, shape: PptxShape): PptxSlide => ({ ...slide, shapes: [...slide.shapes, shape] });
/** Moves a shape one step towards the front (+1) or the back (−1). Returns the shape's new index. */
export function restack(slide: PptxSlide, i: number, step: 1 | -1): { slide: PptxSlide; index: number } {
  const j = i + step;
  if (j < 0 || j >= slide.shapes.length) return { slide, index: i };
  const shapes = [...slide.shapes];
  [shapes[i], shapes[j]] = [shapes[j]!, shapes[i]!];
  return { slide: { ...slide, shapes }, index: j };
}

export function moveBy(s: PptxShape, dx: number, dy: number): PptxShape {
  return { ...s, x: Math.round(s.x + dx), y: Math.round(s.y + dy) };
}

/**
 * A shape resized by dragging one of its handles by (dx, dy) EMU. Edges never cross (the box keeps
 * at least MIN_BOX), `keepRatio` keeps the width-to-height ratio from a corner, and a table's
 * columns and rows grow with it. Lines may be flat in one direction.
 */
export function resize(s: PptxShape, handle: Handle, dx: number, dy: number, keepRatio = false): PptxShape {
  const min = (v: number) => (s.type === "line" ? Math.max(0, v) : Math.max(MIN_BOX, v));
  let { x, y, w, h } = s;
  if (handle.includes("e")) w = min(s.w + dx);
  if (handle.includes("w")) {
    w = min(s.w - dx);
    x = s.x + s.w - w;
  }
  if (handle.includes("s")) h = min(s.h + dy);
  if (handle.includes("n")) {
    h = min(s.h - dy);
    y = s.y + s.h - h;
  }
  if (keepRatio && handle.length === 2 && s.w > 0 && s.h > 0) {
    const k = Math.max(w / s.w, h / s.h);
    w = min(s.w * k);
    h = min(s.h * k);
    if (handle.includes("w")) x = s.x + s.w - w;
    if (handle.includes("n")) y = s.y + s.h - h;
  }
  const out = { ...s, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
  if (out.type === "table" && s.type === "table") {
    const kx = out.w / Math.max(1, s.w);
    const ky = out.h / Math.max(1, s.h);
    out.columns = s.columns.map((c) => Math.round(c * kx));
    out.rows = s.rows.map((r) => ({ ...r, height: Math.round(r.height * ky) }));
  }
  return out;
}

export function textBoxAt(deck: EditDeck, cx: number, cy: number): PptxTextBox {
  const w = deck.width * 0.4;
  const h = deck.height * 0.12;
  return box("text", cx - w / 2, cy - h / 2, w, h, [emptyParagraph(ptFor(deck, 20))]);
}
/** A filled rectangle or ellipse with centred text, in the default theme's blue. */
export function shapeAt(deck: EditDeck, geometry: "rect" | "roundRect" | "ellipse", cx: number, cy: number): PptxTextBox {
  const h = deck.height * 0.24;
  const w = geometry === "ellipse" ? h : deck.height * 0.4;
  return box("text", cx - w / 2, cy - h / 2, w, h, [emptyParagraph(ptFor(deck, 18), { align: "ctr" })], {
    geometry,
    fill: "4472C4",
    line: { color: "2F528F", width: 12_700 },
    anchor: "ctr",
  });
}
/** A picture `pxW` × `pxH` pixels, scaled to fit within 60% of the slide and centred on (cx, cy). */
export function pictureAt(deck: EditDeck, media: string, pxW: number, pxH: number, cx: number, cy: number, descr = ""): PptxPicture {
  const k = Math.min((deck.width * 0.6) / pxW, (deck.height * 0.6) / pxH, EMU_PT * 0.75);
  const w = Math.round(pxW * k);
  const h = Math.round(pxH * k);
  return { type: "picture", media, x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w, h, descr };
}
/** A media key the deck doesn't use yet. */
export function freeMediaKey(media: Map<string, Uint8Array>, ext: string): string {
  let n = media.size + 1;
  while (media.has(`ppt/media/edit${n}.${ext}`)) n++;
  return `ppt/media/edit${n}.${ext}`;
}

/* ---------- text ---------- */

export const plainText = (paragraphs: PptxParagraph[]) => paragraphs.map((p) => p.runs.map((r) => r.text).join("")).join("\n");
export const isEmptyText = (s: PptxShape) => s.type === "text" && !plainText(s.paragraphs).trim();
/** Shapes that show nothing (an empty text box without fill or outline) are not saved. */
export function visibleShapes(slide: PptxSlide): PptxSlide {
  const shapes = slide.shapes.filter((s) => !(s.type === "text" && isEmptyText(s) && !s.fill && !s.line));
  return shapes.length === slide.shapes.length ? slide : { ...slide, shapes };
}

/** The text size a box's text mostly has, in points. */
export function boxSize(s: PptxTextBox): number {
  const r = s.paragraphs.flatMap((p) => p.runs)[0];
  return r?.size ?? s.paragraphs[0]?.size ?? 18;
}
const allRuns = (s: PptxTextBox) => s.paragraphs.flatMap((p) => p.runs);
/** Whether every run of the box has a format (false for a box without text). */
export function boxHas(s: PptxTextBox, key: "bold" | "italic" | "underline"): boolean {
  const runs = allRuns(s).filter((r) => r.text);
  return runs.length > 0 && runs.every((r) => r[key]);
}
const mapRuns = (s: PptxTextBox, f: (r: PptxRun) => PptxRun, pf: (p: PptxParagraph) => PptxParagraph = (p) => p): PptxTextBox => ({
  ...s,
  paragraphs: s.paragraphs.map((p) => pf({ ...p, runs: p.runs.map(f) })),
});
/** Turns a format on for all the box's text, or off when all of it has it. */
export function toggleBox(s: PptxTextBox, key: "bold" | "italic" | "underline"): PptxTextBox {
  const on = !boxHas(s, key);
  return mapRuns(s, (r) => ({ ...r, [key]: on || undefined }));
}
/** Text bigger or smaller by a step on PowerPoint's size ladder. */
export function stepSize(s: PptxTextBox, dir: 1 | -1): PptxTextBox {
  const LADDER = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 48, 54, 60, 66, 72, 80, 88, 96];
  const next = (v: number) => (dir > 0 ? (LADDER.find((x) => x > v) ?? Math.round(v * 1.1)) : ([...LADDER].reverse().find((x) => x < v) ?? Math.max(1, Math.round(v * 0.9))));
  return mapRuns(
    s,
    (r) => ({ ...r, size: next(r.size) }),
    (p) => (p.size ? { ...p, size: next(p.size) } : p),
  );
}
export const colorBox = (s: PptxTextBox, color: string): PptxTextBox => mapRuns(s, (r) => ({ ...r, color }));
export const alignBox = (s: PptxTextBox, align: "l" | "ctr" | "r" | "just"): PptxTextBox => ({ ...s, paragraphs: s.paragraphs.map((p) => ({ ...p, align })) });
/** Bullets for every paragraph, or none when all have them. */
export function toggleBullets(s: PptxTextBox, numbered: boolean): PptxTextBox {
  const has = (p: PptxParagraph) => !!p.bullet && ("numbered" in p.bullet) === numbered;
  const off = s.paragraphs.every(has);
  return {
    ...s,
    paragraphs: s.paragraphs.map((p) => {
      if (off) {
        const { bullet: _b, ...rest } = p;
        void _b;
        return { ...rest, indent: undefined, firstLine: undefined };
      }
      return { ...p, bullet: numbered ? { numbered: "arabicPeriod" } : BULLET, indent: BULLET_INDENT * (1 + (p.level ?? 0)), firstLine: -BULLET_INDENT };
    }),
  };
}

/* ---------- editing a text box in the page ---------- */

const fontName = (f: string | undefined, fallback: string) => {
  const name = f ?? fallback;
  return /^[\w -]+$/.test(name) ? `'${name}', sans-serif` : "sans-serif";
};
/** A colour from the file, only as six hex digits. */
const rgb = (c: string) => (/^[0-9a-f]{6}$/i.test(c) ? `#${c}` : "");
const BREAK = "\n";

/**
 * A text box's paragraphs as HTML for editing in place, `scale` pixels per EMU. Paragraphs are
 * <div data-p="i">, runs <span data-r="i:j"> styled as drawn; bullets and numbers are shown from
 * the paragraph's data-bullet attribute.
 */
export function paragraphsToHtml(paragraphs: PptxParagraph[], scale: number, font: string): string {
  const counters: number[] = [];
  const px = (pt: number) => `${Math.round(pt * EMU_PT * scale * 100) / 100}px`;
  return paragraphs
    .map((p, i) => {
      const level = p.level ?? 0;
      let bullet = "";
      // Shown on empty paragraphs too, so the caret sits where the text will start.
      if (p.bullet) {
        if ("char" in p.bullet) bullet = p.bullet.char;
        else {
          counters[level] = (counters[level] ?? (p.bullet.start ?? 1) - 1) + 1;
          counters.length = level + 1;
          bullet = numberLabel(p.bullet.numbered, counters[level]!);
        }
      } else if (!p.bullet) counters.length = Math.min(counters.length, level);
      const size = p.runs[0]?.size ?? p.size ?? 18;
      const style = [
        `text-align:${{ l: "left", ctr: "center", r: "right", just: "justify" }[p.align ?? "l"]}`,
        p.indent ? `padding-left:${px(p.indent / EMU_PT)}` : "",
        p.firstLine ? `text-indent:${px(p.firstLine / EMU_PT)}` : "",
        `font-size:${px(size)}`,
        p.spaceBefore ? `margin-top:${px(p.spaceBefore)}` : "",
      ]
        .filter(Boolean)
        .join(";");
      const runs = p.runs
        .map((r, j) => {
          if (!r.text) return "";
          const rs = [
            `font-size:${px(r.size)}`,
            `font-family:${fontName(r.font, font)}`,
            r.bold ? "font-weight:700" : "",
            r.italic ? "font-style:italic" : "",
            r.underline || r.strike ? `text-decoration:${[r.underline ? "underline" : "", r.strike ? "line-through" : ""].filter(Boolean).join(" ")}` : "",
            r.color && rgb(r.color) ? `color:${rgb(r.color)}` : "",
            r.baseline ? `vertical-align:${r.baseline > 0 ? "super" : "sub"}` : "",
          ]
            .filter(Boolean)
            .join(";");
          return `<span data-r="${i}:${j}" style="${escapeHtml(rs)}">${escapeHtml(r.text).replace(/\n/g, "<br>")}</span>`;
        })
        .join("");
      return `<div data-p="${i}"${bullet ? ` data-bullet="${escapeHtml(bullet)} "` : ""} style="${escapeHtml(style)}">${runs || "<br>"}</div>`;
    })
    .join("");
}

type RunFormat = Partial<Pick<PptxRun, "bold" | "italic" | "underline" | "strike" | "color" | "link" | "baseline" | "size" | "font">>;

function styleFormat(style: string, scale: number): RunFormat {
  const f: RunFormat = {};
  const get = (prop: string) => new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, "i").exec(style)?.[1]?.trim().toLowerCase();
  const weight = get("font-weight");
  if (weight) f.bold = weight === "bold" || weight === "bolder" || Number(weight) >= 600;
  const fstyle = get("font-style");
  if (fstyle) f.italic = fstyle === "italic" || fstyle === "oblique";
  const deco = get("text-decoration") ?? get("text-decoration-line");
  if (deco) {
    f.underline = deco.includes("underline");
    f.strike = deco.includes("line-through");
  }
  const color = get("color");
  if (color) {
    const hex = /^#([0-9a-f]{6})$/.exec(color)?.[1] ?? /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(color)?.slice(1).map((c) => c + c).join("");
    const m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(color);
    const v = hex ?? (m ? m.slice(1, 4).map((n) => Number(n).toString(16).padStart(2, "0")).join("") : undefined);
    if (v) f.color = v.toUpperCase();
  }
  const size = get("font-size");
  const px = size && /^([\d.]+)px$/.exec(size)?.[1];
  if (px && scale > 0) f.size = Math.max(1, Math.round((Number(px) / (EMU_PT * scale)) * 2) / 2);
  const va = get("vertical-align");
  if (va) f.baseline = va === "super" ? 30 : va === "sub" ? -25 : 0;
  return f;
}

/**
 * The paragraphs of an edited text box, read from its HTML: each top-level element is a
 * paragraph, keeping the settings (alignment, bullets, spacing) of the paragraph it started as;
 * each piece of text keeps the run it came from, with what was changed in place (bold, italic,
 * underline, strikethrough, colour, size) on top. Line breaks stay line breaks.
 */
export function htmlToParagraphs(html: string, original: PptxParagraph[], scale: number): PptxParagraph[] {
  const root = parseXml(`<div>${html}</div>`, true);
  const top = root.children.find((c): c is XNode => typeof c !== "string") ?? root;
  const fallbackPara: PptxParagraph = original[0] ?? { runs: [], size: 18 };
  const baseRun = (p: PptxParagraph): PptxRun => ({ ...(p.runs.find((r) => r.text) ?? { text: "", size: p.size ?? 18 }), text: "" });
  const out: PptxParagraph[] = [];

  const paragraph = (node: XNode | string, inherit: PptxParagraph) => {
    const pIndex = typeof node === "string" ? NaN : Number(node.attrs["data-p"]);
    const base = original[pIndex] ?? inherit;
    const runs: PptxRun[] = [];
    const push = (text: string, run: PptxRun) => {
      const last = runs[runs.length - 1];
      const { text: _t, ...props } = run;
      void _t;
      if (last) {
        const { text: _l, ...lastProps } = last;
        void _l;
        if (JSON.stringify(props) === JSON.stringify(lastProps)) {
          last.text += text;
          return;
        }
      }
      runs.push({ ...run, text });
    };
    const runOf = (ref: string | undefined): PptxRun | null => {
      if (!ref) return null;
      const [pi, ri] = ref.split(":").map(Number);
      const from = original[pi!]?.runs[ri!];
      return from ? { ...from, text: "" } : null;
    };
    const walk = (n: XNode | string, run: PptxRun) => {
      if (typeof n === "string") {
        // Browsers keep runs of spaces with no-break spaces.
        if (n) push(n.replace(/\u00a0/g, " "), run);
        return;
      }
      const name = n.name.toLowerCase();
      if (name === "br") {
        push(BREAK, run);
        return;
      }
      let r = runOf(n.attrs["data-r"]) ?? run;
      if (name === "b" || name === "strong") r = { ...r, bold: true };
      else if (name === "i" || name === "em") r = { ...r, italic: true };
      else if (name === "u") r = { ...r, underline: true };
      else if (name === "s" || name === "strike" || name === "del") r = { ...r, strike: true };
      else if (name === "sup") r = { ...r, baseline: 30 };
      else if (name === "sub") r = { ...r, baseline: -25 };
      else if (name === "font" && n.attrs.color) {
        const c = styleFormat(`color:${n.attrs.color}`, scale).color;
        if (c) r = { ...r, color: c };
      }
      if (n.attrs.style) {
        const f = styleFormat(n.attrs.style, scale);
        // A paragraph's own font size is only a fallback for text that has none.
        if (name === "div" || name === "p") delete f.size;
        r = { ...r, ...f };
      }
      for (const k of Object.keys(r) as (keyof PptxRun)[]) if (r[k] === undefined || r[k] === false || (k === "baseline" && r[k] === 0)) delete r[k];
      for (const c of n.children) walk(c, r);
    };
    // Text the browser put beside the runs takes the formatting of the run before it, not of
    // what was changed inside that run.
    let current = baseRun(base);
    const children = typeof node === "string" ? [node] : node.children;
    for (const c of children) {
      walk(c, current);
      if (typeof c !== "string") current = runOf(c.attrs["data-r"]) ?? current;
    }
    // A line break at the end of a paragraph shows nothing: it only keeps an empty one open.
    const last = runs[runs.length - 1];
    if (last?.text.endsWith(BREAK)) {
      last.text = last.text.slice(0, -1);
      if (!last.text) runs.pop();
    }
    const { runs: _r, size: _s, ...props } = base;
    void _r;
    void _s;
    const para: PptxParagraph = { ...props, runs };
    if (!runs.length) para.size = baseRun(base).size;
    out.push(para);
    return base;
  };

  let inherit = fallbackPara;
  let loose: (XNode | string)[] = [];
  const flushLoose = () => {
    if (loose.some((n) => typeof n !== "string" || n.trim())) inherit = paragraph({ name: "div", attrs: {}, children: loose } as XNode, inherit);
    loose = [];
  };
  for (const c of top.children) {
    const block = typeof c !== "string" && ["div", "p", "li", "h1", "h2", "h3", "h4", "h5", "h6"].includes(c.name.toLowerCase());
    if (block) {
      flushLoose();
      inherit = paragraph(c, inherit);
    } else loose.push(c);
  }
  flushLoose();
  return out.length ? out : [{ ...fallbackPara, runs: [], size: baseRun(fallbackPara).size }];
}
