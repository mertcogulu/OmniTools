"use client";

import { Languages } from "lucide-react";
import { usePathname } from "next/navigation";
import { LOCALES, LOCALE_INFO } from "@/lib/i18n/config";
import { switchLocaleInPath } from "@/lib/i18n/paths";
import { useI18n } from "./I18nProvider";

/**
 * Plain links (not a JS-only select) so switching works without JavaScript and
 * each language version is a crawlable URL.
 */
export function LanguageSwitcher({ className = "" }: { className?: string }) {
  const { locale, common } = useI18n();
  const pathname = usePathname() ?? `/${locale}/`;
  return (
    <nav aria-label={common.header.language} className={`flex items-center gap-1 ${className}`}>
      <Languages size={18} aria-hidden="true" className="text-muted mr-1 shrink-0" />
      <ul className="flex items-center gap-1">
        {LOCALES.map((l) => {
          const active = l === locale;
          return (
            <li key={l}>
              <a
                href={switchLocaleInPath(pathname, l)}
                hrefLang={LOCALE_INFO[l].bcp47}
                lang={LOCALE_INFO[l].bcp47}
                aria-current={active ? "true" : undefined}
                className={`inline-flex min-h-9 items-center rounded-md px-2 text-sm font-semibold uppercase ${
                  active ? "bg-accent-soft text-accent-text" : "text-muted hover:text-fg hover:bg-surface-2"
                }`}
              >
                <span aria-hidden="true">{l}</span>
                <span className="sr-only">{LOCALE_INFO[l].nativeName}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
