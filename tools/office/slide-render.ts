/**
 * Draws slides of the shared slide model on a canvas: backgrounds, shapes with their outlines,
 * fills and lines, pictures with crops, lines with arrowheads, tables, and text laid out with
 * wrapping, bullets, numbering, indents, spacing and alignment. Layout is separate from drawing
 * (it takes a measuring function), so it can be tested without a canvas.
 */
import type { Presentation } from "./pptx";
import type { PptxLine, PptxParagraph, PptxPicture, PptxShape, PptxSlide, PptxTable, PptxTextBox } from "./pptx-writer";
import { parseOutline, PRESET_SHAPES, type SubPath } from "./shape-geometry";

const EMU_PER_PT = 12_700;

/** A font family with stand-ins that look alike (metric-compatible ones first) and a generic family. */
export function fontStack(name: string | undefined): string {
  const family = (name ?? "").trim();
  const ALIKE: Record<string, string> = {
    calibri: "Carlito",
    "calibri light": "Carlito",
    cambria: "Caladea",
    arial: '"Liberation Sans", Helvetica, Arimo',
    helvetica: '"Liberation Sans", Arial, Arimo',
    "times new roman": '"Liberation Serif", Times, Tinos',
    times: '"Times New Roman", "Liberation Serif", Tinos',
    "courier new": '"Liberation Mono", Courier, Cousine',
    "segoe ui": "system-ui",
    "liberation sans": "Arial, Helvetica, Arimo",
    "liberation serif": '"Times New Roman", Times, Tinos',
    "dejavu sans": "Verdana",
  };
  const generic = /mono|courier|consolas|menlo|lucida console|code/i.test(family) ? "monospace" : /serif|times|georgia|cambria|garamond|palatino|book|minion|caladea|baskerville|didot|bodoni|century schoolbook/i.test(family) && !/sans/i.test(family) ? "serif" : "sans-serif";
  const quoted = family ? `"${family.replace(/["\\]/g, "")}", ` : "";
  const alike = ALIKE[family.toLowerCase()];
  return `${quoted}${alike ? `${alike}, ` : ""}${generic}`;
}

/** The CSS font of a run at a size in pixels. */
export const cssFont = (r: { bold?: boolean; italic?: boolean; font?: string }, px: number, fallback: string) => `${r.italic ? "italic " : ""}${r.bold ? "bold " : ""}${Math.max(0.5, px).toFixed(2)}px ${fontStack(r.font ?? fallback)}`;

const ROMAN: [number, string][] = [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];

/** The label of number `n` in a DrawingML numbering scheme ("arabicPeriod" → "3."). */
export function numberLabel(scheme: string, n: number): string {
  const m = /^(arabic|alphaLc|alphaUc|romanLc|romanUc|circleNumDbPlain|circleNumWdBlackPlain|circleNumWdWhitePlain)(.*)$/.exec(scheme);
  const kind = m?.[1] ?? "arabic";
  const tail = m?.[2] ?? "Period";
  let s: string;
  if (kind.startsWith("alpha")) {
    let k = Math.max(1, n);
    s = "";
    while (k > 0) {
      k--;
      s = String.fromCharCode(97 + (k % 26)) + s;
      k = Math.floor(k / 26);
    }
    if (kind === "alphaUc") s = s.toUpperCase();
  } else if (kind.startsWith("roman")) {
    let k = Math.max(1, Math.min(3999, n));
    s = "";
    for (const [v, r] of ROMAN)
      while (k >= v) {
        s += r;
        k -= v;
      }
    if (kind === "romanUc") s = s.toUpperCase();
  } else if (kind.startsWith("circleNum") && n >= 1 && n <= 20) {
    return String.fromCodePoint((kind === "circleNumWdBlackPlain" ? 0x2776 - 1 : 0x2460 - 1) + n);
  } else s = String(n);
  if (tail === "ParenBoth") return `(${s})`;
  if (tail === "ParenR") return `${s})`;
  if (tail === "Plain") return s;
  if (tail === "Minus") return `- ${s} -`;
  return `${s}.`;
}

export type Measure = (text: string, font: string) => number;

/** A piece of a laid-out line, in pixels from the text area's left edge. */
export interface LaidPiece {
  x: number;
  width: number;
  text: string;
  font: string;
  size: number;
  color: string;
  underline?: boolean;
  strike?: boolean;
  /** Raise in pixels (negative lowers). */
  rise: number;
}
export interface LaidLine {
  /** Baseline, in pixels from the top of the text. */
  baseline: number;
  pieces: LaidPiece[];
}
export interface LaidText {
  lines: LaidLine[];
  height: number;
}

interface LayoutOptions {
  /** Pixels per EMU. */
  scale: number;
  /** Available width in pixels; no wrapping when Infinity. */
  width: number;
  defaultFont: string;
  /** The box's exact line distance in points, for every paragraph. */
  lineSpacing?: number;
}

/** Lays out paragraphs: words wrapped at the width, bullets and numbers hung, lines spaced as asked. */
export function layoutText(paragraphs: PptxParagraph[], measure: Measure, o: LayoutOptions): LaidText {
  const lines: LaidLine[] = [];
  let y = 0;
  const pt = (v: number) => v * EMU_PER_PT * o.scale;
  const counters: { level: number; scheme: string; n: number }[] = [];
  paragraphs.forEach((p, pi) => {
    const level = p.level ?? 0;
    const size = Math.max(1, ...p.runs.map((r) => r.size), p.runs.length ? 0 : p.size ?? 18);
    const sizePx = pt(size);
    if (pi > 0) y += pt(p.spaceBefore ?? 0);
    const left = (p.indent ?? 0) * o.scale;
    const first = left + (p.firstLine ?? 0) * o.scale;
    const lineHeight = o.lineSpacing ? pt(o.lineSpacing) : p.lineSpacingPts ? pt(p.lineSpacingPts) : sizePx * 1.2 * ((p.lineSpacingPct ?? 100) / 100);
    const hasText = p.runs.some((r) => r.text.trim());

    // The bullet's label, numbering counted across the paragraphs of one list.
    let label: LaidPiece | null = null;
    const b = p.bullet;
    while (counters.length && counters[counters.length - 1]!.level > level) counters.pop();
    if (b && hasText) {
      const r0 = p.runs.find((r) => r.text.trim()) ?? p.runs[0]!;
      let text: string;
      let font: string;
      let color = r0.color ?? "000000";
      if ("char" in b) {
        text = b.char;
        font = cssFont({ font: b.font ?? r0.font }, sizePx, o.defaultFont);
        if (b.color) color = b.color;
        if (counters.length && counters[counters.length - 1]!.level === level) counters.pop();
      } else {
        const top = counters[counters.length - 1];
        const n = top && top.level === level && top.scheme === b.numbered ? top.n + 1 : (b.start ?? 1);
        if (top && top.level === level) counters.pop();
        counters.push({ level, scheme: b.numbered, n });
        text = numberLabel(b.numbered, n);
        font = cssFont(r0, sizePx, o.defaultFont);
      }
      label = { x: first, width: measure(text, font), text, font, size: sizePx, color, rise: 0 };
    } else if (!b && hasText && counters.length && counters[counters.length - 1]!.level === level) counters.pop();

    // Words and spaces with their run's look; "\n" breaks the line.
    type Token = { text: string; font: string; size: number; color: string; underline?: boolean; strike?: boolean; rise: number; width: number; space: boolean; brk?: boolean };
    const tokens: Token[] = [];
    for (const r of p.runs) {
      const rs = pt(r.size) * (r.baseline ? 0.7 : 1);
      const font = cssFont(r, rs, o.defaultFont);
      const look = { font, size: rs, color: r.color ?? "000000", underline: r.underline, strike: r.strike, rise: r.baseline ? (r.baseline / 100) * pt(r.size) : 0 };
      for (const part of r.text.split(/(\n)/)) {
        if (part === "\n") {
          tokens.push({ ...look, text: "", width: 0, space: false, brk: true });
          continue;
        }
        for (const t of part.match(/\s+|\S+/g) ?? []) tokens.push({ ...look, text: t, width: measure(t, font), space: /^\s/.test(t) });
      }
    }

    const start = label ? Math.max(left, first + label.width + sizePx * 0.25) : first;
    let line: LaidPiece[] = [];
    let x = start;
    let lineStart = start;
    const flush = () => {
      // Trailing spaces don't count for alignment.
      while (line.length && /^\s+$/.test(line[line.length - 1]!.text)) line.pop();
      const used = line.length ? line[line.length - 1]!.x + line[line.length - 1]!.width : lineStart;
      const room = o.width === Infinity ? 0 : o.width - used;
      const shift = p.align === "ctr" ? room / 2 : p.align === "r" ? room : 0;
      const pieces = shift ? line.map((q) => ({ ...q, x: q.x + shift })) : line;
      if (label && !lines.some((l) => l.pieces.includes(label!))) pieces.unshift(label);
      const tallest = Math.max(sizePx, ...line.map((q) => q.size));
      const height = o.lineSpacing || p.lineSpacingPts ? lineHeight : tallest * 1.2 * ((p.lineSpacingPct ?? 100) / 100);
      lines.push({ baseline: y + height * 0.8, pieces });
      y += height;
      line = [];
      x = left;
      lineStart = left;
    };
    for (const t of tokens) {
      if (t.brk) {
        flush();
        continue;
      }
      if (t.space && x === lineStart && lines.length && line.length === 0) continue;
      if (!t.space && o.width !== Infinity && x + t.width > o.width && line.some((q) => q.text.trim())) flush();
      // A word wider than the whole line is split between characters.
      if (!t.space && o.width !== Infinity && t.width > o.width - x && t.text.length > 1) {
        let rest = t.text;
        while (rest) {
          let n = rest.length;
          while (n > 1 && x + measure(rest.slice(0, n), t.font) > o.width) n--;
          const piece = rest.slice(0, n);
          const w = measure(piece, t.font);
          line.push({ x, width: w, text: piece, font: t.font, size: t.size, color: t.color, underline: t.underline, strike: t.strike, rise: t.rise });
          x += w;
          rest = rest.slice(n);
          if (rest) flush();
        }
        continue;
      }
      line.push({ x, width: t.width, text: t.text, font: t.font, size: t.size, color: t.color, underline: t.underline, strike: t.strike, rise: t.rise });
      x += t.width;
    }
    flush();
    y += pt(p.spaceAfter ?? 0);
  });
  return { lines, height: y };
}

// --- Drawing ---------------------------------------------------------------------------------------

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export type Pictures = Map<string, ImageBitmap | null>;

const hex = (c: string | undefined, fallback = "#000000") => (c && /^[0-9a-f]{6}$/i.test(c) ? `#${c}` : fallback);

/** Decodes the deck's pictures once; ones the browser can't read stay null. */
export async function decodePictures(deck: Presentation, keys: Iterable<string>, cache: Pictures): Promise<void> {
  for (const key of keys) {
    if (cache.has(key)) continue;
    const bytes = deck.media.get(key);
    try {
      cache.set(key, bytes ? await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>])) : null);
    } catch {
      cache.set(key, null);
    }
  }
}

/** The pictures a slide uses. */
export const slidePictures = (slide: PptxSlide) => [...(slide.background ? [slide.background] : []), ...slide.shapes.filter((s): s is PptxPicture => s.type === "picture").map((s) => s.media)];

/** Moves the context so the shape's box is at the origin, rotated and flipped about its centre. */
function place(ctx: Ctx, s: { x: number; y: number; w: number; h: number; rotation?: number; flipH?: boolean; flipV?: boolean }, scale: number, flips = true) {
  const w = s.w * scale;
  const h = s.h * scale;
  ctx.translate(s.x * scale + w / 2, s.y * scale + h / 2);
  if (s.rotation) ctx.rotate((s.rotation * Math.PI) / 180);
  if (flips && (s.flipH || s.flipV)) ctx.scale(s.flipH ? -1 : 1, s.flipV ? -1 : 1);
  ctx.translate(-w / 2, -h / 2);
  return { w, h };
}

function outlinePath(paths: SubPath[], w: number, h: number, pick: (p: SubPath) => boolean): Path2D {
  const path = new Path2D();
  const X = (v: number) => (v / 21600) * w;
  const Y = (v: number) => (v / 21600) * h;
  for (const sp of paths) {
    if (!pick(sp)) continue;
    for (const c of sp.commands) {
      if (c.op === "M") path.moveTo(X(c.x), Y(c.y));
      else if (c.op === "L") path.lineTo(X(c.x), Y(c.y));
      else if (c.op === "C") path.bezierCurveTo(X(c.x1), Y(c.y1), X(c.x2), Y(c.y2), X(c.x), Y(c.y));
      else path.closePath();
    }
  }
  return path;
}

const outlines = new Map<string, SubPath[]>();
/** A shape's outline: its own drawn one, else its preset's (a rectangle for presets not known). */
const outlineOf = (s: PptxTextBox) => {
  const key = s.outline ?? (s.geometry && PRESET_SHAPES[s.geometry] ? PRESET_SHAPES[s.geometry]![1] : PRESET_SHAPES.rect![1]);
  let o = outlines.get(key);
  if (!o) {
    o = parseOutline(key);
    if (outlines.size > 500) outlines.clear();
    outlines.set(key, o);
  }
  return o;
};

function drawText(ctx: Ctx, laid: LaidText, x: number, y: number) {
  ctx.textBaseline = "alphabetic";
  for (const line of laid.lines)
    for (const q of line.pieces) {
      if (!q.text.trim() && !q.underline) continue;
      ctx.font = q.font;
      ctx.fillStyle = hex(q.color);
      const by = y + line.baseline - q.rise;
      ctx.fillText(q.text, x + q.x, by);
      if (q.underline || q.strike) {
        ctx.fillRect(x + q.x, q.underline ? by + q.size * 0.12 : by - q.size * 0.28, q.width, Math.max(1, q.size * 0.06));
      }
    }
}

function textArea(ctx: Ctx, measure: Measure, paragraphs: PptxParagraph[], w: number, h: number, insets: [number, number, number, number], anchor: "t" | "ctr" | "b" | undefined, wrap: boolean, scale: number, font: string, lineSpacing?: number) {
  const [l, t, r, b] = insets.map((v) => v * scale) as [number, number, number, number];
  const width = wrap ? Math.max(1, w - l - r) : Infinity;
  const laid = layoutText(paragraphs, measure, { scale, width, defaultFont: font, ...(lineSpacing ? { lineSpacing } : {}) });
  const room = h - t - b;
  const top = anchor === "ctr" ? t + (room - laid.height) / 2 : anchor === "b" ? h - b - laid.height : t;
  drawText(ctx, laid, l, top);
}

function drawTextBox(ctx: Ctx, s: PptxTextBox, scale: number, measure: Measure, font: string, pics: Pictures) {
  void pics;
  ctx.save();
  const { w, h } = place(ctx, s, scale);
  const paths = outlineOf(s);
  if (s.fill) {
    ctx.fillStyle = hex(s.fill);
    ctx.fill(outlinePath(paths, w, h, (p) => p.fill), "evenodd");
  }
  if (s.line && s.line.width >= 0) {
    ctx.strokeStyle = hex(s.line.color);
    ctx.lineWidth = Math.max(0.75, s.line.width * scale);
    ctx.setLineDash(s.line.dash ? [ctx.lineWidth * 4, ctx.lineWidth * 3] : []);
    ctx.lineJoin = "round";
    ctx.stroke(outlinePath(paths, w, h, (p) => p.stroke));
    ctx.setLineDash([]);
  }
  // Text isn't mirrored with the shape: a vertical flip turns it upside down, as in PowerPoint.
  if (s.flipH || s.flipV) {
    ctx.translate(w / 2, h / 2);
    ctx.scale(s.flipH ? -1 : 1, s.flipV ? -1 : 1);
    if (s.flipV) ctx.rotate(Math.PI);
    ctx.translate(-w / 2, -h / 2);
  }
  if (s.paragraphs.some((p) => p.runs.some((r) => r.text.trim()))) {
    const insets = s.insets ?? [0, 0, 0, 0];
    if (s.vertical) {
      ctx.translate(w, 0);
      ctx.rotate(Math.PI / 2);
      textArea(ctx, measure, s.paragraphs, h, w, insets, s.anchor, s.wrap !== false, scale, font, s.lineSpacing);
    } else textArea(ctx, measure, s.paragraphs, w, h, insets, s.anchor, !!s.wrap, scale, font, s.lineSpacing);
  }
  ctx.restore();
}

function drawPicture(ctx: Ctx, s: PptxPicture, scale: number, pics: Pictures) {
  const img = pics.get(s.media);
  if (!img) return;
  ctx.save();
  const { w, h } = place(ctx, s, scale);
  const [l, t, r, b] = (s.crop ?? [0, 0, 0, 0]).map((v) => Math.max(0, Math.min(0.99, v))) as [number, number, number, number];
  const sw = img.width * Math.max(0.01, 1 - l - r);
  const sh = img.height * Math.max(0.01, 1 - t - b);
  ctx.drawImage(img, img.width * l, img.height * t, sw, sh, 0, 0, w, h);
  ctx.restore();
}

function arrowHead(ctx: Ctx, fx: number, fy: number, tx: number, ty: number, width: number) {
  const len = Math.max(6, width * 4);
  const a = Math.atan2(ty - fy, tx - fx);
  ctx.beginPath();
  ctx.moveTo(tx, ty);
  ctx.lineTo(tx - len * Math.cos(a - 0.45), ty - len * Math.sin(a - 0.45));
  ctx.lineTo(tx - len * Math.cos(a + 0.45), ty - len * Math.sin(a + 0.45));
  ctx.closePath();
  ctx.fill();
}

function drawLine(ctx: Ctx, s: PptxLine, scale: number) {
  ctx.save();
  const { w, h } = place(ctx, s, scale);
  ctx.strokeStyle = ctx.fillStyle = hex(s.color);
  ctx.lineWidth = Math.max(0.75, s.width * scale);
  ctx.lineCap = "round";
  ctx.setLineDash(s.dash ? [ctx.lineWidth * 4, ctx.lineWidth * 3] : []);
  // The flips are in the placement: the line runs from the box's top left to its bottom right.
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(w, h);
  ctx.stroke();
  ctx.setLineDash([]);
  if (s.endArrow) arrowHead(ctx, 0, 0, w, h, ctx.lineWidth);
  if (s.startArrow) arrowHead(ctx, w, h, 0, 0, ctx.lineWidth);
  ctx.restore();
}

/** Table cell insets in EMU: left, top, right, bottom. */
export const CELL_INSETS: [number, number, number, number] = [91440, 45720, 91440, 45720];

/** A table cell placed on the slide, in pixels from the table's top-left corner. */
export interface CellBox {
  row: number;
  col: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Where each cell of a table goes at `scale`; rows grow to fit their text, as in PowerPoint.
 * Rows hold one cell per grid column, as PPTX and ODP do: cells covered by a spanning one are
 * there too, marked `merged`.
 */
export function tableLayout(s: PptxTable, scale: number, measure: Measure, font: string): CellBox[] {
  const cols = s.columns.map((c) => c * scale);
  const xs = cols.reduce<number[]>((a, c) => [...a, a[a.length - 1]! + c], [0]);
  const insets = CELL_INSETS;
  const heights = s.rows.map((row) => {
    let need = row.height * scale;
    row.cells.forEach((cell, c) => {
      if (cell.merged || (cell.rowSpan ?? 1) !== 1 || c >= cols.length) return;
      const span = Math.min(cell.span ?? 1, cols.length - c);
      const width = xs[c + span]! - xs[c]! - (insets[0] + insets[2]) * scale;
      const laid = layoutText(cell.paragraphs, measure, { scale, width: Math.max(1, width), defaultFont: font });
      need = Math.max(need, laid.height + (insets[1] + insets[3]) * scale);
    });
    return need;
  });
  const ys = heights.reduce<number[]>((a, v) => [...a, a[a.length - 1]! + v], [0]);
  const out: CellBox[] = [];
  s.rows.forEach((row, r) => {
    row.cells.forEach((cell, c) => {
      if (cell.merged || c >= cols.length) return;
      const span = Math.min(cell.span ?? 1, cols.length - c);
      const rows = Math.min(cell.rowSpan ?? 1, s.rows.length - r);
      out.push({ row: r, col: c, x: xs[c]!, y: ys[r]!, w: xs[c + span]! - xs[c]!, h: ys[r + rows]! - ys[r]! });
    });
  });
  return out;
}

/** The index of the cell at grid column `col` of row `row`, or -1 when it is covered or missing. */
export function cellAt(s: PptxTable, row: number, col: number): number {
  const cell = s.rows[row]?.cells[col];
  return cell && !cell.merged ? col : -1;
}

function drawTable(ctx: Ctx, s: PptxTable, scale: number, measure: Measure, font: string) {
  ctx.save();
  place(ctx, s, scale, false);
  for (const box of tableLayout(s, scale, measure, font)) {
    const cell = s.rows[box.row]!.cells[cellAt(s, box.row, box.col)]!;
    const { x: x0, y: y0, w: cw, h: ch } = box;
    if (cell.fill) {
      ctx.fillStyle = hex(cell.fill);
      ctx.fillRect(x0, y0, cw, ch);
    }
    if (s.border) {
      ctx.strokeStyle = hex(s.border.color);
      ctx.lineWidth = Math.max(0.75, s.border.width * scale);
      ctx.strokeRect(x0, y0, cw, ch);
    }
    ctx.save();
    ctx.translate(x0, y0);
    ctx.beginPath();
    ctx.rect(0, 0, cw, ch);
    ctx.clip();
    textArea(ctx, measure, cell.paragraphs, cw, ch, CELL_INSETS, cell.anchor, true, scale, font);
    ctx.restore();
  }
  ctx.restore();
}

/** A measure for laying out text outside a drawing, such as for placing a cell editor. */
export function canvasMeasure(ctx: Ctx): Measure {
  return (text, f) => {
    ctx.font = f;
    return ctx.measureText(text).width;
  };
}

/**
 * Draws a slide on a canvas `widthPx` wide (its height follows the slide's shape). Pictures must be
 * decoded first with `decodePictures`.
 */
export function drawSlide(ctx: Ctx, deck: Presentation, slide: PptxSlide, widthPx: number, pics: Pictures, font = "Calibri"): void {
  const scale = widthPx / deck.width;
  const heightPx = deck.height * scale;
  const measure: Measure = (text, f) => {
    ctx.font = f;
    return ctx.measureText(text).width;
  };
  ctx.save();
  ctx.fillStyle = hex(slide.backgroundColor, "#ffffff");
  ctx.fillRect(0, 0, widthPx, heightPx);
  const bg = slide.background ? pics.get(slide.background) : null;
  if (bg) ctx.drawImage(bg, 0, 0, widthPx, heightPx);
  for (const s of slide.shapes) drawShape(ctx, s, scale, measure, font, pics);
  ctx.restore();
}

function drawShape(ctx: Ctx, s: PptxShape, scale: number, measure: Measure, font: string, pics: Pictures) {
  if (s.type === "text") drawTextBox(ctx, s, scale, measure, font, pics);
  else if (s.type === "picture") drawPicture(ctx, s, scale, pics);
  else if (s.type === "line") drawLine(ctx, s, scale);
  else drawTable(ctx, s, scale, measure, font);
}
