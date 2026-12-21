import en from "@/messages/en.json";
import ru from "@/messages/ru.json";
import tr from "@/messages/tr.json";
import type { Locale } from "./config";

/**
 * English is the source of truth for message shape. The other locales are
 * type-checked against it at compile time, and tests/unit/i18n.test.ts checks
 * key-for-key parity at runtime (including plural-form completeness).
 */
export type Messages = typeof en;
export type CommonMessages = Messages["common"];
export type ToolSlugWithMessages = keyof Messages["tools"];
export type ToolMessages = Messages["tools"][ToolSlugWithMessages];

/** A plural message: Intl.PluralRules categories → template. */
export type PluralForms = { other: string } & Partial<Record<Intl.LDMLPluralRule, string>>;

const MESSAGES: Record<Locale, Messages> = { en, tr, ru };

export function getMessages(locale: Locale): Messages {
  return MESSAGES[locale];
}

export function getToolMessages(locale: Locale, slug: string): ToolMessages | undefined {
  const tools = MESSAGES[locale].tools as Record<string, ToolMessages>;
  return tools[slug];
}
