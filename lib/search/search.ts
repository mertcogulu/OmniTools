import { normalizeForSearch, tokenize } from "./normalize";

export interface SearchItem {
  kind: "tool" | "category";
  id: string;
  href: string;
  title: string;
  subtitle: string;
  /** Localized name, keywords and cross-language names, pre-normalized. */
  terms: string;
  /** Normalized title for ranking. */
  normTitle: string;
}

/**
 * Rank items for a query. Every query token must appear in the item's terms
 * (prefix match on a word boundary or substring); title matches rank highest.
 */
export function searchItems(items: readonly SearchItem[], query: string, limit = 12): SearchItem[] {
  const tokens = tokenize(query);
  if (tokens.length === 0) return [];
  const scored: { item: SearchItem; score: number }[] = [];
  for (const item of items) {
    let score = 0;
    let ok = true;
    for (const tok of tokens) {
      const inTitle = item.normTitle.indexOf(tok);
      const inTerms = item.terms.indexOf(tok);
      if (inTerms < 0 && inTitle < 0) {
        ok = false;
        break;
      }
      if (inTitle === 0) score += 6;
      else if (inTitle > 0) score += item.normTitle[inTitle - 1] === " " ? 4 : 2;
      else score += item.terms[inTerms - 1] === " " || inTerms === 0 ? 2 : 1;
    }
    if (!ok) continue;
    if (item.kind === "tool") score += 1;
    scored.push({ item, score });
  }
  scored.sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title));
  return scored.slice(0, limit).map((s) => s.item);
}

export function makeTerms(parts: readonly string[]): string {
  return ` ${normalizeForSearch(parts.join(" "))} `.replace(/\s+/g, " ");
}
