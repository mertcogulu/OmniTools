import { LOCALES, type Locale } from "@/lib/i18n/config";
import { getMessages, getToolMessages } from "@/lib/i18n/messages";
import { routes } from "@/lib/i18n/paths";
import { CATEGORIES, getReleasedTools } from "@/lib/registry";
import { normalizeForSearch } from "./normalize";
import { makeTerms, type SearchItem } from "./search";

/**
 * Build the client search index for one locale at build time. It covers
 * released tools and category pages only — never planned tools — and includes
 * names and keywords from every locale so cross-language queries still work.
 */
export function buildSearchIndex(locale: Locale): SearchItem[] {
  const m = getMessages(locale);
  const items: SearchItem[] = [];

  for (const tool of getReleasedTools()) {
    const tm = getToolMessages(locale, tool.slug);
    if (!tm) continue;
    const allNames = LOCALES.flatMap((l) => {
      const x = getToolMessages(l, tool.slug);
      return x ? [x.name, ...x.keywords] : [];
    });
    items.push({
      kind: "tool",
      id: tool.slug,
      href: routes.tool(locale, tool.slug),
      title: tm.name,
      subtitle: tm.short,
      terms: makeTerms([tm.name, tm.short, ...allNames, tool.slug.replace(/-/g, " ")]),
      normTitle: normalizeForSearch(tm.name),
    });
  }

  for (const c of CATEGORIES) {
    const cm = m.categories[c.id];
    const allNames = LOCALES.map((l) => getMessages(l).categories[c.id].name);
    items.push({
      kind: "category",
      id: c.id,
      href: routes.category(locale, c.id),
      title: cm.name,
      subtitle: cm.description,
      terms: makeTerms([cm.name, cm.description, ...allNames]),
      normTitle: normalizeForSearch(cm.name),
    });
  }
  return items;
}
