"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { Locale } from "@/lib/i18n/config";
import type { CommonMessages } from "@/lib/i18n/messages";

interface I18nValue {
  locale: Locale;
  common: CommonMessages;
}

const I18nContext = createContext<I18nValue | null>(null);

/**
 * Supplies the locale and the shared `common` messages to client components.
 * Page- and tool-specific messages are passed as props, so each page only ships
 * the strings it needs.
 */
export function I18nProvider({ locale, common, children }: I18nValue & { children: ReactNode }) {
  return <I18nContext.Provider value={{ locale, common }}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n must be used inside <I18nProvider>");
  return ctx;
}
