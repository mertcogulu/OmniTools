import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ICON_NAMES } from "@/components/ui/icon-names";
import { LOCALES } from "@/lib/i18n/config";
import { getToolMessages } from "@/lib/i18n/messages";
import { CATALOG } from "@/lib/registry/catalog";
import { CATEGORIES, categoryIdForCatalogName } from "@/lib/registry/categories";
import { getActiveCategories, getCategoryStats, getPlannedInCategory, getReleasedTools, getRelatedReleasedTools } from "@/lib/registry";
import { TOOLS } from "@/lib/registry/tools";

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

describe("planned catalog", () => {
  it("contains 500 entries with unique ids and slugs", () => {
    expect(CATALOG).toHaveLength(500);
    expect(new Set(CATALOG.map((e) => e.id)).size).toBe(500);
    expect(new Set(CATALOG.map((e) => e.slug)).size).toBe(500);
  });

  it("uses valid slugs, ids and known categories", () => {
    for (const e of CATALOG) {
      expect(e.slug, e.id).toMatch(SLUG_RE);
      expect(e.id).toMatch(/^T\d{3}$/);
      expect(categoryIdForCatalogName(e.category), e.category).toBeDefined();
      expect(["L", "H", "S"]).toContain(e.processingCandidate);
    }
  });

  it("maps 25 entries to each of the 20 categories", () => {
    expect(CATEGORIES).toHaveLength(20);
    for (const c of CATEGORIES) expect(CATALOG.filter((e) => categoryIdForCatalogName(e.category) === c.id), c.id).toHaveLength(25);
    expect(new Set(CATEGORIES.map((c) => c.id)).size).toBe(20);
  });
});

describe("tool registry", () => {
  it("has unique ids and slugs that match the catalog", () => {
    expect(new Set(TOOLS.map((t) => t.slug)).size).toBe(TOOLS.length);
    expect(new Set(TOOLS.map((t) => t.id)).size).toBe(TOOLS.length);
    for (const t of TOOLS) {
      const entry = CATALOG.find((e) => e.id === t.id);
      expect(entry, t.id).toBeDefined();
      expect(entry!.slug).toBe(t.slug);
      expect(categoryIdForCatalogName(entry!.category)).toBe(t.category);
    }
  });

  it("enforces the release gate for every released tool", () => {
    for (const t of getReleasedTools()) {
      // Localized content in every locale.
      for (const l of LOCALES) expect(getToolMessages(l, t.slug), `${t.slug}/${l}`).toBeDefined();
      // Declared tests exist on disk, including a browser (e2e) test.
      expect(t.tests.length).toBeGreaterThan(0);
      for (const f of t.tests) expect(existsSync(f), f).toBe(true);
      expect(t.tests.some((f) => f.startsWith("tests/e2e/"))).toBe(true);
      // A local badge requires network verification.
      if (t.processing === "local") expect(t.privacyVerified).toBe(true);
      expect(ICON_NAMES).toContain(t.icon);
      // Sane limits.
      if (t.input.type === "files") {
        expect(t.input.minFiles).toBeGreaterThanOrEqual(1);
        expect(t.input.maxFiles).toBeGreaterThanOrEqual(t.input.minFiles);
        expect(t.input.maxTotalBytes).toBeGreaterThanOrEqual(t.input.maxFileBytes);
        expect(t.input.kinds.length).toBeGreaterThan(0);
      } else if (t.input.type === "text") {
        expect(t.input.maxChars).toBeGreaterThan(0);
      } else if (t.input.type === "none") {
        expect(t.input.maxCount).toBeGreaterThan(0);
      }
    }
  });

  it("gives tools that share a UI the same UI message keys in every locale", () => {
    const groups = [
      // Single-file PDF page tool (PdfPageTool).
      ["split-pdf", "extract-pdf-pages", "delete-pdf-pages", "reorder-pdf-pages", "rotate-pdf-pages", "pdf-to-png", "pdf-to-jpg", "pdf-to-text"],
      // EPUB conversion (EpubConvertTool).
      ["epub-to-txt", "epub-to-html"],
      // DOCX conversion (DocxConvertTool).
      ["docx-to-txt", "docx-to-html"],
      // XLSX and ODS conversion (SheetConvertTool).
      ["xlsx-to-ods", "ods-to-xlsx"],
      // PPTX and ODP conversion (PresentationConvertTool).
      ["pptx-to-odp", "odp-to-pptx"],
      // ODT, RTF and DOCX conversion (OdtConvertTool).
      ["docx-to-odt", "odt-to-docx", "rtf-to-docx"],
      // FLAC conversion (AudioFlacTool).
      ["wav-to-flac", "mp3-to-flac"],
      // Audio tools (AudioEditTool).
      ["mp3-to-wav", "trim-audio", "normalize-volume", "fade-audio-in-and-out", "reverse-audio", "convert-stereo-to-mono", "change-audio-sample-rate", "remove-audio-silence", "adjust-audio-speed", "adjust-audio-pitch"],
      // Images to PDF (ImagesToPdfTool).
      ["jpg-to-pdf", "png-to-pdf", "webp-to-pdf"],
      // Image tools (ImageTool).
      ["jpg-to-png", "png-to-jpg", "resize-image", "crop-image", "compress-jpg", "jpg-to-webp", "png-to-webp", "webp-to-jpg", "webp-to-png", "bmp-to-png", "gif-to-png", "rotate-image", "flip-image", "convert-image-to-grayscale", "invert-image-colors", "blur-image", "pixelate-image", "adjust-brightness", "adjust-contrast", "adjust-saturation", "compress-webp", "image-to-grayscale-png", "round-image-corners", "image-border-maker", "avif-to-jpg", "avif-to-png", "batch-image-converter"],
      // GCD and LCM (GcdLcmTool).
      ["gcd-calculator", "lcm-calculator"],
      // Primes (PrimeTool).
      ["prime-number-checker", "prime-factorization"],
      // Unit converters (UnitConverterTool).
      ["length-converter", "area-converter", "volume-converter", "mass-converter", "temperature-converter", "speed-converter", "pressure-converter", "energy-converter", "power-converter", "angle-converter", "digital-storage-converter"],
      // Name list tools (NameListTool).
      ["random-name-picker", "random-team-generator"],
      // Hash tools (HashTool).
      ["sha-256-text-hash", "sha-512-text-hash", "sha-1-legacy-checksum", "md5-legacy-checksum"],
      // JSON tools (JsonFormatterTool modes).
      ["json-formatter", "json-validator", "json-minifier"],
      // Text transforms (TextTransformTool).
      ["uppercase-converter", "lowercase-converter", "title-case-converter", "sentence-case-converter", "remove-duplicate-lines", "sort-lines-alphabetically", "reverse-lines", "shuffle-lines", "remove-empty-lines", "normalize-whitespace", "find-and-replace-text", "remove-html-tags", "strip-accents", "unicode-normalizer", "text-line-numbering", "base64-encoder", "base64-decoder", "url-encoder", "url-decoder", "html-entity-encoder", "html-entity-decoder"],
      ["text-diff", "code-diff"],
      ["hex-to-rgb", "rgb-to-hex", "rgb-to-hsl", "hsl-to-rgb"],
      ["statistics-calculator", "standard-deviation-calculator"],
    ];
    for (const slugs of groups)
      for (const l of LOCALES) {
        const keys = slugs.map((s) => Object.keys((getToolMessages(l, s) as { ui: object }).ui).sort().join(","));
        expect(new Set(keys).size, `${slugs[0]}/${l}`).toBe(1);
      }
  });

  it("never links related tools that are not released", () => {
    const released = new Set(getReleasedTools().map((t) => t.slug));
    for (const t of TOOLS) for (const r of getRelatedReleasedTools(t)) expect(released.has(r.slug)).toBe(true);
  });

  it("excludes implemented tools from planned lists and counts correctly", () => {
    expect(getPlannedInCategory("pdf").some((e) => e.slug === "merge-pdf")).toBe(false);
    const stats = getCategoryStats();
    const released = stats.reduce((n, s) => n + s.released, 0);
    const planned = stats.reduce((n, s) => n + s.planned, 0);
    expect(released).toBe(getReleasedTools().length);
    expect(planned + TOOLS.length).toBe(500);
  });

  it("shows only categories that have a released tool", () => {
    const active = getActiveCategories().map((c) => c.id);
    expect(active).toContain("pdf");
    for (const s of getCategoryStats()) expect(active.includes(s.id)).toBe(s.released > 0);
  });
});
