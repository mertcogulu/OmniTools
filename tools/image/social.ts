/** Layout helpers for the favicon generator, social media image resizer and Open Graph image maker (own code). */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Source rectangle to crop so the image covers dstW × dstH.
 * focusX/focusY (0–1) choose which part stays; zoom ≥ 1 crops further in.
 */
export function coverRect(srcW: number, srcH: number, dstW: number, dstH: number, focusX = 0.5, focusY = 0.5, zoom = 1): Rect {
  const scale = Math.max(dstW / srcW, dstH / srcH) * Math.max(1, zoom);
  const w = Math.min(srcW, dstW / scale);
  const h = Math.min(srcH, dstH / scale);
  const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), max);
  return { x: clamp(focusX * srcW - w / 2, srcW - w), y: clamp(focusY * srcH - h / 2, srcH - h), w, h };
}

/** Destination rectangle that fits the whole image inside dstW × dstH, centred, with a margin (0–0.45). */
export function containRect(srcW: number, srcH: number, dstW: number, dstH: number, margin = 0): Rect {
  const m = Math.min(Math.max(margin, 0), 0.45);
  const aw = dstW * (1 - 2 * m),
    ah = dstH * (1 - 2 * m);
  const k = Math.min(aw / srcW, ah / srcH);
  const w = srcW * k,
    h = srcH * k;
  return { x: (dstW - w) / 2, y: (dstH - h) / 2, w, h };
}

/** Common image sizes. Platforms change them from time to time; the tool says so. */
export const SOCIAL_PRESETS = [
  { id: "ig-square", group: "Instagram", w: 1080, h: 1080 },
  { id: "ig-portrait", group: "Instagram", w: 1080, h: 1350 },
  { id: "ig-story", group: "Instagram", w: 1080, h: 1920 },
  { id: "fb-post", group: "Facebook", w: 1200, h: 630 },
  { id: "fb-cover", group: "Facebook", w: 851, h: 315 },
  { id: "x-post", group: "X", w: 1600, h: 900 },
  { id: "x-header", group: "X", w: 1500, h: 500 },
  { id: "li-post", group: "LinkedIn", w: 1200, h: 627 },
  { id: "li-banner", group: "LinkedIn", w: 1584, h: 396 },
  { id: "yt-thumb", group: "YouTube", w: 1280, h: 720 },
  { id: "yt-banner", group: "YouTube", w: 2560, h: 1440 },
  { id: "pin", group: "Pinterest", w: 1000, h: 1500 },
  { id: "tiktok", group: "TikTok", w: 1080, h: 1920 },
  { id: "og", group: "Open Graph", w: 1200, h: 630 },
] as const;
export type SocialPresetId = (typeof SOCIAL_PRESETS)[number]["id"];

/**
 * Greedy word wrap with a measuring function. Words longer than a line are broken by characters.
 * Returns at most maxLines lines; the last one ends with "…" when text was cut.
 */
export function wrapText(text: string, maxWidth: number, measure: (s: string) => number, maxLines = Infinity): { lines: string[]; cut: boolean } {
  const lines: string[] = [];
  let cut = false;
  for (const para of text.split(/\r?\n/)) {
    let line = "";
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) lines.push("");
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (measure(next) <= maxWidth) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      if (measure(word) <= maxWidth) line = word;
      else {
        // Break an over-long word into pieces that fit.
        let piece = "";
        for (const ch of Array.from(word)) {
          if (piece && measure(piece + ch) > maxWidth) {
            lines.push(piece);
            piece = ch;
          } else piece += ch;
        }
        line = piece;
      }
    }
    if (line) lines.push(line);
  }
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  if (lines.length > maxLines) {
    cut = true;
    lines.length = maxLines;
    let last = lines[maxLines - 1]!;
    while (last && measure(`${last}…`) > maxWidth) last = Array.from(last).slice(0, -1).join("");
    lines[maxLines - 1] = `${last.trimEnd()}…`;
  }
  return { lines, cut };
}

/** Largest font size (from max down to min, step 2) at which the text wraps into at most maxLines. */
export function fitFontSize(text: string, maxWidth: number, maxLines: number, measureAt: (s: string, size: number) => number, max: number, min: number): { size: number; lines: string[]; cut: boolean } {
  for (let size = max; size >= min; size -= 2) {
    const r = wrapText(text, maxWidth, (s) => measureAt(s, size), maxLines);
    if (!r.cut) return { size, ...r };
  }
  return { size: min, ...wrapText(text, maxWidth, (s) => measureAt(s, min), maxLines) };
}

/* ---------- favicons ---------- */

export const FAVICON_PNGS = [
  { name: "favicon-16x16.png", size: 16 },
  { name: "favicon-32x32.png", size: 32 },
  { name: "apple-touch-icon.png", size: 180, opaque: true },
  { name: "android-chrome-192x192.png", size: 192 },
  { name: "android-chrome-512x512.png", size: 512 },
] as const;
export const ICO_SIZES = [16, 32, 48] as const;

export function webManifest(name: string, shortName: string, theme: string, background: string): string {
  return (
    JSON.stringify(
      {
        name: name || shortName || "App",
        short_name: shortName || name || "App",
        icons: [
          { src: "/android-chrome-192x192.png", sizes: "192x192", type: "image/png" },
          { src: "/android-chrome-512x512.png", sizes: "512x512", type: "image/png" },
        ],
        theme_color: theme,
        background_color: background,
        display: "standalone",
      },
      null,
      2,
    ) + "\n"
  );
}

export function faviconHtml(theme: string): string {
  return [
    '<link rel="icon" href="/favicon.ico" sizes="48x48">',
    '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">',
    '<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">',
    '<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">',
    '<link rel="manifest" href="/site.webmanifest">',
    `<meta name="theme-color" content="${theme}">`,
  ].join("\n");
}

/** Open Graph and Twitter card tags for an image of the given size. URL is escaped for an attribute. */
export function ogTags(imageUrl: string, width: number, height: number, alt: string): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const url = esc(imageUrl.trim() || "https://example.com/og-image.png");
  const lines = [`<meta property="og:image" content="${url}">`, `<meta property="og:image:width" content="${width}">`, `<meta property="og:image:height" content="${height}">`];
  if (alt.trim()) lines.push(`<meta property="og:image:alt" content="${esc(alt.trim())}">`);
  lines.push('<meta name="twitter:card" content="summary_large_image">', `<meta name="twitter:image" content="${url}">`);
  return lines.join("\n");
}
