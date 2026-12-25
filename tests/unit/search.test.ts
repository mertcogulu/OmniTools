import { getReleasedTools } from "@/lib/registry";
import { CATALOG } from "@/lib/registry/catalog";
import { describe, expect, it } from "vitest";
import { LOCALES } from "@/lib/i18n/config";
import { buildSearchIndex } from "@/lib/search/index-builder";
import { normalizeForSearch } from "@/lib/search/normalize";
import { searchItems } from "@/lib/search/search";

describe("normalizeForSearch", () => {
  it("folds Turkish, Russian and accented characters", () => {
    expect(normalizeForSearch("PDF BİRLEŞTİR")).toBe("pdf birlestir");
    expect(normalizeForSearch("ıIiİ")).toBe("iiii");
    expect(normalizeForSearch("Объединить  PDF!")).toBe("объединить pdf");
    expect(normalizeForSearch("ёж")).toBe("еж");
    expect(normalizeForSearch("Café")).toBe("cafe");
  });
});

describe("search index", () => {
  it("contains released tools and categories, never planned tools", () => {
    for (const l of LOCALES) {
      const idx = buildSearchIndex(l);
      const tools = idx.filter((i) => i.kind === "tool").map((i) => i.id);
      expect(tools).toEqual(getReleasedTools().map((t) => t.slug));
      expect(tools).toContain("split-pdf");
      expect(idx.filter((i) => i.kind === "category")).toHaveLength(20);
      // A planned tool must not be a searchable tool.
      const planned = CATALOG.find((e) => !tools.includes(e.slug));
      expect(planned).toBeDefined();
      expect(tools).not.toContain(planned!.slug);
    }
  });

  it("finds Merge PDF in each language and across languages", () => {
    const en = buildSearchIndex("en");
    expect(searchItems(en, "merge pdf")[0].id).toBe("merge-pdf");
    expect(searchItems(en, "combine")[0].id).toBe("merge-pdf");
    expect(searchItems(buildSearchIndex("tr"), "pdf birlestir")[0].id).toBe("merge-pdf");
    expect(searchItems(buildSearchIndex("ru"), "объединить")[0].id).toBe("merge-pdf");
    // Cross-language: Turkish query in the English UI.
    expect(searchItems(en, "birleştir")[0].id).toBe("merge-pdf");
  });

  it("returns nothing for empty or unmatched queries", () => {
    const en = buildSearchIndex("en");
    expect(searchItems(en, "   ")).toEqual([]);
    expect(searchItems(en, "zzzqqq")).toEqual([]);
  });

  it("links to localized, trailing-slash routes", () => {
    expect(buildSearchIndex("ru").find((i) => i.id === "merge-pdf")!.href).toBe("/ru/tools/merge-pdf/");
  });
});
