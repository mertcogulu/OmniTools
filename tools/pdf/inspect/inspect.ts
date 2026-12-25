/**
 * PDF text search and contact sheets (own code, unit-tested). Page text comes from PDF.js; this
 * module only finds matches and lays out thumbnails.
 */

export interface SearchOptions {
  matchCase: boolean;
  wholeWord: boolean;
  /** Treat "é" like "e", "ı" like "i", and so on. */
  ignoreAccents: boolean;
}

export interface Match {
  /** 1-based page number. */
  page: number;
  /** 1-based line number on the page. */
  line: number;
  before: string;
  text: string;
  after: string;
}

export const MAX_MATCHES = 5000;
const CONTEXT = 60;

/** Lower-cases and strips accents one character at a time, keeping a map back to the original. */
function fold(s: string, opts: SearchOptions): { text: string; map: number[] } {
  let text = "";
  const map: number[] = [];
  let i = 0;
  for (const ch of s) {
    // "İ".toLowerCase() is "i" plus a combining dot; fold it to a plain "i".
    let f = opts.matchCase ? ch : ch === "İ" ? "i" : ch.toLowerCase();
    if (opts.ignoreAccents) {
      f = f.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      if (f === "ı") f = "i";
    }
    for (const c of f) {
      text += c;
      map.push(i);
    }
    i += ch.length;
  }
  map.push(i);
  return { text, map };
}

const isWordChar = (c: string | undefined) => !!c && /[\p{L}\p{N}_]/u.test(c);

export function searchPages(pages: { page: number; text: string }[], query: string, opts: SearchOptions): { matches: Match[]; truncated: boolean } {
  const q = fold(query.trim(), opts).text;
  const matches: Match[] = [];
  if (!q) return { matches, truncated: false };
  for (const { page, text } of pages) {
    const lines = text.split("\n");
    for (let ln = 0; ln < lines.length; ln++) {
      const line = lines[ln]!;
      const { text: f, map } = fold(line, opts);
      let from = 0;
      for (;;) {
        const at = f.indexOf(q, from);
        if (at < 0) break;
        from = at + Math.max(1, q.length);
        const start = map[at]!;
        const end = map[at + q.length]!;
        if (opts.wholeWord && (isWordChar(line[start - 1]) || isWordChar(line[end]))) continue;
        if (matches.length >= MAX_MATCHES) return { matches, truncated: true };
        const b = line.slice(Math.max(0, start - CONTEXT), start);
        const a = line.slice(end, end + CONTEXT);
        matches.push({ page, line: ln + 1, before: (start > CONTEXT ? "…" : "") + b, text: line.slice(start, end), after: a + (end + CONTEXT < line.length ? "…" : "") });
      }
    }
  }
  return { matches, truncated: false };
}

/** Pages with at least one match, with counts, in page order. */
export function pagesWithMatches(matches: Match[]): { page: number; count: number }[] {
  const m = new Map<number, number>();
  for (const x of matches) m.set(x.page, (m.get(x.page) ?? 0) + 1);
  return [...m].map(([page, count]) => ({ page, count }));
}

export interface SheetOptions {
  columns: number;
  /** Longer side of each thumbnail, in pixels. */
  cell: number;
  gap: number;
  /** Height reserved under each thumbnail for its page number (0 for none). */
  label: number;
  /** Height reserved at the top for a title (0 for none). */
  header: number;
}

export interface SheetLayout {
  width: number;
  height: number;
  cells: { x: number; y: number; w: number; h: number }[];
}

/** Grid of thumbnails, each centred in a square cell; sizes are page sizes in any unit. */
export function sheetLayout(sizes: [number, number][], o: SheetOptions): SheetLayout {
  const cols = Math.max(1, Math.min(o.columns, sizes.length || 1));
  const rows = Math.ceil(sizes.length / cols);
  const pitchX = o.cell + o.gap;
  const pitchY = o.cell + o.label + o.gap;
  const cells = sizes.map(([w, h], i) => {
    const s = o.cell / Math.max(w, h);
    const tw = Math.max(1, Math.round(w * s));
    const th = Math.max(1, Math.round(h * s));
    const cx = o.gap + (i % cols) * pitchX;
    const cy = o.header + o.gap + Math.floor(i / cols) * pitchY;
    return { x: cx + Math.round((o.cell - tw) / 2), y: cy + (o.cell - th), w: tw, h: th };
  });
  return { width: o.gap + cols * pitchX, height: o.header + o.gap + rows * pitchY, cells };
}
