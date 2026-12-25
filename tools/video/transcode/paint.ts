/**
 * What is drawn over the picture: a watermark (text or an image) and burned-in subtitles. The same
 * code draws the page's preview and the frames the worker encodes, so the preview is exact.
 */

/** Where a watermark sits: top/middle/bottom × left/centre/right. */
export type Spot = "tl" | "tc" | "tr" | "ml" | "mc" | "mr" | "bl" | "bc" | "br";

export interface TextMark {
  kind: "text";
  text: string;
  /** Letter height as a share of the picture's height. */
  size: number;
  colour: "white" | "black";
  /** 0–1. */
  opacity: number;
  spot: Spot;
}

export interface ImageMark {
  kind: "image";
  image: Blob;
  /** Width as a share of the picture's width. */
  size: number;
  opacity: number;
  spot: Spot;
}

export type Mark = TextMark | ImageMark;

export interface Cue {
  /** Seconds. */
  start: number;
  end: number;
  /** Lines separated by "\n". */
  text: string;
}

export interface SubtitleStyle {
  /** Letter height as a share of the picture's height. */
  size: number;
  spot: "bottom" | "top";
}

type Ctx = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

export const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", Arial, sans-serif';

/** Top-left corner of a w × h box at `spot`, `margin` from the edges. */
export function place(spot: Spot, width: number, height: number, w: number, h: number, margin: number): { x: number; y: number } {
  const col = spot[1] === "l" ? 0 : spot[1] === "c" ? 1 : 2;
  const row = spot[0] === "t" ? 0 : spot[0] === "m" ? 1 : 2;
  const x = col === 0 ? margin : col === 1 ? (width - w) / 2 : width - margin - w;
  const y = row === 0 ? margin : row === 1 ? (height - h) / 2 : height - margin - h;
  return { x: Math.round(x), y: Math.round(y) };
}

const marginOf = (width: number, height: number) => Math.round(0.04 * Math.min(width, height));

/** Draws a watermark; `picture` is the decoded image of an image mark. */
export function drawMark(ctx: Ctx, width: number, height: number, mark: Mark, picture: CanvasImageSource | null): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = Math.min(1, Math.max(0, mark.opacity));
  const margin = marginOf(width, height);
  if (mark.kind === "image") {
    if (picture) {
      const pw = (picture as { width: number }).width || 1;
      const ph = (picture as { height: number }).height || 1;
      const w = Math.max(1, Math.round(mark.size * width));
      const h = Math.max(1, Math.round((w * ph) / pw));
      const { x, y } = place(mark.spot, width, height, w, h, margin);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(picture, x, y, w, h);
    }
  } else if (mark.text.trim()) {
    const px = Math.max(8, Math.round(mark.size * height));
    ctx.font = `600 ${px}px ${FONT}`;
    ctx.textBaseline = "alphabetic";
    const lines = mark.text.split("\n").slice(0, 4);
    const lineHeight = Math.round(px * 1.2);
    const w = Math.ceil(Math.max(...lines.map((l) => ctx.measureText(l).width)));
    const h = lineHeight * lines.length;
    const { x, y } = place(mark.spot, width, height, w, h, margin);
    const align = mark.spot[1] === "l" ? "left" : mark.spot[1] === "c" ? "center" : "right";
    ctx.textAlign = align;
    const ax = align === "left" ? x : align === "center" ? x + w / 2 : x + w;
    // A soft shadow keeps the text readable on any background.
    ctx.shadowColor = mark.colour === "white" ? "rgba(0,0,0,0.55)" : "rgba(255,255,255,0.55)";
    ctx.shadowBlur = Math.max(1, px * 0.12);
    ctx.fillStyle = mark.colour === "white" ? "#fff" : "#000";
    lines.forEach((l, i) => ctx.fillText(l, ax, y + i * lineHeight + Math.round(px * 0.95)));
  }
  ctx.restore();
}

/** Breaks text into lines no wider than `max` (words longer than that stay whole). */
export function wrap(ctx: Ctx, text: string, max: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    const words = para.split(/\s+/).filter(Boolean);
    let line = "";
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > max) {
        out.push(line);
        line = word;
      } else line = next;
    }
    if (line) out.push(line);
  }
  return out;
}

/** The text of the cues showing at `t` seconds, joined by line breaks. */
export function cueText(cues: Cue[], t: number): string {
  return cues
    .filter((c) => c.start <= t && t < c.end)
    .map((c) => c.text)
    .join("\n");
}

/** Draws subtitle text: white with a black outline, centred near the bottom (or top). */
export function drawCue(ctx: Ctx, width: number, height: number, text: string, style: SubtitleStyle): void {
  if (!text.trim()) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const px = Math.max(8, Math.round(style.size * height));
  ctx.font = `600 ${px}px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.lineJoin = "round";
  const lines = wrap(ctx, text, width * 0.9);
  const lineHeight = Math.round(px * 1.25);
  const margin = Math.round(0.06 * height);
  const top = style.spot === "top" ? margin : height - margin - lineHeight * lines.length;
  ctx.lineWidth = Math.max(2, px * 0.16);
  ctx.strokeStyle = "rgba(0,0,0,0.9)";
  ctx.fillStyle = "#fff";
  lines.forEach((l, i) => {
    const y = top + i * lineHeight + Math.round(px * 0.95);
    ctx.strokeText(l, width / 2, y);
    ctx.fillText(l, width / 2, y);
  });
  ctx.restore();
}
