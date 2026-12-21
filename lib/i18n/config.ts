/**
 * Locale configuration. Adding a locale = add it here + add messages/<code>.json
 * (the i18n parity test fails until every key exists).
 *
 * `reviewed` gates search-engine indexing: the spec forbids indexing
 * machine-written or unreviewed translations. Unreviewed locales are fully usable
 * but rendered with `noindex` and left out of the sitemap and hreflang alternates
 * until a native speaker signs them off (see docs/DECISIONS.md, D-004).
 */
export const LOCALES = ["en", "tr", "ru"] as const;
export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "en";

export interface LocaleInfo {
  code: Locale;
  /** Name of the language in that language. */
  nativeName: string;
  /** BCP 47 tag used for Intl formatting and hreflang. */
  bcp47: string;
  dir: "ltr" | "rtl";
  reviewed: boolean;
}

export const LOCALE_INFO: Record<Locale, LocaleInfo> = {
  en: { code: "en", nativeName: "English", bcp47: "en", dir: "ltr", reviewed: true },
  tr: { code: "tr", nativeName: "Türkçe", bcp47: "tr", dir: "ltr", reviewed: false },
  ru: { code: "ru", nativeName: "Русский", bcp47: "ru", dir: "ltr", reviewed: false },
};

export function isLocale(value: string): value is Locale {
  return (LOCALES as readonly string[]).includes(value);
}

export function indexableLocales(): Locale[] {
  return LOCALES.filter((l) => LOCALE_INFO[l].reviewed);
}
