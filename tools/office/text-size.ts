/**
 * Text sizes in documents (unit-tested). A run's size is in points, in half-point steps as Word
 * keeps them. The body size, the size most of a document's text has, becomes the document's own
 * size: it is taken off those runs, so the size chosen when saving applies to them, and only text
 * in other sizes keeps a size of its own.
 */
import type { Block, Paragraph, Run } from "./docx";

/** A size Word accepts (1 to 1638 points), rounded to half points; undefined otherwise. */
export function tidySize(pt: number | null | undefined): number | undefined {
  if (pt === null || pt === undefined || !Number.isFinite(pt)) return undefined;
  const half = Math.round(pt * 2) / 2;
  return half >= 1 && half <= 1638 ? half : undefined;
}

/** A DOCX or RTF size in half points ("22" is 11 points). */
export const halfPoints = (v: string | number | undefined) => (v !== undefined && /^\d+$/.test(String(v)) ? tidySize(Number(v) / 2) : undefined);

const UNIT_PT: Record<string, number> = { pt: 1, pc: 12, in: 72, cm: 72 / 2.54, mm: 72 / 25.4 };

/** An absolute OpenDocument length ("12pt", "0.423cm") in points; percentages and other relative sizes give undefined. */
export function lengthPt(v: string | undefined): number | undefined {
  const m = v && /^\s*(\d*\.?\d+)\s*(pt|pc|in|cm|mm)\s*$/i.exec(v);
  return m ? tidySize(Number(m[1]) * UNIT_PT[m[2]!.toLowerCase()]!) : undefined;
}

/**
 * The sizes of HTML's <font size> 1 to 7, as word processors read them: 3, the browser's normal
 * size, is the document's own size (null). The editor's size menu writes these.
 */
export const FONT_SIZE_STEPS: readonly (number | null)[] = [8, 10, null, 14, 18, 24, 36];

/**
 * A CSS font size in points, from the last font-size of a style attribute. Only points are read:
 * Word, LibreOffice and Google Docs copy their sizes in points, while web pages give theirs in
 * pixels, ems or names that are about the page, so text pasted from them takes the document's size.
 */
export function cssFontSize(style: string): number | undefined {
  let size: number | undefined;
  for (const m of style.matchAll(/(?:^|[;\s])font-size\s*:\s*(\d*\.?\d+)pt\b/gi)) size = tidySize(Number(m[1]));
  return size;
}

/** Calls `fn` for each text run of the paragraphs that take the body size (not headings or code), tables included. */
function eachBodyRun(blocks: Block[], fn: (r: Run, p: Paragraph) => void) {
  for (const b of blocks) {
    if (b.type === "table") {
      for (const row of b.rows) for (const cell of row.cells) eachBodyRun(cell.blocks, fn);
    } else if (!b.heading && !b.code) for (const r of b.runs) if (!r.image) fn(r, b);
  }
}

/**
 * Finds the body value of a run key (the size or font most characters of ordinary paragraphs have,
 * `base` standing for runs without one) and takes it off those runs; runs without one get `base`
 * when it isn't the body's. Headings and code keep what they have. Returns the body value, or
 * `base` when no text has one.
 */
export function liftBody<K extends "size" | "font">(blocks: Block[], key: K, base?: Run[K]): Run[K] | undefined {
  const chars = new Map<Run[K], number>();
  eachBodyRun(blocks, (r) => {
    const value = r[key] ?? base;
    if (value !== undefined) chars.set(value, (chars.get(value) ?? 0) + r.text.length);
  });
  let body: Run[K] | undefined;
  let most = 0;
  for (const [value, n] of chars) {
    if (n > most) {
      most = n;
      body = value;
    }
  }
  if (body === undefined) return base;
  eachBodyRun(blocks, (r) => {
    if (r[key] === undefined && base !== undefined && base !== body) r[key] = base;
    if (r[key] === body) delete r[key];
  });
  return body;
}

/** The body size (see liftBody). */
export const liftBodySize = (blocks: Block[], base?: number): number | undefined => liftBody(blocks, "size", base);

/** A point size as CSS ("10.5pt"). */
export const ptCss = (size: number) => `${size}pt`;
