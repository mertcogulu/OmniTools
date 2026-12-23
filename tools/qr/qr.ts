/**
 * QR code generation (unit-tested). Encoding is done by qrcode-generator
 * 2.0.4 (MIT, Kazuhiko Arase); this module builds the content, encodes text
 * as UTF-8 (the library's default keeps only the low byte of each
 * character), and draws the modules as SVG or onto a canvas.
 * "QR Code" is a registered trademark of DENSO WAVE INCORPORATED.
 */
import qrcode from "qrcode-generator";
import { ToolError } from "@/lib/validation/errors";

export type ErrorCorrection = "L" | "M" | "Q" | "H";

export interface QrMatrix {
  /** Modules per side, without the quiet zone. */
  size: number;
  dark: boolean[][];
}

const utf8 = new TextEncoder();
qrcode.stringToBytes = (s: string) => Array.from(utf8.encode(s));

/** Encode `text`; throws `qr_too_long` when it doesn't fit even the largest code. */
export function makeQr(text: string, ecc: ErrorCorrection): QrMatrix {
  const qr = qrcode(0, ecc);
  try {
    qr.addData(text, "Byte");
    qr.make();
  } catch (err) {
    throw new ToolError("qr_too_long", { detail: String(err) });
  }
  const size = qr.getModuleCount();
  const dark = Array.from({ length: size }, (_, r) => Array.from({ length: size }, (_, c) => qr.isDark(r, c)));
  return { size, dark };
}

// ── Content ────────────────────────────────────────────────────────────────

export type WifiSecurity = "WPA" | "WEP" | "nopass";

/** Backslash-escape the characters the Wi-Fi QR format reserves. */
const wifiEscape = (s: string) => s.replace(/([\\;,:"])/g, "\\$1");

/** The de-facto Wi-Fi network format that phone cameras understand. */
export function wifiPayload(ssid: string, password: string, security: WifiSecurity, hidden: boolean): string {
  let s = `WIFI:T:${security};S:${wifiEscape(ssid)};`;
  if (security !== "nopass") s += `P:${wifiEscape(password)};`;
  if (hidden) s += "H:true;";
  return `${s};`;
}

/** mailto: with optional subject and body, percent-encoded. */
export function emailPayload(to: string, subject: string, body: string): string {
  const params = [subject && `subject=${encodeURIComponent(subject)}`, body && `body=${encodeURIComponent(body)}`].filter(Boolean);
  return `mailto:${to.trim()}${params.length ? `?${params.join("&")}` : ""}`;
}

/** tel: with only the characters dialers accept. */
export function phonePayload(number: string): string {
  return `tel:${number.replace(/[^\d+*#]/g, "")}`;
}

/** SMSTO:number:message, the form phone cameras turn into a ready-to-send text. */
export function smsPayload(number: string, message: string): string {
  return `SMSTO:${number.replace(/[^\d+*#]/g, "")}:${message}`;
}

/** vCard 3.0 text escaping: backslash, comma, semicolon and line breaks. */
const vEscape = (s: string) => s.trim().replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\r?\n/g, "\\n");

export interface VCardFields {
  firstName: string;
  lastName: string;
  organization: string;
  title: string;
  mobile: string;
  workPhone: string;
  email: string;
  website: string;
  street: string;
  city: string;
  region: string;
  postcode: string;
  country: string;
  note: string;
  /** YYYY-MM-DD. */
  birthday: string;
}

/** The order the contact fields are shown in. */
export const VCARD_FIELD_ORDER: (keyof VCardFields)[] = ["firstName", "lastName", "organization", "title", "mobile", "workPhone", "email", "website", "street", "city", "region", "postcode", "country", "birthday", "note"];

/** A vCard 3.0 contact (CRLF line endings, as the standard asks). Empty fields are left out. */
export function vcardPayload(f: Partial<VCardFields>): string {
  const v = (k: keyof VCardFields) => vEscape(f[k] ?? "");
  const lines = ["BEGIN:VCARD", "VERSION:3.0", `N:${v("lastName")};${v("firstName")};;;`];
  const full = [f.firstName, f.lastName].map((x) => (x ?? "").trim()).filter(Boolean).join(" ") || (f.organization ?? "").trim();
  lines.push(`FN:${vEscape(full)}`);
  if (v("organization")) lines.push(`ORG:${v("organization")}`);
  if (v("title")) lines.push(`TITLE:${v("title")}`);
  if (v("mobile")) lines.push(`TEL;TYPE=CELL:${v("mobile")}`);
  if (v("workPhone")) lines.push(`TEL;TYPE=WORK,VOICE:${v("workPhone")}`);
  if (v("email")) lines.push(`EMAIL;TYPE=INTERNET:${v("email")}`);
  if (v("website")) lines.push(`URL:${v("website")}`);
  const adr = (["street", "city", "region", "postcode", "country"] as const).map(v);
  if (adr.some(Boolean)) lines.push(`ADR;TYPE=WORK:;;${adr.join(";")}`);
  if (/^\d{4}-\d{2}-\d{2}$/.test((f.birthday ?? "").trim())) lines.push(`BDAY:${f.birthday!.trim()}`);
  if (v("note")) lines.push(`NOTE:${v("note")}`);
  lines.push("END:VCARD");
  return lines.join("\r\n");
}

/**
 * Fold content lines longer than 75 octets (RFC 2425/6350): CRLF and one space,
 * never splitting a UTF-8 character. Used for .vcf files; QR codes keep lines whole.
 */
export function foldLines(text: string): string {
  const enc = new TextEncoder();
  return text
    .split("\r\n")
    .map((line) => {
      if (enc.encode(line).length <= 75) return line;
      const parts: string[] = [];
      let cur = "";
      let bytes = 0;
      for (const ch of line) {
        const n = enc.encode(ch).length;
        // The first line holds 75 octets; continuation lines 74 after the leading space.
        if (bytes + n > (parts.length ? 74 : 75)) {
          parts.push(cur);
          cur = "";
          bytes = 0;
        }
        cur += ch;
        bytes += n;
      }
      parts.push(cur);
      return parts.join("\r\n ");
    })
    .join("\r\n");
}

/** iCalendar text escaping. */
const icsEscape = (s: string) => s.trim().replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\r?\n/g, "\\n");

export interface EventFields {
  title: string;
  /** "YYYY-MM-DDTHH:MM" (local time) or "YYYY-MM-DD" when all day. */
  start: string;
  end: string;
  allDay: boolean;
  location: string;
  description: string;
}

const compact = (s: string) => s.replace(/[-:]/g, "");
/** "2026-12-24" + 1 day → "20261225". */
function nextDay(date: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + 1));
  return `${t.getUTCFullYear()}${String(t.getUTCMonth() + 1).padStart(2, "0")}${String(t.getUTCDate()).padStart(2, "0")}`;
}

/**
 * A calendar event (VEVENT) that phone cameras offer to add to the calendar.
 * Times are "floating": they mean the same clock time wherever it is opened.
 * Returns null while the start is missing or the end is before the start.
 */
export function eventPayload(e: EventFields): string | null {
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
  const dateTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
  const lines = ["BEGIN:VEVENT", `SUMMARY:${icsEscape(e.title)}`];
  if (e.allDay) {
    const start = e.start.slice(0, 10);
    const end = (e.end || e.start).slice(0, 10);
    if (!dateOnly.test(start) || !dateOnly.test(end) || end < start) return null;
    lines.push(`DTSTART;VALUE=DATE:${compact(start)}`, `DTEND;VALUE=DATE:${nextDay(end)}`);
  } else {
    if (!dateTime.test(e.start)) return null;
    const end = e.end || e.start;
    if (!dateTime.test(end) || end < e.start) return null;
    lines.push(`DTSTART:${compact(e.start)}00`, `DTEND:${compact(end)}00`);
  }
  if (e.location.trim()) lines.push(`LOCATION:${icsEscape(e.location)}`);
  if (e.description.trim()) lines.push(`DESCRIPTION:${icsEscape(e.description)}`);
  lines.push("END:VEVENT");
  return lines.join("\r\n");
}

// ── Drawing ────────────────────────────────────────────────────────────────

export interface DrawOptions {
  /** Quiet zone in modules (the standard asks for 4). */
  margin: number;
  foreground: string;
  background: string;
}

/** A compact SVG: one path, one horizontal run of dark modules per segment. */
export function toSvg(m: QrMatrix, { margin, foreground, background }: DrawOptions): string {
  const total = m.size + margin * 2;
  let d = "";
  for (let r = 0; r < m.size; r++) {
    for (let c = 0; c < m.size; c++) {
      if (!m.dark[r][c]) continue;
      let run = 1;
      while (c + run < m.size && m.dark[r][c + run]) run++;
      d += `M${c + margin} ${r + margin}h${run}v1h-${run}z`;
      c += run - 1;
    }
  }
  // Colours come from <input type="color"> (always #rrggbb); checked again here.
  const color = (s: string) => (/^#[0-9a-f]{6}$/i.test(s) ? s : "#000000");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges">` +
    `<rect width="${total}" height="${total}" fill="${color(background)}"/>` +
    `<path d="${d}" fill="${color(foreground)}"/></svg>`
  );
}

/** Pixels per module for a PNG close to `targetPx` wide; whole pixels keep edges sharp. */
export function moduleScale(m: QrMatrix, margin: number, targetPx: number): number {
  return Math.max(1, Math.round(targetPx / (m.size + margin * 2)));
}

export function drawToCanvas(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, m: QrMatrix, scale: number, o: DrawOptions): void {
  const total = (m.size + o.margin * 2) * scale;
  ctx.fillStyle = o.background;
  ctx.fillRect(0, 0, total, total);
  ctx.fillStyle = o.foreground;
  for (let r = 0; r < m.size; r++)
    for (let c = 0; c < m.size; c++) if (m.dark[r][c]) ctx.fillRect((c + o.margin) * scale, (r + o.margin) * scale, scale, scale);
}

// ── Colours ────────────────────────────────────────────────────────────────

function luminance(hex: string): number {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}

/** WCAG contrast ratio of two #rrggbb colours (1–21). */
export function contrastRatio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/**
 * Scanners need dark modules on a light background with clear contrast;
 * many can't read light-on-dark codes at all.
 */
export function colourProblem(foreground: string, background: string): "inverted" | "low_contrast" | null {
  if (luminance(foreground) > luminance(background)) return "inverted";
  if (contrastRatio(foreground, background) < 4) return "low_contrast";
  return null;
}
