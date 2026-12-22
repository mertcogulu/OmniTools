/** XML sitemaps (sitemaps.org protocol 0.9) from a list of URLs. */

export const MAX_SITEMAP_URLS = 50_000;
export const CHANGEFREQ = ["always", "hourly", "daily", "weekly", "monthly", "yearly", "never"] as const;
export type Changefreq = (typeof CHANGEFREQ)[number];

export interface SitemapOptions {
  /** "YYYY-MM-DD" for every URL, or "" for none. */
  lastmod: string;
  changefreq: Changefreq | "";
  /** "0.0" to "1.0", or "" for none. */
  priority: string;
}

export type SitemapIssue =
  | { kind: "bad_url"; line: number; url: string }
  | { kind: "duplicate"; line: number; url: string }
  | { kind: "other_host"; line: number; url: string; host: string }
  | { kind: "fragment"; line: number; url: string }
  | { kind: "too_many"; count: number }
  | { kind: "bad_date" }
  | { kind: "bad_priority" };

export const escapeXml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/'/g, "&apos;").replace(/"/g, "&quot;");

export function isDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function buildSitemap(text: string, o: SitemapOptions): { xml: string; urls: string[]; issues: SitemapIssue[] } {
  const issues: SitemapIssue[] = [];
  const urls: string[] = [];
  const seen = new Set<string>();
  let host: string | null = null;
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1;
    const t = raw.trim();
    if (!t) return;
    let u: URL;
    try {
      u = new URL(t);
      if (!/^https?:$/.test(u.protocol)) throw new Error("scheme");
    } catch {
      issues.push({ kind: "bad_url", line, url: t });
      return;
    }
    if (u.hash) {
      // Fragments never reach the server, so they don't make a separate page.
      issues.push({ kind: "fragment", line, url: t });
      u.hash = "";
    }
    const href = u.href;
    host ??= u.host;
    if (u.host !== host) issues.push({ kind: "other_host", line, url: t, host });
    if (seen.has(href)) {
      issues.push({ kind: "duplicate", line, url: t });
      return;
    }
    seen.add(href);
    urls.push(href);
  });
  if (urls.length > MAX_SITEMAP_URLS) issues.push({ kind: "too_many", count: urls.length });
  const lastmod = o.lastmod.trim();
  const dateOk = !lastmod || isDate(lastmod);
  if (!dateOk) issues.push({ kind: "bad_date" });
  const pr = o.priority.trim();
  const prOk = !pr || (/^(0(\.\d)?|1(\.0)?)$/.test(pr));
  if (!prOk) issues.push({ kind: "bad_priority" });
  const body = urls
    .slice(0, MAX_SITEMAP_URLS)
    .map((u) => {
      const parts = [`    <loc>${escapeXml(u)}</loc>`];
      if (lastmod && dateOk) parts.push(`    <lastmod>${lastmod}</lastmod>`);
      if (o.changefreq) parts.push(`    <changefreq>${o.changefreq}</changefreq>`);
      if (pr && prOk) parts.push(`    <priority>${Number(pr).toFixed(1)}</priority>`);
      return `  <url>\n${parts.join("\n")}\n  </url>`;
    })
    .join("\n");
  const xml = urls.length ? `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n` : "";
  return { xml, urls, issues };
}
