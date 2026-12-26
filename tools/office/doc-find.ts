/**
 * Find and replace in the document editor (unit-tested). The page is searched block by block
 * (paragraphs, headings, list items, table cells); a match may cross formatting inside a block
 * ("he<b>llo</b>") but never runs from one block into the next.
 */

export interface DocFindOptions {
  matchCase: boolean;
  /** Only whole words: no letter, digit or underscore just before or after the match. */
  wholeWord: boolean;
}

export interface TextMatch {
  block: number;
  start: number;
  end: number;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every match of `query` in the blocks' texts, in reading order, none overlapping. */
export function findInBlocks(blocks: readonly string[], query: string, o: DocFindOptions): TextMatch[] {
  if (!query) return [];
  const body = escape(query.replace(/\u00a0/g, " "));
  const re = new RegExp(o.wholeWord ? `(?<![\\p{L}\\p{N}_])${body}(?![\\p{L}\\p{N}_])` : body, o.matchCase ? "gu" : "giu");
  const out: TextMatch[] = [];
  blocks.forEach((text, block) => {
    // Browsers keep some typed spaces as no-break spaces; they are found as spaces (same length).
    for (const m of text.replace(/\u00a0/g, " ").matchAll(re)) if (m[0]) out.push({ block, start: m.index, end: m.index + m[0].length });
  });
  return out;
}

/**
 * Where an offset into the joined text of a block's text nodes falls: the node and the offset in
 * it. A start that falls between two nodes goes to the start of the next one, an end to the end
 * of the previous one, so a match never takes in a neighbouring node it doesn't touch.
 */
export function locate(lengths: readonly number[], offset: number, isEnd: boolean): { node: number; offset: number } {
  let at = offset;
  for (let i = 0; i < lengths.length; i++) {
    const len = lengths[i]!;
    if (isEnd ? at <= len : at < len) return { node: i, offset: at };
    at -= len;
  }
  const last = Math.max(0, lengths.length - 1);
  return { node: last, offset: lengths[last] ?? 0 };
}
