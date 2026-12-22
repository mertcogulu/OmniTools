/**
 * hreflang annotations: one line per language version ("tr https://example.com/tr/"), checked
 * the way search engines read them, and written as HTML link tags, an HTTP Link header or
 * XML sitemap entries.
 */

export interface HreflangEntry {
  line: number;
  /** As typed. */
  raw: string;
  /** Canonical form, such as "en-GB"; null when the code can't be used. */
  code: string | null;
  url: string;
}

export type HreflangIssue =
  | { kind: "bad_line"; line: number }
  | { kind: "bad_code"; line: number; code: string; hint?: string }
  | { kind: "region_only"; line: number; code: string }
  | { kind: "bad_url"; line: number; url: string }
  | { kind: "duplicate_code"; line: number; code: string }
  | { kind: "duplicate_url"; line: number; url: string }
  | { kind: "no_default" }
  | { kind: "single" };

// Frequent mistakes: country codes used as language codes, and "UK" for the United Kingdom.
// Only codes that are not languages themselves are listed ("kr" is Kanuri, "br" Breton).
const HINTS: Record<string, string> = { jp: "ja", gr: "el", cn: "zh", dk: "da", cz: "cs", ua: "uk", "en-uk": "en-GB" };
const REGIONS = new Set(["us", "gb", "uk", "de", "fr", "es", "it", "tr", "ru", "jp", "cn", "kr", "br", "mx", "ca", "au", "in", "nl", "se", "dk", "no", "fi", "pl", "pt", "ch", "at", "be", "ie", "nz", "za", "ar", "cl", "co", "ua", "cz", "gr", "il", "sa", "ae", "eg"]);

let languageNames: Intl.DisplayNames | null = null;
function knownLanguage(lang: string): boolean {
  try {
    languageNames ??= new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });
    return languageNames.of(lang) !== undefined;
  } catch {
    return true;
  }
}

/** Checks one hreflang code. Returns the canonical code or why it can't be used. */
export function checkCode(raw: string): { code: string } | { error: "bad_code"; hint?: string } | { error: "region_only" } {
  const t = raw.trim();
  if (t.toLowerCase() === "x-default") return { code: "x-default" };
  const hint = HINTS[t.toLowerCase()];
  if (t.includes("_")) return { error: "bad_code", hint: t.replace(/_/g, "-") };
  let canonical: string;
  try {
    [canonical] = Intl.getCanonicalLocales(t);
  } catch {
    return { error: "bad_code", hint };
  }
  const parts = canonical.split("-");
  const lang = parts[0];
  // Only language[-Script][-REGION] is meaningful for hreflang.
  const rest = parts.slice(1);
  const okShape = rest.every((p, i) => (i === 0 && /^[A-Z][a-z]{3}$/.test(p)) || /^[A-Z]{2}$/.test(p) || /^\d{3}$/.test(p)) && rest.length <= 2;
  if (hint) return { error: "bad_code", hint };
  if (!okShape || !/^[a-z]{2,3}$/.test(lang)) return { error: "bad_code" };
  if (!knownLanguage(lang)) return REGIONS.has(lang) && parts.length === 1 ? { error: "region_only" } : { error: "bad_code" };
  return { code: canonical };
}

export function parseHreflang(text: string, xDefault: string): { entries: HreflangEntry[]; issues: HreflangIssue[] } {
  const entries: HreflangEntry[] = [];
  const issues: HreflangIssue[] = [];
  text.split(/\r?\n/).forEach((l, i) => {
    const line = i + 1;
    const t = l.trim();
    if (!t) return;
    const m = /^(\S+?)[\s,;=|]+(\S+)$/.exec(t);
    if (!m) return issues.push({ kind: "bad_line", line });
    const c = checkCode(m[1]);
    if ("error" in c) {
      if (c.error === "region_only") issues.push({ kind: "region_only", line, code: m[1] });
      else issues.push({ kind: "bad_code", line, code: m[1], hint: c.hint });
    }
    if (!isAbsolute(m[2])) issues.push({ kind: "bad_url", line, url: m[2] });
    entries.push({ line, raw: m[1], code: "code" in c ? c.code : null, url: m[2] });
  });
  const x = xDefault.trim();
  if (x) {
    if (!isAbsolute(x)) issues.push({ kind: "bad_url", line: 0, url: x });
    entries.push({ line: 0, raw: "x-default", code: "x-default", url: x });
  } else if (entries.length) issues.push({ kind: "no_default" });
  const codes = new Map<string, number>();
  const urls = new Map<string, number>();
  for (const e of entries) {
    if (e.code) {
      const k = e.code.toLowerCase();
      if (codes.has(k)) issues.push({ kind: "duplicate_code", line: e.line, code: e.code });
      codes.set(k, e.line);
    }
    if (e.code !== "x-default") {
      if (urls.has(e.url)) issues.push({ kind: "duplicate_url", line: e.line, url: e.url });
      urls.set(e.url, e.line);
    }
  }
  if (entries.filter((e) => e.code !== "x-default").length === 1) issues.push({ kind: "single" });
  return { entries, issues };
}

function isAbsolute(u: string): boolean {
  try {
    return /^https?:$/.test(new URL(u).protocol);
  } catch {
    return false;
  }
}

const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export type HreflangFormat = "html" | "header" | "sitemap";

/** Writes the usable entries; every language version must carry the same full set. */
export function writeHreflang(entries: HreflangEntry[], fmt: HreflangFormat): string {
  const ok = entries.filter((e) => e.code && isAbsolute(e.url));
  switch (fmt) {
    case "html":
      return ok.map((e) => `<link rel="alternate" hreflang="${e.code}" href="${escapeAttr(e.url)}" />`).join("\n");
    case "header":
      return ok.length ? "Link: " + ok.map((e) => `<${e.url}>; rel="alternate"; hreflang="${e.code}"`).join(", ") : "";
    case "sitemap": {
      const alternates = ok.map((e) => `    <xhtml:link rel="alternate" hreflang="${e.code}" href="${escapeAttr(e.url)}" />`).join("\n");
      const urls = ok
        .filter((e) => e.code !== "x-default")
        .map((e) => `  <url>\n    <loc>${escapeAttr(e.url)}</loc>\n${alternates}\n  </url>`)
        .join("\n");
      return ok.length ? `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls}\n</urlset>` : "";
    }
  }
}
