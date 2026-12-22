/** HTML head tags for search results and link previews (Open Graph, Twitter/X cards). */

export interface MetaInput {
  title: string;
  description: string;
  url: string;
  image: string;
  imageAlt: string;
  siteName: string;
  /** Open Graph locale such as "tr_TR"; "" for none. */
  locale: string;
  type: "website" | "article" | "product" | "profile";
  card: "summary" | "summary_large_image";
  index: boolean;
  follow: boolean;
  /** Twitter/X @username of the site; "" for none. */
  twitter: string;
}

export const TITLE_MAX = 60;
export const DESCRIPTION_MIN = 70;
export const DESCRIPTION_MAX = 160;

export type MetaIssue = "no_title" | "title_long" | "no_description" | "description_short" | "description_long" | "bad_url" | "bad_image" | "relative_image" | "bad_locale" | "bad_twitter" | "noindex";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Collapses runs of whitespace (including line breaks) to one space. */
const clean = (s: string) => s.replace(/\s+/g, " ").trim();

function absolute(u: string): boolean {
  try {
    return /^https?:$/.test(new URL(u).protocol);
  } catch {
    return false;
  }
}

export function metaIssues(m: MetaInput): MetaIssue[] {
  const out: MetaIssue[] = [];
  const title = clean(m.title);
  const desc = clean(m.description);
  if (!title) out.push("no_title");
  else if ([...title].length > TITLE_MAX) out.push("title_long");
  if (!desc) out.push("no_description");
  else if ([...desc].length < DESCRIPTION_MIN) out.push("description_short");
  else if ([...desc].length > DESCRIPTION_MAX) out.push("description_long");
  if (m.url.trim() && !absolute(m.url.trim())) out.push("bad_url");
  const img = m.image.trim();
  if (img && !absolute(img)) out.push(/^[/.]/.test(img) || !/^[a-z]+:/i.test(img) ? "relative_image" : "bad_image");
  if (m.locale.trim() && !/^[a-z]{2,3}_[A-Z]{2}$/.test(m.locale.trim())) out.push("bad_locale");
  if (m.twitter.trim() && !/^@?\w{1,15}$/.test(m.twitter.trim())) out.push("bad_twitter");
  if (!m.index) out.push("noindex");
  return out;
}

export function buildMeta(m: MetaInput): string {
  const title = clean(m.title);
  const desc = clean(m.description);
  const url = m.url.trim();
  const image = m.image.trim();
  const lines: string[] = [];
  if (title) lines.push(`<title>${esc(title)}</title>`);
  if (desc) lines.push(`<meta name="description" content="${esc(desc)}" />`);
  if (url) lines.push(`<link rel="canonical" href="${esc(url)}" />`);
  // index,follow is the default, so the tag is only needed to restrict.
  if (!m.index || !m.follow) lines.push(`<meta name="robots" content="${m.index ? "index" : "noindex"}, ${m.follow ? "follow" : "nofollow"}" />`);
  const og: [string, string][] = [
    ["og:type", m.type],
    ["og:title", title],
    ["og:description", desc],
    ["og:url", url],
    ["og:site_name", clean(m.siteName)],
    ["og:locale", m.locale.trim()],
    ["og:image", image],
    ["og:image:alt", image ? clean(m.imageAlt) : ""],
  ];
  const og2 = og.filter(([, v]) => v);
  if (og2.length) lines.push("", ...og2.map(([k, v]) => `<meta property="${k}" content="${esc(v)}" />`));
  const handle = m.twitter.trim() ? "@" + m.twitter.trim().replace(/^@/, "") : "";
  // X falls back to og:title, og:description and og:image, so only the card type and handle are needed.
  lines.push("", `<meta name="twitter:card" content="${m.card}" />`);
  if (handle) lines.push(`<meta name="twitter:site" content="${esc(handle)}" />`);
  return lines.join("\n").replace(/^\n+/, "");
}
