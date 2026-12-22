/** Builds one canonical form of a URL: scheme, host, path, query and fragment normalised. */
import { trackerInfo } from "@/tools/url/tracking";

export interface CanonicalOptions {
  https: boolean;
  www: "keep" | "remove" | "add";
  slash: "keep" | "remove" | "add";
  /** Drop index.html, index.php and similar default documents. */
  dropIndex: boolean;
  query: "keep" | "tracking" | "all";
  sortQuery: boolean;
  /** Lower-case the path (only for sites whose paths are case-insensitive). */
  lowerPath: boolean;
}

export const DEFAULT_CANONICAL: CanonicalOptions = { https: true, www: "keep", slash: "keep", dropIndex: true, query: "tracking", sortQuery: false, lowerPath: false };

export type CanonicalChange = "https" | "www_removed" | "www_added" | "port" | "index" | "slash_removed" | "slash_added" | "tracking" | "query" | "sorted" | "fragment" | "lower" | "dot_segments" | "encoding";

export type CanonicalResult = { ok: true; input: string; url: string; changes: CanonicalChange[] } | { ok: false; input: string };

const INDEX = /\/(index|default)\.(html?|php|aspx?|jsp)$/i;
// Percent-encoded unreserved characters (RFC 3986 §2.3) are the same as the plain ones.
const UNRESERVED = /%(4[1-9A-F]|5[0-9A]|6[1-9A-F]|7[0-9A]|3[0-9]|2D|2E|5F|7E)/gi;

export function canonicalize(raw: string, o: CanonicalOptions): CanonicalResult {
  const input = raw.trim();
  let u: URL;
  try {
    u = new URL(input);
    if (!/^https?:$/.test(u.protocol)) throw new Error("scheme");
  } catch {
    return { ok: false, input };
  }
  const changes: CanonicalChange[] = [];
  // The URL parser already lower-cases the host, removes default ports and resolves dot
  // segments; report what it did so the result isn't surprising.
  const rawPath = input.replace(/^[a-z]+:\/\/[^/?#]*/i, "").split(/[?#]/)[0];
  if (/(^|\/)\.\.?(\/|$)/.test(rawPath)) changes.push("dot_segments");
  if (/:(80|443)(?=[/?#]|$)/.test(input.replace(/^[a-z]+:\/\//i, "").split(/[/?#]/)[0])) changes.push("port");
  if (o.https && u.protocol === "http:") {
    u.protocol = "https:";
    changes.push("https");
  }
  if (o.www === "remove" && u.hostname.startsWith("www.")) {
    u.hostname = u.hostname.slice(4);
    changes.push("www_removed");
  } else if (o.www === "add" && !u.hostname.startsWith("www.") && !/^[\d.]+$|^\[/.test(u.hostname) && u.hostname.includes(".")) {
    u.hostname = "www." + u.hostname;
    changes.push("www_added");
  }
  let path = u.pathname;
  const decoded = path.replace(UNRESERVED, (m) => String.fromCharCode(parseInt(m.slice(1), 16)));
  if (decoded !== path) {
    path = decoded;
    changes.push("encoding");
  }
  if (o.dropIndex && INDEX.test(path)) {
    path = path.replace(INDEX, "/");
    changes.push("index");
  }
  if (o.lowerPath && path !== path.toLowerCase()) {
    path = path.toLowerCase();
    changes.push("lower");
  }
  const last = path.split("/").pop() ?? "";
  if (o.slash === "remove" && path.length > 1 && path.endsWith("/")) {
    path = path.replace(/\/+$/, "") || "/";
    changes.push("slash_removed");
  } else if (o.slash === "add" && !path.endsWith("/") && !last.includes(".")) {
    // Paths that look like files (with an extension) keep their form.
    path += "/";
    changes.push("slash_added");
  }
  u.pathname = path;
  const params = [...u.searchParams.entries()];
  let kept = params;
  if (o.query === "all" && params.length) {
    kept = [];
    changes.push("query");
  } else if (o.query === "tracking") {
    kept = params.filter(([k]) => !trackerInfo(k));
    if (kept.length !== params.length) changes.push("tracking");
  }
  if (o.sortQuery && kept.length > 1) {
    const sorted = [...kept].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    if (sorted.some((p, i) => p !== kept[i])) changes.push("sorted");
    kept = sorted;
  }
  if (kept.length !== params.length || changes.includes("sorted")) u.search = kept.length ? "?" + new URLSearchParams(kept).toString() : "";
  if (u.hash) {
    u.hash = "";
    changes.push("fragment");
  }
  return { ok: true, input, url: u.href, changes };
}

export function canonicalizeAll(text: string, o: CanonicalOptions, max = 500): CanonicalResult[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, max)
    .map((l) => canonicalize(l, o));
}
