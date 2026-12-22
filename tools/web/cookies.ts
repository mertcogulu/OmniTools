/**
 * Set-Cookie and Cookie header inspection, following RFC 6265 parsing and the rules browsers
 * apply on top of it (SameSite defaults, cookie prefixes, the 400-day expiry cap).
 */

export type SameSite = "Strict" | "Lax" | "None";

export interface SetCookie {
  line: number;
  name: string;
  value: string;
  expires: Date | null;
  expiresRaw: string | null;
  maxAge: number | null;
  domain: string | null;
  path: string | null;
  secure: boolean;
  httpOnly: boolean;
  sameSite: SameSite | null;
  sameSiteRaw: string | null;
  partitioned: boolean;
  priority: string | null;
  unknown: string[];
}

export type CookieIssue =
  | "samesite_none_insecure"
  | "samesite_missing"
  | "samesite_invalid"
  | "secure_prefix"
  | "host_prefix"
  | "partitioned_insecure"
  | "not_secure"
  | "not_httponly"
  | "bad_expires"
  | "bad_max_age"
  | "deletes"
  | "capped"
  | "both_expiry"
  | "domain_dot"
  | "bad_name"
  | "empty_name";

/** Severity: "error" means browsers reject or ignore the cookie; "warn" is risky; "info" is a note. */
export const ISSUE_LEVEL: Record<CookieIssue, "error" | "warn" | "info"> = {
  samesite_none_insecure: "error",
  secure_prefix: "error",
  host_prefix: "error",
  partitioned_insecure: "error",
  empty_name: "error",
  bad_name: "error",
  samesite_missing: "warn",
  samesite_invalid: "warn",
  not_secure: "warn",
  bad_expires: "warn",
  bad_max_age: "warn",
  not_httponly: "info",
  deletes: "info",
  capped: "info",
  both_expiry: "info",
  domain_dot: "info",
};

const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
export const MAX_AGE_CAP_DAYS = 400;

/** Parses one Set-Cookie value (with or without the "Set-Cookie:" prefix). */
export function parseSetCookie(raw: string, line = 1): SetCookie {
  const text = raw.replace(/^\s*set-cookie\s*:\s*/i, "").trim();
  const [pair, ...attrs] = text.split(";");
  const eq = pair.indexOf("=");
  const c: SetCookie = {
    line,
    name: eq >= 0 ? pair.slice(0, eq).trim() : "",
    value: (eq >= 0 ? pair.slice(eq + 1) : pair).trim(),
    expires: null,
    expiresRaw: null,
    maxAge: null,
    domain: null,
    path: null,
    secure: false,
    httpOnly: false,
    sameSite: null,
    sameSiteRaw: null,
    partitioned: false,
    priority: null,
    unknown: [],
  };
  for (const a of attrs) {
    const i = a.indexOf("=");
    const key = (i >= 0 ? a.slice(0, i) : a).trim().toLowerCase();
    const val = i >= 0 ? a.slice(i + 1).trim() : "";
    if (!key) continue;
    switch (key) {
      case "expires": {
        c.expiresRaw = val;
        const t = Date.parse(val);
        c.expires = Number.isNaN(t) ? null : new Date(t);
        break;
      }
      case "max-age":
        c.maxAge = /^-?\d+$/.test(val) ? Number(val) : Number.NaN;
        break;
      case "domain":
        c.domain = val || null;
        break;
      case "path":
        c.path = val || null;
        break;
      case "secure":
        c.secure = true;
        break;
      case "httponly":
        c.httpOnly = true;
        break;
      case "samesite": {
        c.sameSiteRaw = val;
        const v = val.toLowerCase();
        c.sameSite = v === "strict" ? "Strict" : v === "lax" ? "Lax" : v === "none" ? "None" : null;
        break;
      }
      case "partitioned":
        c.partitioned = true;
        break;
      case "priority":
        c.priority = val;
        break;
      default:
        c.unknown.push(a.trim());
    }
  }
  return c;
}

export type Expiry = { kind: "session" } | { kind: "delete" } | { kind: "at"; date: Date; capped: boolean; from: "max-age" | "expires" };

/** When the cookie expires, as a browser would decide at `now`. Max-Age wins over Expires. */
export function expiry(c: SetCookie, now: number): Expiry {
  const cap = now + MAX_AGE_CAP_DAYS * 86_400_000;
  if (c.maxAge !== null && Number.isFinite(c.maxAge)) {
    if (c.maxAge <= 0) return { kind: "delete" };
    const at = now + c.maxAge * 1000;
    return { kind: "at", date: new Date(Math.min(at, cap)), capped: at > cap, from: "max-age" };
  }
  if (c.expires) {
    const at = c.expires.getTime();
    if (at <= now) return { kind: "delete" };
    return { kind: "at", date: new Date(Math.min(at, cap)), capped: at > cap, from: "expires" };
  }
  return { kind: "session" };
}

export function cookieIssues(c: SetCookie, now: number): CookieIssue[] {
  const out: CookieIssue[] = [];
  if (!c.name) out.push("empty_name");
  else if (!TOKEN.test(c.name)) out.push("bad_name");
  if (c.sameSite === "None" && !c.secure) out.push("samesite_none_insecure");
  if (c.name.startsWith("__Secure-") && !c.secure) out.push("secure_prefix");
  if (c.name.startsWith("__Host-") && (!c.secure || c.domain !== null || c.path !== "/")) out.push("host_prefix");
  if (c.partitioned && !c.secure) out.push("partitioned_insecure");
  if (c.sameSiteRaw === null) out.push("samesite_missing");
  else if (c.sameSite === null) out.push("samesite_invalid");
  if (!c.secure && !out.includes("samesite_none_insecure")) out.push("not_secure");
  if (!c.httpOnly) out.push("not_httponly");
  if (c.expiresRaw !== null && c.expires === null) out.push("bad_expires");
  if (c.maxAge !== null && !Number.isFinite(c.maxAge)) out.push("bad_max_age");
  if (c.maxAge !== null && Number.isFinite(c.maxAge) && c.expires) out.push("both_expiry");
  const e = expiry(c, now);
  if (e.kind === "delete") out.push("deletes");
  if (e.kind === "at" && e.capped) out.push("capped");
  if (c.domain?.startsWith(".")) out.push("domain_dot");
  return out;
}

export interface CookiePair {
  name: string;
  value: string;
  duplicate: boolean;
}

/** Parses a request "Cookie:" header: name=value pairs separated by semicolons. */
export function parseCookieHeader(raw: string): CookiePair[] {
  const text = raw.replace(/^\s*cookie\s*:\s*/i, "");
  const seen = new Set<string>();
  return text
    .split(";")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const i = p.indexOf("=");
      const name = i >= 0 ? p.slice(0, i).trim() : "";
      const pair = { name, value: (i >= 0 ? p.slice(i + 1) : p).trim(), duplicate: seen.has(name) };
      seen.add(name);
      return pair;
    });
}

export type CookieInput = { kind: "set-cookie"; cookies: SetCookie[] } | { kind: "cookie"; pairs: CookiePair[] } | { kind: "empty" };

/**
 * Decides what was pasted. A line starting with "Cookie:" is a request header; otherwise each
 * non-empty line is one Set-Cookie value (the "Set-Cookie:" prefix is optional).
 */
export function inspectCookies(text: string): CookieInput {
  const lines = text.split(/\r?\n/).map((l, i) => ({ l: l.trim(), n: i + 1 })).filter((x) => x.l);
  if (!lines.length) return { kind: "empty" };
  if (lines.length === 1 && /^cookie\s*:/i.test(lines[0].l)) return { kind: "cookie", pairs: parseCookieHeader(lines[0].l) };
  return { kind: "set-cookie", cookies: lines.slice(0, 200).map((x) => parseSetCookie(x.l, x.n)) };
}
