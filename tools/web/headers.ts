/**
 * Raw HTTP header blocks (as copied from browser developer tools, curl -i or a server log):
 * parsing, normalising and re-writing them as text, JSON or curl arguments.
 */

export interface Header {
  name: string;
  value: string;
  line: number;
}

export type HeaderProblem = { line: number; kind: "no_colon" | "bad_name" | "duplicate"; name?: string };

export interface ParsedHeaders {
  /** "HTTP/1.1 200 OK" or "GET /path HTTP/1.1", when the block starts with one. */
  startLine: string | null;
  kind: "request" | "response" | "unknown";
  headers: Header[];
  problems: HeaderProblem[];
}

// RFC 9110 token characters.
const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
// Headers that may appear more than once without being combined into one line.
const REPEATABLE = new Set(["set-cookie", "cookie", "via", "warning", "link", "accept", "cache-control", "vary", "www-authenticate", "proxy-authenticate", "forwarded", "x-forwarded-for", "content-security-policy", "alt-svc", "server-timing", "report-to", "nel"]);

export function parseHeaders(text: string): ParsedHeaders {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  const headers: Header[] = [];
  const problems: HeaderProblem[] = [];
  let startLine: string | null = null;
  let kind: ParsedHeaders["kind"] = "unknown";
  lines.forEach((raw, i) => {
    const line = i + 1;
    if (!raw.trim()) return;
    // HTTP/2 pseudo-headers as shown by developer tools, such as ":status: 200".
    const pseudo = /^:([a-z]+):?\s*(.*)$/.exec(raw.trim());
    if (/^HTTP\/\d(\.\d)?\s+\d{3}/i.test(raw.trim()) && !headers.length && !startLine) {
      startLine = raw.trim();
      kind = "response";
      return;
    }
    if (/^[A-Z]+\s+\S+\s+HTTP\/\d(\.\d)?$/.test(raw.trim()) && !headers.length && !startLine) {
      startLine = raw.trim();
      kind = "request";
      return;
    }
    if (pseudo) {
      if (pseudo[1] === "status") kind = "response";
      if (pseudo[1] === "method" || pseudo[1] === "path") kind = "request";
      headers.push({ name: `:${pseudo[1]}`, value: pseudo[2].trim(), line });
      return;
    }
    // Obsolete line folding: a line starting with whitespace continues the previous value.
    if (/^[ \t]/.test(raw) && headers.length) {
      headers[headers.length - 1].value += " " + raw.trim();
      return;
    }
    const colon = raw.indexOf(":");
    if (colon <= 0) {
      problems.push({ line, kind: "no_colon" });
      return;
    }
    const name = raw.slice(0, colon).trim();
    if (!TOKEN.test(name)) problems.push({ line, kind: "bad_name", name });
    headers.push({ name, value: raw.slice(colon + 1).trim(), line });
  });
  const seen = new Map<string, number>();
  for (const h of headers) {
    const key = h.name.toLowerCase();
    if (seen.has(key) && !REPEATABLE.has(key) && !key.startsWith(":")) problems.push({ line: h.line, kind: "duplicate", name: h.name });
    seen.set(key, h.line);
  }
  if (kind === "unknown") {
    const names = new Set(headers.map((h) => h.name.toLowerCase()));
    if (["host", "user-agent", "accept", "cookie", "referer"].some((n) => names.has(n))) kind = "request";
    else if (["server", "set-cookie", "content-length", "date", "etag", "last-modified", "strict-transport-security"].some((n) => names.has(n))) kind = "response";
  }
  return { startLine, kind, headers, problems };
}

/** "content-type" → "Content-Type"; well-known odd spellings kept. */
export function canonicalName(name: string): string {
  const special: Record<string, string> = { etag: "ETag", "www-authenticate": "WWW-Authenticate", te: "TE", dnt: "DNT", "content-md5": "Content-MD5", "x-xss-protection": "X-XSS-Protection", "x-ua-compatible": "X-UA-Compatible", nel: "NEL" };
  const lower = name.toLowerCase();
  if (lower.startsWith(":")) return lower;
  return special[lower] ?? lower.replace(/(^|-)([a-z])/g, (_, d: string, c: string) => d + c.toUpperCase());
}

export interface FormatOptions {
  output: "text" | "json" | "curl" | "fetch";
  nameCase: "keep" | "canonical" | "lower";
  sort: boolean;
  /** Drop HTTP/2 pseudo-headers (":status", ":path" …). */
  dropPseudo: boolean;
}

function applyName(name: string, c: FormatOptions["nameCase"]) {
  return c === "canonical" ? canonicalName(name) : c === "lower" ? name.toLowerCase() : name;
}

const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

export function formatHeaders(p: ParsedHeaders, o: FormatOptions): string {
  let list = p.headers.filter((h) => !(o.dropPseudo && h.name.startsWith(":"))).map((h) => ({ name: applyName(h.name, o.nameCase), value: h.value }));
  if (o.sort) list = [...list].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  switch (o.output) {
    case "text":
      return [...(p.startLine ? [p.startLine] : []), ...list.map((h) => `${h.name}: ${h.value}`)].join("\n");
    case "json": {
      const obj: Record<string, string | string[]> = {};
      for (const h of list) {
        const prev = obj[h.name];
        obj[h.name] = prev === undefined ? h.value : Array.isArray(prev) ? [...prev, h.value] : [prev, h.value];
      }
      return JSON.stringify(obj, null, 2);
    }
    case "curl":
      return list
        .filter((h) => !h.name.startsWith(":"))
        .map((h) => `-H ${shellQuote(`${h.name}: ${h.value}`)}`)
        .join(" \\\n");
    case "fetch": {
      // fetch() combines repeated names with ", " (Set-Cookie can't be set from fetch anyway).
      const obj: Record<string, string> = {};
      for (const h of list.filter((x) => !x.name.startsWith(":"))) obj[h.name] = obj[h.name] === undefined ? h.value : `${obj[h.name]}, ${h.value}`;
      return `headers: ${JSON.stringify(obj, null, 2)}`;
    }
  }
}

export type SecurityHeader = "strict-transport-security" | "content-security-policy" | "x-content-type-options" | "frame-protection" | "referrer-policy" | "permissions-policy";
export const SECURITY_HEADERS: SecurityHeader[] = ["strict-transport-security", "content-security-policy", "x-content-type-options", "frame-protection", "referrer-policy", "permissions-policy"];

/** Which common response security headers are present. Clickjacking protection counts X-Frame-Options or CSP frame-ancestors. */
export function securityCheck(p: ParsedHeaders): Record<SecurityHeader, boolean> {
  const has = (n: string) => p.headers.some((h) => h.name.toLowerCase() === n && h.value.trim() !== "");
  const csp = p.headers.filter((h) => h.name.toLowerCase() === "content-security-policy").map((h) => h.value.toLowerCase());
  return {
    "strict-transport-security": has("strict-transport-security"),
    "content-security-policy": csp.length > 0,
    "x-content-type-options": p.headers.some((h) => h.name.toLowerCase() === "x-content-type-options" && h.value.trim().toLowerCase() === "nosniff"),
    "frame-protection": has("x-frame-options") || csp.some((v) => /(^|;)\s*frame-ancestors\s/.test(v)),
    "referrer-policy": has("referrer-policy"),
    "permissions-policy": has("permissions-policy"),
  };
}
