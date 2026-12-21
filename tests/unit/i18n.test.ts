import { describe, expect, it } from "vitest";
import en from "@/messages/en.json";
import ru from "@/messages/ru.json";
import tr from "@/messages/tr.json";
import { BRAND_NAME, BRAND_WORDMARK } from "@/lib/brand";
import { LOCALES, LOCALE_INFO } from "@/lib/i18n/config";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import { localePath, switchLocaleInPath } from "@/lib/i18n/paths";

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };

const isPlural = (v: Json): v is Record<string, string> =>
  typeof v === "object" && v !== null && !Array.isArray(v) && "other" in v && Object.values(v).every((x) => typeof x === "string");

/** Flatten to "a.b[2].c" → leaf kind, treating plural objects as a single leaf. */
function shape(v: Json, path = "", out = new Map<string, string>()): Map<string, string> {
  if (isPlural(v)) out.set(path, "plural");
  else if (Array.isArray(v)) {
    out.set(path, `array(${v.length})`);
    v.forEach((x, i) => shape(x, `${path}[${i}]`, out));
  } else if (typeof v === "object" && v !== null) {
    for (const [k, x] of Object.entries(v)) shape(x, path ? `${path}.${k}` : k, out);
  } else out.set(path, typeof v);
  return out;
}

function placeholders(s: string): string[] {
  return [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
}

function leaves(v: Json, path = "", out = new Map<string, string>()): Map<string, string> {
  if (typeof v === "string") out.set(path, v);
  else if (Array.isArray(v)) v.forEach((x, i) => leaves(x, `${path}[${i}]`, out));
  else if (typeof v === "object" && v !== null) for (const [k, x] of Object.entries(v)) leaves(x, path ? `${path}.${k}` : k, out);
  return out;
}

const all = { en, tr, ru } as Record<string, Json>;

describe("message catalogs", () => {
  it("has a catalog for every configured locale", () => {
    expect(Object.keys(all).sort()).toEqual([...LOCALES].sort());
  });

  for (const locale of ["tr", "ru"]) {
    it(`${locale} has exactly the same keys and array lengths as en`, () => {
      expect([...shape(all[locale]).entries()].sort()).toEqual([...shape(all.en).entries()].sort());
    });

    it(`${locale} keeps every {placeholder} used in en`, () => {
      const enLeaves = leaves(all.en);
      const other = leaves(all[locale]);
      for (const [path, text] of enLeaves) {
        // Plural forms may differ in key set; compare against the "other" form.
        const counterpart = other.get(path) ?? other.get(path.replace(/\.(one|few|many|two|zero)$/, ".other"));
        expect(counterpart, path).toBeDefined();
        expect(placeholders(counterpart!), path).toEqual(placeholders(text));
      }
    });
  }

  it("provides every plural category each locale needs", () => {
    for (const locale of LOCALES) {
      const rules = new Intl.PluralRules(LOCALE_INFO[locale].bcp47).resolvedOptions().pluralCategories;
      const walk = (v: Json, path: string) => {
        if (isPlural(v)) {
          for (const r of rules) expect(v[r] ?? (r === "other" ? undefined : v.other), `${locale}:${path}.${r}`).toBeDefined();
          // Russian must use real one/few/many forms rather than falling back.
          if (locale === "ru") for (const r of ["one", "few", "many"]) expect(v[r], `${locale}:${path}.${r}`).toBeDefined();
        } else if (typeof v === "object" && v !== null) for (const [k, x] of Object.entries(v)) walk(x as Json, `${path}.${k}`);
      };
      walk(all[locale], locale);
    }
  });

  it("has no empty strings", () => {
    for (const [locale, msgs] of Object.entries(all)) {
      for (const [path, text] of leaves(msgs)) expect(text.trim(), `${locale}:${path}`).not.toBe("");
    }
  });
});

describe("format helpers", () => {
  it("interpolates and leaves unknown placeholders visible", () => {
    expect(format("Hi {name}, {x}", { name: "Ada" })).toBe("Hi Ada, {x}");
  });

  it("selects Russian plural forms correctly", () => {
    const forms = en.common.counts.pages;
    expect(plural("en", 1, forms)).toBe("1 page");
    expect(plural("en", 5, forms)).toBe("5 pages");
    const ruForms = ru.common.counts.pages;
    expect(plural("ru", 1, ruForms)).toBe("1 страница");
    expect(plural("ru", 3, ruForms)).toBe("3 страницы");
    expect(plural("ru", 5, ruForms)).toBe("5 страниц");
    expect(plural("ru", 21, ruForms)).toBe("21 страница");
  });

  it("formats byte sizes per locale", () => {
    expect(formatBytes(512, "en")).toBe("512 B");
    expect(formatBytes(200 * 1024 * 1024, "en")).toBe("200 MB");
    expect(formatBytes(1536, "ru")).toBe("1,5 KB");
  });
});

describe("locale paths", () => {
  it("builds trailing-slash paths", () => {
    expect(localePath("tr")).toBe("/tr/");
    expect(localePath("ru", "/tools/merge-pdf")).toBe("/ru/tools/merge-pdf/");
  });

  it("switches the locale segment and keeps the route", () => {
    expect(switchLocaleInPath("/en/tools/merge-pdf/", "tr")).toBe("/tr/tools/merge-pdf/");
    expect(switchLocaleInPath("/en", "ru")).toBe("/ru/");
    expect(switchLocaleInPath("/", "ru")).toBe("/ru/");
  });
});

describe("brand", () => {
  it("uses the same brand name in every language and never the former name", () => {
    expect(BRAND_WORDMARK).toBe(BRAND_NAME.toUpperCase());
    for (const catalog of [en, tr, ru]) {
      expect(catalog.meta.siteName).toBe(BRAND_NAME);
      expect(JSON.stringify(catalog)).not.toMatch(/omni\s*tools/i);
    }
  });
});
