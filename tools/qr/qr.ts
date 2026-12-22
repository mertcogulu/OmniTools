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
