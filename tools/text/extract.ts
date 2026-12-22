/**
 * Extract email addresses, URLs and phone-number candidates from free text
 * (unit-tested). Patterns are deliberately practical rather than RFC-complete:
 * they find what people write in documents, mail and exports, trim the
 * punctuation that surrounds them in prose, and de-duplicate.
 */

export interface ExtractOptions {
  unique: boolean;
  sort: boolean;
}

function finish<T>(items: T[], key: (x: T) => string, label: (x: T) => string, o: ExtractOptions): T[] {
  let out = items;
  if (o.unique) {
    const seen = new Set<string>();
    out = out.filter((x) => {
      const k = key(x);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
  if (o.sort) {
    const c = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
    out = [...out].sort((a, b) => c.compare(label(a), label(b)));
  }
  return out;
}

/* --------------------------------- Emails --------------------------------- */

export interface EmailHit {
  email: string;
  domain: string;
}

const EMAIL = /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}](?:[\p{L}\p{N}._%+-]{0,62}[\p{L}\p{N}_%+-])?@(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.)+\p{L}{2,24}(?![\p{L}\p{N}-]|\.[\p{L}\p{N}])/gu;

export function extractEmails(text: string, o: ExtractOptions & { lowercase: boolean }): EmailHit[] {
  const hits: EmailHit[] = [];
  for (const m of text.matchAll(EMAIL)) {
    const raw = m[0];
    if (raw.includes("..")) continue;
    const at = raw.lastIndexOf("@");
    const domain = raw.slice(at + 1).toLowerCase();
    const email = o.lowercase ? raw.toLowerCase() : raw.slice(0, at + 1) + domain;
    hits.push({ email, domain });
  }
  return finish(hits, (h) => h.email.toLowerCase(), (h) => h.email, o);
}

/* ---------------------------------- URLs ---------------------------------- */

export interface UrlHit {
  url: string;
  host: string;
}

const URL_RE = /(?<![\p{L}\p{N}@])(?:https?:\/\/|www\.)[^\s<>"'` ‘-‟]+/giu;
const CLOSERS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

function trimUrl(raw: string): string {
  let s = raw;
  for (;;) {
    const last = s[s.length - 1];
    if (/[.,;:!?*]/.test(last)) {
      s = s.slice(0, -1);
      continue;
    }
    const open = CLOSERS[last];
    // Keep a closing bracket only when it balances one inside the URL, as in Wikipedia links.
    if (open && s.split(open).length <= s.split(last).length - 1) {
      s = s.slice(0, -1);
      continue;
    }
    return s;
  }
}

export function extractUrls(text: string, o: ExtractOptions & { hostsOnly: boolean }): UrlHit[] {
  const hits: UrlHit[] = [];
  for (const m of text.matchAll(URL_RE)) {
    const raw = trimUrl(m[0]);
    const full = /^www\./i.test(raw) ? `https://${raw}` : raw;
    let u: URL;
    try {
      u = new URL(full);
    } catch {
      continue;
    }
    if (!u.hostname.includes(".") && u.hostname !== "localhost") continue;
    hits.push({ url: o.hostsOnly ? u.hostname : raw, host: u.hostname });
  }
  return finish(hits, (h) => (o.hostsOnly ? h.host : h.url), (h) => h.url, o);
}

/* --------------------------------- Phones --------------------------------- */

export interface PhoneHit {
  raw: string;
  /** "+905321234567" when an international prefix was written, otherwise digits only. */
  normalized: string;
  international: boolean;
  digits: number;
}

export const PHONE_MIN_DIGITS = 7;
export const PHONE_MAX_DIGITS = 15;

const PHONE = /(?<![\p{L}\p{N}+])(?:\+|00)?\(?\d[\d \t().\-/]{4,22}\d(?![\p{L}\p{N}])/gu;
const DATE = /^\d{1,4}([.\-/])\d{1,2}\1\d{1,4}$/;
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const DECIMAL = /^\d+[.,]\d+$/;

export function extractPhones(text: string, o: ExtractOptions): PhoneHit[] {
  const hits: PhoneHit[] = [];
  for (const m of text.matchAll(PHONE)) {
    const raw = m[0].trim();
    if (DATE.test(raw) || IPV4.test(raw) || DECIMAL.test(raw)) continue;
    // Unbalanced parentheses mean the match cut through other text.
    if ((raw.match(/\(/g) ?? []).length !== (raw.match(/\)/g) ?? []).length) continue;
    // Several spaces in a row or a tab usually separate table columns, not phone groups.
    if (/\s{2,}|\t/.test(raw)) continue;
    const digits = raw.replace(/\D/g, "");
    const international = raw.startsWith("+") || raw.startsWith("00");
    const national = international && raw.startsWith("00") ? digits.slice(2) : digits;
    if (national.length < PHONE_MIN_DIGITS || national.length > PHONE_MAX_DIGITS) continue;
    hits.push({ raw, normalized: international ? `+${national}` : national, international, digits: national.length });
  }
  return finish(hits, (h) => h.normalized, (h) => h.normalized, o);
}
