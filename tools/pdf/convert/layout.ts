/**
 * PDF layout reconstruction (pure, unit-tested): turns the positioned text pieces and images of
 * each page into a reading-order document model of headings, paragraphs, lists, simple tables
 * and pictures, for PDF to Word, HTML and EPUB.
 *
 * PDFs store drawing instructions, not paragraphs, so this works from geometry: pieces on one
 * baseline become lines, lines are ordered column by column, paragraphs break on larger gaps,
 * indents, size changes and short last lines, headings are larger (or whole-bold short) lines,
 * lists start with bullets or numbers, and lines repeated at the same place on most pages
 * (running headers, footers, page numbers) are dropped. Line-end hyphens are joined back.
 */
import type { Block, Paragraph, Run } from "@/tools/office/docx";

/** A piece of text: left edge and baseline in points from the shown page's top left. */
export interface LayoutRun {
  str: string;
  x: number;
  y: number;
  /** Advance width in points. */
  w: number;
  /** Font size in points. */
  size: number;
  bold?: boolean;
  italic?: boolean;
  mono?: boolean;
  /** The PDF font's name (BaseFont), when known. */
  font?: string;
}
/** A picture's box in points from the shown page's top left. */
export interface LayoutImage {
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface LayoutPage {
  width: number;
  height: number;
  runs: LayoutRun[];
  images: LayoutImage[];
  /** Small filled shapes (possible list bullets), boxes in points from the top left. */
  marks?: { x: number; y: number; w: number; h: number }[];
}
export interface LayoutPicture {
  /** Path the caller stores the picture's bytes at (PNG). */
  path: string;
  page: number;
  key: string;
  widthPt: number;
  heightPt: number;
}
export interface LayoutStats {
  pages: number;
  paragraphs: number;
  headings: number;
  listItems: number;
  tables: number;
  pictures: number;
  /** Repeated header, footer and page-number lines left out. */
  removedLines: number;
  /** Pages without any text (blank pages, scans and photos of text without a text layer). */
  textlessPages: number;
}
export interface LayoutResult {
  blocks: Block[];
  pictures: LayoutPicture[];
  stats: LayoutStats;
}
export interface LayoutOptions {
  /** Keep pictures. */
  images: boolean;
  /** Drop running headers, footers and page numbers. */
  dropRepeated: boolean;
}

export interface Seg {
  x0: number;
  x1: number;
  y: number;
  size: number;
  runs: LayoutRun[];
  text: string;
}
export interface Line {
  x0: number;
  x1: number;
  y: number;
  size: number;
  segs: Seg[];
  text: string;
  bold: boolean;
}
type Item = { kind: "line"; line: Line } | { kind: "image"; image: LayoutImage; y: number };

const CJK = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/;
const BULLET = /^([\u2022\u25e6\u25aa\u25ab\u2023\u2043\u25cf\u25cb\u25a0\u25a1\u2013\u2014\u00b7\u2219*\u27a2\u2794\u25ba\u25b8\u2192\uf0b7\uf0a7-])\s+/;
const LETTER = /[A-Za-z\u00c0-\u024f\u0370-\u03ff\u0400-\u04ff\u0590-\u06ff\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/;
const NUMBERED = /^(\(?(\d{1,3}|[a-zA-Z]|[ivxlcIVXLC]{1,6})[.)])\s+/;
export const median = (v: number[]) => {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};

/** Joins the pieces of one baseline, adding a space where the gap is wider than a narrow space. */
function joinRuns(runs: LayoutRun[]): string {
  let text = "";
  let end = -Infinity;
  for (const r of runs) {
    if (text && r.x - end > r.size * 0.18 && !/\s$/.test(text) && !/^\s/.test(r.str)) text += " ";
    text += r.str;
    end = Math.max(end, r.x + r.w);
  }
  return text.replace(/\s+/g, " ");
}

/** Pieces on one baseline, split where a gap is wide enough to be a column or a table gap. */
export function linesOf(page: LayoutPage): Line[] {
  const runs = page.runs.filter((r) => r.str && r.size > 0 && Number.isFinite(r.x) && Number.isFinite(r.y)).sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: LayoutRun[][] = [];
  for (const r of runs) {
    // Rows are in baseline order, so only the last few can take this piece (a raised superscript
    // stays on its line).
    let row: LayoutRun[] | undefined;
    for (let i = rows.length - 1; i >= 0; i--) {
      const head = rows[i]![0]!;
      if (Math.abs(head.y - r.y) < Math.max(head.size, r.size) * 0.45) {
        row = rows[i];
        break;
      }
      if (r.y - head.y > Math.max(head.size, r.size) * 3) break;
    }
    if (row) row.push(r);
    else rows.push([r]);
  }
  const lines: Line[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    const segs: Seg[] = [];
    let cur: LayoutRun[] = [];
    let end = -Infinity;
    for (const r of row) {
      // Spaces come from the gaps; PDF.js's own space pieces can span a whole column gap.
      if (!r.str.trim()) continue;
      const size = Math.max(r.size, cur[0]?.size ?? 0);
      if (cur.length && r.x - end > size * 1.6) {
        segs.push(seg(cur));
        cur = [];
      }
      cur.push(r);
      end = Math.max(end, r.x + r.w);
    }
    if (cur.length) segs.push(seg(cur));
    const kept = segs.filter((s) => s.text.trim());
    if (kept.length) lines.push(lineOf(kept));
  }
  return lines;
}

function lineOf(segs: Seg[]): Line {
  const textRuns = segs.flatMap((s) => s.runs).filter((r) => r.str.trim());
  const chars = textRuns.reduce((n, r) => n + r.str.trim().length, 0) || 1;
  return {
    x0: segs[0]!.x0,
    x1: segs[segs.length - 1]!.x1,
    y: median(segs.map((s) => s.y)),
    size: segs.reduce((m, s) => Math.max(m, s.size), 0),
    segs,
    text: segs.map((s) => s.text).join(" "),
    bold: textRuns.filter((r) => r.bold).reduce((n, r) => n + r.str.trim().length, 0) / chars > 0.8,
  };
}

export function seg(runs: LayoutRun[]): Seg {
  const text = joinRuns(runs).trim();
  // The line's size is that of most of its characters, so a small footnote mark doesn't count.
  const bySize = new Map<number, number>();
  for (const r of runs) bySize.set(Math.round(r.size * 2) / 2, (bySize.get(Math.round(r.size * 2) / 2) ?? 0) + r.str.length);
  const size = [...bySize.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]![0];
  return { x0: runs[0]!.x, x1: Math.max(...runs.map((r) => r.x + r.w)), y: median(runs.filter((r) => Math.abs(r.size - size) < 0.6).map((r) => r.y)) || runs[0]!.y, size, runs, text };
}

const normal = (s: string) =>
  s
    .toLowerCase()
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ")
    .trim();
const PAGE_NUMBER = /^(page\s*|sayfa\s*|стр\.?\s*|seite\s*|p\.\s*)?[-–—(]?\s*#\s*[-–—)]?(\s*(of|\/|из|von)\s*#)?$/i;

/** Header and footer lines: the top or bottom band, repeated on most pages, or a page number. */
export function repeatedLines(pages: { page: LayoutPage; lines: Line[] }[]): Set<Line> {
  const out = new Set<Line>();
  const counts = new Map<string, number>();
  const band = (p: LayoutPage, l: Line) => l.y < p.height * 0.1 || l.y > p.height * 0.9;
  const key = (p: LayoutPage, l: Line) => `${l.y < p.height / 2 ? "t" : "b"}|${normal(l.text)}`;
  for (const { page, lines } of pages) {
    for (const k of new Set(lines.filter((l) => band(page, l)).map((l) => key(page, l)))) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const need = Math.max(2, Math.ceil(pages.length * 0.5));
  for (const { page, lines } of pages) {
    for (const l of lines) {
      if (!band(page, l)) continue;
      // Only the outermost few lines of a band can be running heads.
      const n = normal(l.text);
      if ((pages.length >= 2 && (counts.get(key(page, l)) ?? 0) >= need) || PAGE_NUMBER.test(n)) out.add(l);
    }
  }
  return out;
}

/** Splits a page's lines into columns where a gutter runs down the page. */
function readingOrder(input: Line[], width: number): Line[][] {
  let lines = input;
  if (lines.length < 8) return [lines];
  const segs = lines.flatMap((l) => l.segs);
  const left = Math.min(...segs.map((s) => s.x0));
  const right = Math.max(...segs.map((s) => s.x1));
  const span = right - left;
  if (span < width * 0.3) return [lines];
  // Coverage of each point across the text width, in 1 pt steps.
  const n = Math.ceil(span);
  const cover = new Int32Array(n + 1);
  for (const s of segs) for (let x = Math.max(0, Math.floor(s.x0 - left)); x <= Math.min(n, Math.ceil(s.x1 - left)); x++) cover[x]!++;
  const body = median(lines.map((l) => l.size));
  let best: { at: number; crossing: number } | null = null;
  for (let x = Math.floor(n * 0.25); x <= Math.ceil(n * 0.75); x++) {
    if (best === null || cover[x]! < best.crossing) best = { at: x, crossing: cover[x]! };
  }
  if (!best) return [lines];
  // The gutter: a run of low coverage at least a font size wide.
  let a = best.at;
  let b = best.at;
  while (a > 0 && cover[a - 1]! <= best.crossing) a--;
  while (b < n && cover[b + 1]! <= best.crossing) b++;
  if (b - a < body * 0.8) return [lines];
  const gx = left + (a + b) / 2;
  // Lines on one baseline across the gutter are two lines, one per column.
  const crosses = (l: Line) => l.segs.some((sg) => sg.x0 < gx - body * 0.5 && sg.x1 > gx + body * 0.5);
  const split: Line[] = [];
  for (const l of lines) {
    if (crosses(l)) {
      split.push(l);
      continue;
    }
    const ls = l.segs.filter((sg) => (sg.x0 + sg.x1) / 2 < gx);
    const rs = l.segs.filter((sg) => (sg.x0 + sg.x1) / 2 >= gx);
    if (ls.length) split.push(ls.length === l.segs.length ? l : lineOf(ls));
    if (rs.length) split.push(rs.length === l.segs.length ? l : lineOf(rs));
  }
  lines = split;
  const leftSide = lines.filter((l) => !crosses(l) && l.x1 <= gx);
  const rightSide = lines.filter((l) => !crosses(l) && l.x0 >= gx);
  if (leftSide.length < 4 || rightSide.length < 4) return [lines];
  // Text columns are mostly full lines; table columns are short cells.
  const full = (side: Line[], w: number) => median(side.map((l) => l.x1 - l.x0)) >= w * 0.55;
  if (!full(leftSide, gx - left) || !full(rightSide, right - gx)) return [lines];
  // Lines crossing the gutter (titles, full-width text) cut the page into bands. A band with
  // text on both sides is read column by column; any other band is ordinary full-width text.
  const out: Line[][] = [];
  let wide: Line[] = [];
  let band: Line[] = [];
  const flush = () => {
    const l = band.filter((x) => (x.x0 + x.x1) / 2 < gx);
    const r = band.filter((x) => (x.x0 + x.x1) / 2 >= gx);
    // The columns span only as far down as the right one; left lines above or below it are
    // full-width text that happens not to cross the gutter (short lines, list items, tables).
    const top = r.length ? Math.min(...r.map((x) => x.y - x.size)) : 0;
    const bottom = r.length ? Math.max(...r.map((x) => x.y)) : 0;
    const before = l.filter((x) => x.y < top);
    const after = l.filter((x) => x.y - x.size > bottom + body);
    const mid = l.filter((x) => !before.includes(x) && !after.includes(x));
    if (mid.length >= 2 && r.length >= 2) {
      wide.push(...before);
      if (wide.length) out.push(wide);
      out.push(mid.sort((p, q) => p.y - q.y), r.sort((p, q) => p.y - q.y));
      wide = [...after];
    } else wide.push(...band);
    band = [];
  };
  for (const l of [...lines].sort((p, q) => p.y - q.y)) {
    if (crosses(l)) {
      flush();
      wide.push(l);
    } else band.push(l);
  }
  flush();
  if (wide.length) out.push(wide);
  return out.map((c) => c.sort((p, q) => p.y - q.y)).filter((c) => c.length);
}

const endsSentence = (s: string) => /[.!?:;。！？…»"”')\]]$/.test(s.trim());
const startsLower = (s: string) => /^[a-zà-ÿğışçöüа-яё]/.test(s);

interface Para {
  lines: Line[];
  list?: { ordered: boolean; marker: string };
  table?: Line[];
  image?: LayoutImage;
  page: number;
  left: number;
  right: number;
}

/** Whether consecutive multi-part lines line up as a table: their parts start at shared columns. */
function tableColumns(rows: Line[], body: number): number[] | null {
  if (rows.length < 2) return null;
  const starts: number[] = [];
  for (const r of rows) for (const s of r.segs) starts.push(s.x0);
  starts.sort((a, b) => a - b);
  const cols: number[] = [];
  for (const x of starts) if (!cols.length || x - cols[cols.length - 1]! > body * 1.2) cols.push(x);
  if (cols.length < 2 || cols.length > 12) return null;
  const col = (x: number) => cols.reduce((best, c, i) => (Math.abs(c - x) < Math.abs(cols[best]! - x) ? i : best), 0);
  // Every part sits on a column start, each row uses distinct columns and most rows fill most columns.
  let filled = 0;
  for (const r of rows) {
    const used = r.segs.map((s) => col(s.x0));
    if (new Set(used).size !== used.length) return null;
    if (r.segs.some((s) => Math.abs(cols[col(s.x0)]! - s.x0) > body * 1.5)) return null;
    filled += used.length;
  }
  return filled / (rows.length * cols.length) >= 0.6 ? cols : null;
}

function runsOf(lines: Line[], joinHyphen = true): Run[] {
  const out: Run[] = [];
  const push = (text: string, r: { bold?: boolean; italic?: boolean; mono?: boolean; sup?: boolean }) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && !!last.bold === !!r.bold && !!last.italic === !!r.italic && !!last.mono === !!r.mono && !!last.sup === !!r.sup) last.text += text;
    else out.push({ text, ...(r.bold ? { bold: true } : {}), ...(r.italic ? { italic: true } : {}), ...(r.mono ? { mono: true } : {}), ...(r.sup ? { sup: true } : {}) });
  };
  lines.forEach((line, li) => {
    const runs = line.segs.flatMap((s, si) => (si ? [{ ...s.runs[0]!, str: " ", w: 0 }, ...s.runs] : s.runs));
    let end = -Infinity;
    let text = "";
    runs.forEach((r, ri) => {
      // The space for a gap belongs to the text before it.
      if (ri && r.x - end > r.size * 0.18 && !/\s$/.test(text) && !/^\s/.test(r.str) && out.length) {
        out[out.length - 1]!.text += " ";
        text += " ";
      }
      end = Math.max(end, r.x + r.w);
      // A smaller piece raised above the baseline is a superscript (footnote marks, exponents).
      const sup = r.size < line.size * 0.8 && line.y - r.y > line.size * 0.2 && r.str.trim().length <= 4;
      text += r.str;
      push(r.str.replace(/\s+/g, " "), { bold: r.bold, italic: r.italic, mono: r.mono, sup });
    });
    if (li < lines.length - 1) {
      const last = out[out.length - 1];
      if (!last) return;
      last.text = last.text.replace(/\s+$/, "");
      const next = lines[li + 1]!.text;
      const hy = /[a-zà-ÿğışçöüа-яё]-$/i.test(last.text) && startsLower(next);
      if (hy && joinHyphen) last.text = last.text.slice(0, -1);
      else if (!(CJK.test(last.text.slice(-1)) && CJK.test(next[0] ?? ""))) last.text += " ";
    }
  });
  if (out.length) {
    out[0]!.text = out[0]!.text.replace(/^\s+/, "");
    out[out.length - 1]!.text = out[out.length - 1]!.text.replace(/\s+$/, "");
  }
  return out.filter((r) => r.text);
}

function stripMarker(runs: Run[], marker: string): Run[] {
  const out = runs.map((r) => ({ ...r }));
  let left = marker.length;
  while (left > 0 && out.length) {
    const r = out[0]!;
    const take = Math.min(left, r.text.length);
    r.text = r.text.slice(take);
    left -= take;
    if (!r.text) out.shift();
  }
  if (out[0]) out[0].text = out[0].text.replace(/^\s+/, "");
  return out.filter((r) => r.text);
}

/** The document model of a PDF's pages. */
export function analyzeLayout(pages: LayoutPage[], o: LayoutOptions): LayoutResult {
  const stats: LayoutStats = { pages: pages.length, paragraphs: 0, headings: 0, listItems: 0, tables: 0, pictures: 0, removedLines: 0, textlessPages: 0 };
  const perPage = pages.map((page) => ({ page, lines: linesOf(page) }));
  const drop = o.dropRepeated ? repeatedLines(perPage) : new Set<Line>();
  stats.removedLines = drop.size;

  // Body text size: the size of most characters.
  const sizeChars = new Map<number, number>();
  for (const { lines } of perPage) for (const l of lines) for (const s of l.segs) sizeChars.set(Math.round(s.size * 2) / 2, (sizeChars.get(Math.round(s.size * 2) / 2) ?? 0) + s.text.length);
  const body = [...sizeChars.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 11;
  // Usual distance between baselines of body text.
  const gaps: number[] = [];
  for (const { lines } of perPage) {
    const sorted = lines.filter((l) => Math.abs(l.size - body) < 0.6).sort((a, b) => a.y - b.y);
    for (let i = 1; i < sorted.length; i++) {
      const g = sorted[i]!.y - sorted[i - 1]!.y;
      if (g > body * 0.8 && g < body * 2.5) gaps.push(g);
    }
  }
  const leading = median(gaps) || body * 1.2;

  const paras: Para[] = [];
  perPage.forEach(({ page, lines }, pageIndex) => {
    if (!lines.length) stats.textlessPages++;
    const kept = lines.filter((l) => !drop.has(l));
    const pics = o.images ? page.images.filter((im) => im.w >= 16 && im.h >= 16) : [];
    // A picture covering the page under real text is a background or a scan under its text layer.
    const shown = kept.length ? pics.filter((im) => im.w * im.h < page.width * page.height * 0.8) : pics;
    if (!kept.length && !shown.length) return;
    const columns = readingOrder(kept, page.width);
    const used = new Set<LayoutImage>();
    // Each picture goes to the column that holds its centre, nearest to it vertically.
    const home = new Map<LayoutImage, Line[]>();
    for (const im of shown) {
      const cx = im.x + im.w / 2;
      const cy = im.y + im.h / 2;
      let best: { col: Line[]; d: number } | null = null;
      for (const col of columns) {
        if (!col.length) continue;
        const l = Math.min(...col.map((x) => x.x0)) - body;
        const r = Math.max(...col.map((x) => x.x1)) + body;
        const top = Math.min(...col.map((x) => x.y - x.size));
        const bottom = Math.max(...col.map((x) => x.y));
        const dx = cx < l ? l - cx : cx > r ? cx - r : 0;
        const dy = cy < top ? top - cy : cy > bottom ? cy - bottom : 0;
        const d = dx * 4 + dy;
        if (!best || d < best.d) best = { col, d };
      }
      if (best) home.set(im, best.col);
    }
    for (const col of columns) {
      if (!col.length) continue;
      const colLeft = Math.min(...col.map((l) => l.x0));
      const colRight = Math.max(...col.map((l) => l.x1));
      // Pictures sitting in this column, by their top.
      const items: Item[] = col.map((line) => ({ kind: "line" as const, line }));
      for (const im of shown) {
        if (used.has(im) || home.get(im) !== col) continue;
        used.add(im);
        items.push({ kind: "image", image: im, y: im.y });
      }
      items.sort((a, b) => (a.kind === "line" ? a.line.y - a.line.size : a.y) - (b.kind === "line" ? b.line.y - b.line.size : b.y));
      let cur: Para | null = null;
      let prev: Line | null = null;
      const close = () => {
        if (cur) paras.push(cur);
        cur = null;
      };
      for (const it of items) {
        if (it.kind === "image") {
          close();
          paras.push({ lines: [], image: it.image, page: pageIndex, left: colLeft, right: colRight });
          prev = null;
          continue;
        }
        const line = it.line;
        // A bullet drawn as a small shape just left of the line, at its x-height.
        const drawnBullet = (page.marks ?? []).some((m) => m.x + m.w <= line.x0 - line.size * 0.1 && m.x + m.w >= line.x0 - line.size * 3 && m.y + m.h / 2 <= line.y && m.y + m.h / 2 >= line.y - line.size * 0.9 && m.h <= line.size * 0.7);
        const listMatch = BULLET.exec(line.text) ?? (NUMBERED.exec(line.text) && line.text.length > 3 ? NUMBERED.exec(line.text) : null) ?? (drawnBullet ? (["", ""] as unknown as RegExpExecArray) : null);
        const multi = line.segs.length >= 2;
        let start = !cur || !prev;
        if (!start && cur && prev) {
          const gap = line.y - prev.y;
          const sizeChange = Math.abs(line.size - prev.size) > Math.max(prev.size, line.size) * 0.12;
          const boldChange = line.bold !== prev.bold && !multi && (line.text.length < 90 || prev.text.length < 90);
          const indented = line.x0 > cur.left + body * 1.2 && !cur.list;
          const outdented = cur.list ? line.x0 < cur.left - body * 0.5 : false;
          const shortPrev = prev.x1 < colRight - Math.max(body * 4, (colRight - colLeft) * 0.15) && endsSentence(prev.text);
          const tableNow = !!cur.table !== multi;
          start = gap > leading * 1.45 || gap < 0 || sizeChange || boldChange || indented || outdented || shortPrev || !!listMatch || tableNow;
        }
        if (start) {
          close();
          cur = { lines: [line], page: pageIndex, left: line.x0, right: line.x1, ...(listMatch ? { list: { ordered: !drawnBullet && !BULLET.test(line.text), marker: listMatch[1] ?? "" } } : {}), ...(multi ? { table: [line] } : {}) };
          if (listMatch && !drawnBullet) cur.left = line.x0 + body; // continuation lines hang under the text
        } else if (cur) {
          cur.lines.push(line);
          if (cur.table) cur.table.push(line);
          cur.right = Math.max(cur.right, line.x1);
          if (!cur.list) cur.left = Math.min(cur.left, line.x0);
        }
        prev = line;
      }
      close();
    }
    // Pictures outside every column (margins), at the end of the page.
    for (const im of shown) if (!used.has(im)) paras.push({ lines: [], image: im, page: pageIndex, left: 0, right: page.width });
  });

  // A paragraph cut by a page or column break continues when it didn't end a sentence.
  const merged: Para[] = [];
  for (const p of paras) {
    const last = merged[merged.length - 1];
    if (last && !last.image && !p.image && !last.table && !p.table && !p.list && last.lines.length && p.lines.length) {
      const a = last.lines[last.lines.length - 1]!;
      const b = p.lines[0]!;
      const brokenAcross = (last.page !== p.page || last.left > p.right || p.left > last.right) && !endsSentence(a.text) && Math.abs(a.size - b.size) < 0.6 && a.bold === b.bold && (startsLower(b.text) || /[,\-–]$/.test(a.text));
      if (brokenAcross) {
        last.lines.push(...p.lines);
        continue;
      }
    }
    merged.push(p);
  }

  // Heading levels: distinct sizes larger than body text, largest first.
  const isHeadingSize = (p: Para) => !p.image && !p.table && p.lines.length <= 3 && p.lines[0]!.size >= body * 1.15 && p.lines.map((l) => l.text).join(" ").length <= 200;
  const headingSizes = [...new Set(merged.filter(isHeadingSize).map((p) => Math.round(p.lines[0]!.size)))].sort((a, b) => b - a).slice(0, 5);
  const boldLevel = Math.min(6, headingSizes.length + 1);

  // Each page's text area, from its body-size lines.
  const textArea = new Map<number, [number, number]>();
  perPage.forEach(({ lines }, i) => {
    const bodyLines = lines.filter((l) => !drop.has(l) && Math.abs(l.size - body) < 1);
    if (bodyLines.length) textArea.set(i, [Math.min(...bodyLines.map((l) => l.x0)), Math.max(...bodyLines.map((l) => l.x1))]);
  });
  const blocks: Block[] = [];
  const pictures: LayoutPicture[] = [];
  let listCount = 0;
  let listBase = 0;
  for (const p of merged) {
    if (p.image) {
      const path = `media/p${p.page + 1}-${pictures.length + 1}.png`;
      pictures.push({ path, page: p.page, key: p.image.key, widthPt: p.image.w, heightPt: p.image.h });
      blocks.push({ type: "p", heading: 0, align: "center", runs: [{ text: "", image: { path, alt: "" } }] });
      stats.pictures++;
      continue;
    }
    if (p.table) {
      const cols = tableColumns(p.table, body);
      if (cols) {
        const col = (x: number) => cols.reduce((best, c, i) => (Math.abs(c - x) < Math.abs(cols[best]! - x) ? i : best), 0);
        blocks.push({
          type: "table",
          rows: p.table.map((line) => {
            const cells: { blocks: Block[]; span: number }[] = cols.map(() => ({ blocks: [{ type: "p", heading: 0, runs: [] } as Paragraph], span: 1 }));
            for (const s of line.segs) (cells[col(s.x0)]!.blocks[0] as Paragraph).runs = runsOf([{ ...line, segs: [s], text: s.text }]);
            return { cells };
          }),
        });
        stats.tables++;
        continue;
      }
      // Not a table after all: each line becomes its own paragraph.
      for (const line of p.lines) {
        blocks.push({ type: "p", heading: 0, runs: runsOf([line]) });
        stats.paragraphs++;
      }
      continue;
    }
    let runs = runsOf(p.lines);
    if (!runs.length) continue;
    const size = p.lines[0]!.size;
    const text = runs.map((r) => r.text).join("");
    let heading = 0;
    if (isHeadingSize(p)) heading = headingSizes.indexOf(Math.round(size)) + 1 || boldLevel;
    else if (p.lines.length === 1 && p.lines[0]!.bold && text.length <= 80 && !/[.,;:]$/.test(text) && !p.list && LETTER.test(text)) heading = boldLevel;
    if (heading) {
      // Headings carry their own weight.
      runs = runs.map((r) => {
        const c = { ...r };
        delete c.bold;
        return c;
      });
      stats.headings++;
    }
    const para: Paragraph = { type: "p", heading, runs };
    if (p.list && !heading) {
      para.runs = stripMarker(runs, p.list.marker);
      const prevBlock = blocks[blocks.length - 1];
      const continues = prevBlock?.type === "p" && !!prevBlock.list;
      if (!continues) listBase = p.lines[0]!.x0;
      const level = Math.max(0, Math.min(3, Math.round((p.lines[0]!.x0 - listBase) / (body * 1.5))));
      if (!(continues && prevBlock.type === "p" && prevBlock.list && (prevBlock.list.ordered === p.list.ordered || prevBlock.list.level !== level))) listCount++;
      para.list = { ordered: p.list.ordered, level, numId: `pdf${listCount}` };
      stats.listItems++;
    } else if (!heading) stats.paragraphs++;
    // Centred lines: both margins wide and about equal.
    // Centred: every line's middle on the text area's middle, and the lines narrower than it.
    const area = textArea.get(p.page);
    if (area && !para.list && p.left >= area[0] - 1 && p.right <= area[1] + 1) {
      const mid = (area[0] + area[1]) / 2;
      const narrow = Math.max(...p.lines.map((l) => l.x1 - l.x0)) < (area[1] - area[0]) * 0.8;
      if (narrow && p.lines.every((l) => Math.abs((l.x0 + l.x1) / 2 - mid) < body * 0.8) && p.lines[0]!.x0 > area[0] + body * 2) para.align = "center";
    }
    blocks.push(para);
  }
  return { blocks, pictures, stats };
}
