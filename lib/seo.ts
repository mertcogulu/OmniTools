import type { Metadata } from "next";
import { LOCALE_INFO, LOCALES, indexableLocales, type Locale } from "./i18n/config";
import { getMessages } from "./i18n/messages";
import { absoluteUrl } from "./site";

interface PageSeo {
  locale: Locale;
  /** Path builder so alternates can be produced for every locale. */
  path: (l: Locale) => string;
  title: string;
  description: string;
  /** Set false for pages that should never be indexed (e.g. empty categories). */
  indexable?: boolean;
  /** Use the title as-is, without the " · OmniTools" suffix. */
  absoluteTitle?: boolean;
}

/**
 * Canonical + hreflang + robots for a page. Only reviewed locales are exposed as
 * alternates and indexable (PROJECT.md: no unreviewed translations indexed).
 */
export function pageMetadata({ locale, path, title, description, indexable = true, absoluteTitle }: PageSeo): Metadata {
  const reviewed = indexableLocales();
  const canIndex = indexable && LOCALE_INFO[locale].reviewed;
  const languages: Record<string, string> = {};
  for (const l of reviewed) languages[LOCALE_INFO[l].bcp47] = absoluteUrl(path(l));
  if (reviewed.length) languages["x-default"] = absoluteUrl(path("en"));
  const siteName = getMessages(locale).meta.siteName;

  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    alternates: {
      canonical: absoluteUrl(path(locale)),
      languages: canIndex ? languages : undefined,
    },
    robots: canIndex ? { index: true, follow: true } : { index: false, follow: true },
    openGraph: {
      type: "website",
      siteName,
      title,
      description,
      url: absoluteUrl(path(locale)),
      locale: LOCALE_INFO[locale].bcp47,
      alternateLocale: LOCALES.filter((l) => l !== locale && LOCALE_INFO[l].reviewed).map((l) => LOCALE_INFO[l].bcp47),
    },
    twitter: { card: "summary", title, description },
  };
}
