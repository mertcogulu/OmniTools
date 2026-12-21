import type { MetadataRoute } from "next";
import { LOCALE_INFO, indexableLocales, type Locale } from "@/lib/i18n/config";
import { routes } from "@/lib/i18n/paths";
import { CATEGORIES, getReleasedTools, getReleasedToolsInCategory } from "@/lib/registry";
import { absoluteUrl } from "@/lib/site";

export const dynamic = "force-static";

/**
 * Only indexable pages: reviewed locales, released tools, and categories that
 * contain at least one released tool. Planned tools never appear here.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const locales = indexableLocales();
  const entry = (path: (l: Locale) => string): MetadataRoute.Sitemap[number][] =>
    locales.map((l) => ({
      url: absoluteUrl(path(l)),
      alternates: {
        languages: Object.fromEntries(locales.map((x) => [LOCALE_INFO[x].bcp47, absoluteUrl(path(x))])),
      },
    }));

  return [
    ...entry(routes.home),
    ...entry(routes.allTools),
    ...entry(routes.roadmap),
    ...entry(routes.about),
    ...CATEGORIES.filter((c) => getReleasedToolsInCategory(c.id).length > 0).flatMap((c) =>
      entry((l) => routes.category(l, c.id)),
    ),
    ...getReleasedTools().flatMap((t) => entry((l) => routes.tool(l, t.slug))),
  ];
}
