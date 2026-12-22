/**
 * URL parsing, query building and tracking-parameter removal, on the WHATWG URL parser.
 * Kept parameters stay byte-for-byte as they were; only the ones removed or added change.
 */

/** utm_* plus well-known click and mailing identifiers. Deliberately conservative. */
const TRACKING = new Set([
  "fbclid", "gclid", "gclsrc", "dclid", "gbraid", "wbraid", "msclkid", "yclid", "twclid", "ttclid", "li_fat_id",
  "igshid", "mc_cid", "mc_eid", "_ga", "_gl", "_hsenc", "_hsmi", "mkt_tok", "oly_anon_id", "oly_enc_id", "vero_id", "wickedid", "rb_clickid", "s_cid",
]);

export const isUtmParam = (key: string) => key.toLowerCase().startsWith("utm_");
export const isTrackingParam = (key: string) => isUtmParam(key) || TRACKING.has(key.toLowerCase());

function decode(part: string): string {
  try {
    return decodeURIComponent(part.replace(/\+/g, " "));
  } catch {
    return part;
  }
}

/** Parse with the WHATWG parser; a bare "example.com/x" gets "https://" added. */
export function toUrl(input: string): { url: URL; addedScheme: boolean } | null {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  try {
    return { url: new URL(text), addedScheme: false };
  } catch {
    if (/^[\w-]+(\.[\w-]+)+(:\d+)?([/?#]|$)/.test(text)) {
      try {
        return { url: new URL(`https://${text}`), addedScheme: true };
      } catch {
        return null;
      }
    }
    return null;
  }
}

export interface QueryParam {
  key: string;
  value: string;
  raw: string;
  tracking: boolean;
}

export function queryParams(search: string): QueryParam[] {
  const s = search.replace(/^\?/, "");
  if (!s) return [];
  return s
    .split("&")
    .filter(Boolean)
    .map((raw) => {
      const eq = raw.indexOf("=");
      const key = decode(eq < 0 ? raw : raw.slice(0, eq));
      return { key, value: eq < 0 ? "" : decode(raw.slice(eq + 1)), raw, tracking: isTrackingParam(key) };
    });
}

const DEFAULT_PORTS: Record<string, string> = { "http:": "80", "https:": "443", "ws:": "80", "wss:": "443", "ftp:": "21" };

export interface ParsedUrl {
  href: string;
  addedScheme: boolean;
  protocol: string;
  username: string;
  password: string;
  hostname: string;
  port: string;
  effectivePort: string;
  origin: string;
  pathname: string;
  segments: string[];
  params: QueryParam[];
  hash: string;
}

export function parseUrl(input: string): ParsedUrl | null {
  const r = toUrl(input);
  if (!r) return null;
  const { url } = r;
  return {
    href: url.href,
    addedScheme: r.addedScheme,
    protocol: url.protocol,
    username: decode(url.username),
    password: decode(url.password),
    hostname: url.hostname,
    port: url.port,
    effectivePort: url.port || DEFAULT_PORTS[url.protocol] || "",
    origin: url.origin === "null" ? "" : url.origin,
    pathname: url.pathname,
    segments: url.pathname.split("/").filter(Boolean).map(decode),
    params: queryParams(url.search),
    hash: decode(url.hash.replace(/^#/, "")),
  };
}

/** Rebuild a URL from its parts with a new list of raw query pieces. */
function withQuery(url: URL, raw: string[]): string {
  const base = url.href.slice(0, url.href.length - url.search.length - url.hash.length);
  return base + (raw.length ? `?${raw.join("&")}` : "") + url.hash;
}

export function stripTracking(input: string, mode: "utm" | "tracking"): { url: string; removed: string[] } | null {
  const r = toUrl(input);
  if (!r) return null;
  const test = mode === "utm" ? isUtmParam : isTrackingParam;
  const params = queryParams(r.url.search);
  const removed = params.filter((p) => test(p.key)).map((p) => p.key);
  if (!removed.length) return { url: input.trim(), removed };
  return { url: withQuery(r.url, params.filter((p) => !test(p.key)).map((p) => p.raw)), removed };
}

/** Clean every URL in a block of text, one per line; other lines are kept unchanged. */
export function stripTrackingLines(text: string, mode: "utm" | "tracking"): { text: string; urls: number; changed: number; removed: number } {
  let urls = 0;
  let changed = 0;
  let removed = 0;
  const out = text.split(/\r?\n/).map((line) => {
    const r = line.trim() ? stripTracking(line, mode) : null;
    if (!r) return line;
    urls++;
    if (!r.removed.length) return line;
    changed++;
    removed += r.removed.length;
    return r.url;
  });
  return { text: out.join("\n"), urls, changed, removed };
}

const enc = (s: string) => encodeURIComponent(s);

/**
 * Append parameters to a base URL (or build a bare "?a=b" query when the base is empty).
 * Keys listed in `replace` (or matching it, if a function) are removed from the base first.
 */
export function buildUrl(base: string, pairs: { key: string; value: string }[], replace: (key: string) => boolean = () => false): string | null {
  const added = pairs.filter((p) => p.key.trim() !== "").map((p) => `${enc(p.key.trim())}=${enc(p.value)}`);
  const replaced = new Set(pairs.map((p) => p.key.trim()));
  const drop = (key: string) => replaced.has(key) || replace(key);
  if (!base.trim()) return added.length ? `?${added.join("&")}` : "";
  const r = toUrl(base);
  if (!r) return null;
  const kept = queryParams(r.url.search)
    .filter((p) => !drop(p.key))
    .map((p) => p.raw);
  return withQuery(r.url, [...kept, ...added]);
}

export const UTM_FIELDS = ["source", "medium", "campaign", "term", "content", "id"] as const;
export type UtmField = (typeof UTM_FIELDS)[number];

/** Campaign URL: existing utm_* parameters are replaced, everything else is kept. */
export function buildUtmUrl(base: string, values: Partial<Record<UtmField, string>>): string | null {
  if (!base.trim()) return null;
  const pairs = UTM_FIELDS.filter((f) => values[f]?.trim()).map((f) => ({ key: `utm_${f}`, value: values[f]!.trim() }));
  return buildUrl(base, pairs, isUtmParam);
}
