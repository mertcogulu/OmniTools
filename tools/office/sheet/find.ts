/**
 * Find and replace in the spreadsheet editor (unit-tested). It searches what is typed in the
 * cells, formulas included, as Excel does by default ("Look in: Formulas"), row by row.
 */

export interface FindOptions {
  matchCase: boolean;
  /** The whole cell must equal the text, not just contain it. */
  wholeCell: boolean;
}

export interface CellPos {
  row: number;
  col: number;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const pattern = (query: string, o: FindOptions) => new RegExp(o.wholeCell ? `^${escape(query)}$` : escape(query), o.matchCase ? "g" : "gi");

/** Every cell whose text contains (or is) `query`, row by row, left to right. */
export function findMatches(cells: string[][], query: string, o: FindOptions): CellPos[] {
  if (!query) return [];
  const re = pattern(query, o);
  const out: CellPos[] = [];
  cells.forEach((line, row) =>
    line.forEach((raw, col) => {
      re.lastIndex = 0;
      if (raw !== "" && re.test(raw)) out.push({ row, col });
    }),
  );
  return out;
}

/** The match after (or, with `back`, before) `from`, wrapping around; null when there are none. */
export function stepMatch(matches: CellPos[], from: CellPos, back: boolean): CellPos | null {
  if (!matches.length) return null;
  const after = (m: CellPos) => m.row > from.row || (m.row === from.row && m.col > from.col);
  const before = (m: CellPos) => m.row < from.row || (m.row === from.row && m.col < from.col);
  if (back) {
    for (let i = matches.length - 1; i >= 0; i--) if (before(matches[i]!)) return matches[i]!;
    return matches[matches.length - 1]!;
  }
  return matches.find(after) ?? matches[0]!;
}

/** The cell's text with every occurrence of `query` replaced (the whole text, with `wholeCell`). */
export function replaceIn(raw: string, query: string, replacement: string, o: FindOptions): string {
  if (!query) return raw;
  return raw.replace(pattern(query, o), () => replacement);
}
