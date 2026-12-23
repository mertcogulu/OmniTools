/**
 * Email signature generator (unit-tested). Builds an HTML signature that email
 * programs accept: one table, inline styles only, web-safe fonts, no scripts,
 * no external images. Every value is HTML-escaped; links are made only from a
 * valid email address (mailto:), a phone number (tel:) and an http(s) website.
 */

export interface SignatureFields {
  name: string;
  title: string;
  company: string;
  phone: string;
  mobile: string;
  email: string;
  website: string;
  address: string;
}

export const SIGNATURE_FIELDS: (keyof SignatureFields)[] = ["name", "title", "company", "phone", "mobile", "email", "website", "address"];

export type SignatureLayout = "classic" | "bar" | "compact";
export const SIGNATURE_FONTS = {
  arial: "Arial, Helvetica, sans-serif",
  verdana: "Verdana, Geneva, sans-serif",
  tahoma: "Tahoma, Geneva, sans-serif",
  trebuchet: "'Trebuchet MS', Helvetica, sans-serif",
  georgia: "Georgia, 'Times New Roman', serif",
} as const;
export type SignatureFont = keyof typeof SIGNATURE_FONTS;

export interface SignatureStyle {
  layout: SignatureLayout;
  /** #rrggbb */
  accent: string;
  font: SignatureFont;
  size: 13 | 14 | 15;
}

export const DEFAULT_SIGNATURE_STYLE: SignatureStyle = { layout: "bar", accent: "#2563eb", font: "arial", size: 14 };
export const MAX_FIELD = 200;

export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** One plain address: no spaces, quotes, brackets or the ?, & and = that would add mailto: headers. */
const EMAIL = /^[^\s@<>"'()[\]\\,;:?&=]+@[^\s@<>"'()[\]\\,;:?&=]+\.[^\s@<>"'()[\]\\,;:?&=]+$/;

/** mailto: link target, or null if the text is not one plain email address. */
export function emailHref(email: string): string | null {
  const e = email.trim();
  return EMAIL.test(e) ? `mailto:${e}` : null;
}

/** tel: link target: a leading + and the digits, or null if there are fewer than 3 digits. */
export function phoneHref(phone: string): string | null {
  const p = phone.trim();
  const digits = p.replace(/\D/g, "");
  if (digits.length < 3 || /[^\d\s+().\-/]/.test(p)) return null;
  return `tel:${p.startsWith("+") ? "+" : ""}${digits}`;
}

/** An http(s) URL for the website (https:// is added when no scheme is given), or null. */
export function websiteHref(site: string): string | null {
  const s = site.trim();
  if (!s || /\s/.test(s)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(withScheme);
    if ((u.protocol !== "https:" && u.protocol !== "http:") || !u.hostname.includes(".")) return null;
    return u.href;
  } catch {
    return null;
  }
}

/** The website as shown: without the scheme and a lone trailing slash. */
export const websiteText = (site: string) => site.trim().replace(/^https?:\/\//i, "").replace(/\/$/, "");

const clean = (f: Partial<SignatureFields>): SignatureFields =>
  Object.fromEntries(SIGNATURE_FIELDS.map((k) => [k, (f[k] ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_FIELD)])) as unknown as SignatureFields;

export function isHexColor(c: string) {
  return /^#[0-9a-f]{6}$/i.test(c);
}

function link(text: string, href: string | null, color: string) {
  const t = escapeHtml(text);
  return href ? `<a href="${escapeHtml(href)}" style="color:${color};text-decoration:none;">${t}</a>` : t;
}

export interface SignatureLabels {
  phone: string;
  mobile: string;
  email: string;
  website: string;
}

/** HTML and plain-text versions of the signature; empty strings when no field is filled. */
export function buildSignature(fields: Partial<SignatureFields>, style: SignatureStyle, labels: SignatureLabels): { html: string; text: string } {
  const f = clean(fields);
  if (!SIGNATURE_FIELDS.some((k) => f[k])) return { html: "", text: "" };
  const accent = isHexColor(style.accent) ? style.accent.toLowerCase() : DEFAULT_SIGNATURE_STYLE.accent;
  const font = SIGNATURE_FONTS[style.font] ?? SIGNATURE_FONTS.arial;
  const size = [13, 14, 15].includes(style.size) ? style.size : 14;
  const muted = "#4b5563";

  const role = [f.title, f.company].filter(Boolean);
  const contacts: { label: string; html: string; text: string }[] = [];
  if (f.phone) contacts.push({ label: labels.phone, html: link(f.phone, phoneHref(f.phone), accent), text: f.phone });
  if (f.mobile) contacts.push({ label: labels.mobile, html: link(f.mobile, phoneHref(f.mobile), accent), text: f.mobile });
  if (f.email) contacts.push({ label: labels.email, html: link(f.email, emailHref(f.email), accent), text: f.email });
  if (f.website) contacts.push({ label: labels.website, html: link(websiteText(f.website), websiteHref(f.website), accent), text: websiteText(f.website) });

  const rows: string[] = [];
  if (f.name) rows.push(`<div style="font-size:${size + 3}px;font-weight:bold;color:#111827;">${escapeHtml(f.name)}</div>`);
  if (role.length) rows.push(`<div style="color:${muted};">${role.map(escapeHtml).join(" · ")}</div>`);
  if (contacts.length) {
    const gap = rows.length ? "margin-top:6px;" : "";
    if (style.layout === "compact") {
      rows.push(`<div${gap ? ` style="${gap}"` : ""}>${contacts.map((c) => c.html).join(` <span style="color:#9ca3af;">|</span> `)}</div>`);
    } else {
      contacts.forEach((c, i) => rows.push(`<div${i === 0 && gap ? ` style="${gap}"` : ""}><span style="color:${muted};">${escapeHtml(c.label)}:</span> ${c.html}</div>`));
    }
  }
  if (f.address) rows.push(`<div style="color:${muted};${contacts.length || rows.length ? "margin-top:4px;" : ""}">${escapeHtml(f.address)}</div>`);

  const cellStyle = style.layout === "bar" ? `border-left:3px solid ${accent};padding-left:12px;` : style.layout === "classic" ? `border-top:2px solid ${accent};padding-top:8px;` : "";
  const html =
    `<table cellpadding="0" cellspacing="0" border="0" role="presentation" style="border-collapse:collapse;font-family:${font};font-size:${size}px;line-height:1.45;color:#1f2937;">` +
    `<tr><td style="${cellStyle}">${rows.join("")}</td></tr></table>`;

  const textLines = [f.name, role.join(" · "), ...(style.layout === "compact" ? [contacts.map((c) => c.text).join(" | ")] : contacts.map((c) => `${c.label}: ${c.text}`)), f.address].filter(Boolean);
  return { html, text: textLines.join("\n") };
}
