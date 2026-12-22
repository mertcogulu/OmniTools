/** Colour parsing, conversion between HEX, RGB and HSL, and WCAG 2 contrast. */
export interface RGBA {
  r: number; // 0–255, may be fractional
  g: number;
  b: number;
  a: number; // 0–1
}

export interface HSLA {
  h: number; // 0–360
  s: number; // 0–100
  l: number; // 0–100
  a: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const NUM = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?`;

function parseAlpha(s: string | undefined): number | null {
  if (s === undefined) return 1;
  const m = new RegExp(`^(${NUM})(%?)$`, "i").exec(s.trim());
  if (!m) return null;
  return clamp(Number(m[1]) / (m[2] ? 100 : 1), 0, 1);
}

/** Split "a, b, c / d" or "a b c / d" (modern and legacy CSS syntax) into parts. */
function args(inner: string): { parts: string[]; alpha?: string } | null {
  const s = inner.trim();
  if (s.includes(",")) {
    const parts = s.split(",").map((p) => p.trim());
    if (parts.length === 4) return { parts: parts.slice(0, 3), alpha: parts[3] };
    return parts.length === 3 ? { parts } : null;
  }
  const [main, alpha, extra] = s.split("/");
  if (extra !== undefined) return null;
  const parts = main.trim().split(/\s+/);
  return parts.length === 3 ? { parts, alpha: alpha?.trim() } : null;
}

function parseHue(s: string): number | null {
  const m = new RegExp(`^(${NUM})(deg|grad|rad|turn)?$`, "i").exec(s);
  if (!m) return null;
  const v = Number(m[1]);
  const unit = (m[2] ?? "deg").toLowerCase();
  const deg = unit === "deg" ? v : unit === "grad" ? v * 0.9 : unit === "rad" ? (v * 180) / Math.PI : v * 360;
  return ((deg % 360) + 360) % 360;
}

/**
 * Parse #rgb, #rgba, #rrggbb, #rrggbbaa (the # is optional), rgb()/rgba() and
 * hsl()/hsla() in legacy (commas) or modern (spaces, "/ alpha") syntax, or three
 * bare numbers as R G B.
 */
export function parseColor(input: string): RGBA | null {
  const s = input.trim().toLowerCase().replace(/;$/, "");
  const hex = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s);
  if (hex) {
    let h = hex[1];
    if (h.length <= 4) h = [...h].map((c) => c + c).join("");
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? Math.round((n(6) / 255) * 1000) / 1000 : 1 };
  }
  const fn = /^(rgba?|hsla?)\((.*)\)$/.exec(s);
  const bare = !fn && /^[\d.\s,%]+$/.test(s) ? s : null;
  const kind = fn ? fn[1].slice(0, 3) : bare ? "rgb" : null;
  const a = args(fn ? fn[2] : (bare ?? ""));
  if (!kind || !a) return null;
  const alpha = parseAlpha(a.alpha);
  if (alpha === null) return null;
  if (kind === "rgb") {
    const ch = a.parts.map((p) => {
      const m = new RegExp(`^(${NUM})(%?)$`).exec(p);
      return m ? clamp(m[2] ? (Number(m[1]) * 255) / 100 : Number(m[1]), 0, 255) : null;
    });
    if (ch.some((v) => v === null)) return null;
    return { r: ch[0]!, g: ch[1]!, b: ch[2]!, a: alpha };
  }
  const h = parseHue(a.parts[0]);
  const pct = a.parts.slice(1).map((p) => {
    const m = new RegExp(`^(${NUM})%?$`).exec(p);
    return m ? clamp(Number(m[1]), 0, 100) : null;
  });
  if (h === null || pct.some((v) => v === null)) return null;
  return hslToRgb({ h, s: pct[0]!, l: pct[1]!, a: alpha });
}

export function rgbToHsl({ r, g, b, a }: RGBA): HSLA {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === R) h = ((G - B) / d) % 6;
    else if (max === G) h = (B - R) / d + 2;
    else h = (R - G) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s: s * 100, l: l * 100, a };
}

export function hslToRgb({ h, s, l, a }: HSLA): RGBA {
  const S = s / 100;
  const L = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const c = S * Math.min(L, 1 - L);
  const f = (n: number) => (L - c * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))) * 255;
  return { r: f(0), g: f(8), b: f(4), a };
}

const byte = (v: number) => Math.round(clamp(v, 0, 255));
const hex2 = (v: number) => byte(v).toString(16).padStart(2, "0");
const trim = (v: number, digits: number) => String(Number(v.toFixed(digits)));

export function toHex(c: RGBA, upper = false): string {
  const s = `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}${c.a < 1 ? hex2(c.a * 255) : ""}`;
  return upper ? s.toUpperCase() : s;
}

export function toRgbString(c: RGBA, legacy = false): string {
  const [r, g, b] = [byte(c.r), byte(c.g), byte(c.b)];
  if (legacy) return c.a < 1 ? `rgba(${r}, ${g}, ${b}, ${trim(c.a, 3)})` : `rgb(${r}, ${g}, ${b})`;
  return c.a < 1 ? `rgb(${r} ${g} ${b} / ${trim(c.a * 100, 1)}%)` : `rgb(${r} ${g} ${b})`;
}

export function toHslString(c: RGBA, legacy = false): string {
  // Round the RGB channels first, so HEX, RGB and HSL describe the same colour.
  const { h, s, l } = rgbToHsl({ r: byte(c.r), g: byte(c.g), b: byte(c.b), a: c.a });
  const [H, S, L] = [trim(h, 1), trim(s, 1), trim(l, 1)];
  if (legacy) return c.a < 1 ? `hsla(${H}, ${S}%, ${L}%, ${trim(c.a, 3)})` : `hsl(${H}, ${S}%, ${L}%)`;
  return c.a < 1 ? `hsl(${H} ${S}% ${L}% / ${trim(c.a * 100, 1)}%)` : `hsl(${H} ${S}% ${L}%)`;
}

/** WCAG 2 relative luminance of an opaque sRGB colour. */
export function luminance({ r, g, b }: RGBA): number {
  const lin = (v: number) => {
    const c = byte(v) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** Paint `top` (with its alpha) over an opaque `bottom`. */
export function composite(top: RGBA, bottom: RGBA): RGBA {
  const mix = (t: number, b: number) => t * top.a + b * (1 - top.a);
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a: 1 };
}

export const WHITE: RGBA = { r: 255, g: 255, b: 255, a: 1 };

/** Contrast ratio (1–21) of text over a background; transparent colours are flattened first. */
export function contrastRatio(text: RGBA, background: RGBA): number {
  const bg = background.a < 1 ? composite(background, WHITE) : background;
  const fg = text.a < 1 ? composite(text, bg) : text;
  const [a, b] = [luminance(fg), luminance(bg)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** The ratio cut to two decimals, never rounded up, so a failing 4.499 never reads "4.50". */
export const formatRatio = (ratio: number) => (Math.floor(ratio * 100) / 100).toFixed(2);

export const WCAG_LEVELS = [
  { id: "aaNormal", min: 4.5 },
  { id: "aaLarge", min: 3 },
  { id: "aaaNormal", min: 7 },
  { id: "aaaLarge", min: 4.5 },
  { id: "ui", min: 3 },
] as const;

/**
 * The text colour closest in lightness to `text` (same hue and saturation)
 * that reaches `target` against `background`, or null if none does.
 */
export function suggestText(text: RGBA, background: RGBA, target: number): RGBA | null {
  const hsl = rgbToHsl({ ...text, a: 1 });
  const ok = (l: number) => contrastRatio(roundRgb(hslToRgb({ ...hsl, l })), background) >= target;
  let best: number | null = null;
  for (const dir of [-1, 1]) {
    const end = dir < 0 ? 0 : 100;
    if (!ok(end)) continue;
    // Binary search between the current lightness and the end that passes.
    let lo = hsl.l;
    let hi = end;
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      if (ok(mid)) hi = mid;
      else lo = mid;
    }
    if (best === null || Math.abs(hi - hsl.l) < Math.abs(best - hsl.l)) best = hi;
  }
  return best === null ? null : roundRgb(hslToRgb({ ...hsl, l: best }));
}

export const roundRgb = (c: RGBA): RGBA => ({ r: byte(c.r), g: byte(c.g), b: byte(c.b), a: c.a });
