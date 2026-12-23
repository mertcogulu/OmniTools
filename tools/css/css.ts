/**
 * CSS generators and design calculators (unit-tested): gradients, box shadows,
 * border radius, aspect ratios, px ↔ rem and modular type scales. Output is
 * plain CSS text; colours are passed through after validation by the caller.
 */

/** Trim a number for CSS: at most `digits` decimals, no trailing zeros, no "-0". */
export function cssNum(x: number, digits = 3): string {
  if (!Number.isFinite(x)) return "0";
  const r = Number(x.toFixed(digits));
  return String(Object.is(r, -0) ? 0 : r);
}

const len = (x: number, unit = "px") => (x === 0 ? "0" : cssNum(x) + unit);

export interface Stop {
  color: string;
  /** Position in %, 0–100. */
  at: number;
}
export type GradientKind = "linear" | "radial" | "conic";

export const MAX_STOPS = 8;

export function gradient(kind: GradientKind, angle: number, stops: Stop[], shape: "circle" | "ellipse" = "circle"): string {
  const sorted = [...stops].sort((a, b) => a.at - b.at);
  const list = sorted.map((s) => `${s.color} ${cssNum(Math.min(100, Math.max(0, s.at)), 1)}%`).join(", ");
  const deg = cssNum(((angle % 360) + 360) % 360, 1);
  if (kind === "linear") return `linear-gradient(${deg}deg, ${list})`;
  if (kind === "radial") return `radial-gradient(${shape}, ${list})`;
  return `conic-gradient(from ${deg}deg, ${list})`;
}

export interface Shadow {
  x: number;
  y: number;
  blur: number;
  spread: number;
  color: string;
  inset: boolean;
}

export const MAX_SHADOWS = 6;

export function boxShadow(layers: Shadow[]): string {
  if (!layers.length) return "none";
  return layers.map((s) => [s.inset ? "inset" : "", len(s.x), len(s.y), len(Math.max(0, s.blur)), s.spread ? len(s.spread) : "", s.color].filter(Boolean).join(" ")).join(", ");
}

/** The shortest `border-radius` value for four corners (top-left, top-right, bottom-right, bottom-left). */
export function borderRadius(tl: number, tr: number, br: number, bl: number, unit: "px" | "%" | "rem" = "px"): string {
  const v = [tl, tr, br, bl].map((x) => len(Math.max(0, x), unit));
  const [a, b, c, d] = v as [string, string, string, string];
  if (a === b && b === c && c === d) return a;
  if (a === c && b === d) return `${a} ${b}`;
  if (b === d) return `${a} ${b} ${c}`;
  return `${a} ${b} ${c} ${d}`;
}

export function gcd(a: number, b: number): number {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
}

/** Reduce w:h (whole numbers) and give the decimal ratio; null for non-positive input. */
export function aspectRatio(w: number, h: number) {
  if (!(w > 0 && h > 0)) return null;
  // Scale decimals (e.g. 1.85 : 1) to whole numbers before reducing.
  let scale = 1;
  while ((!Number.isInteger(w * scale) || !Number.isInteger(h * scale)) && scale < 1e6) scale *= 10;
  const W = Math.round(w * scale);
  const H = Math.round(h * scale);
  const g = gcd(W, H);
  return { w: W / g, h: H / g, decimal: w / h };
}

/** The missing side for a ratio: give width to get height, or height to get width. */
export function resizeToRatio(ratioW: number, ratioH: number, known: "width" | "height", value: number) {
  if (!(ratioW > 0 && ratioH > 0 && value > 0)) return null;
  return known === "width" ? { width: value, height: (value * ratioH) / ratioW } : { width: (value * ratioW) / ratioH, height: value };
}

export const pxToRem = (px: number, base = 16) => px / base;
export const remToPx = (rem: number, base = 16) => rem * base;

export const SCALE_RATIOS: Record<string, number> = {
  minorSecond: 1.067,
  majorSecond: 1.125,
  minorThird: 1.2,
  majorThird: 1.25,
  perfectFourth: 1.333,
  augmentedFourth: 1.414,
  perfectFifth: 1.5,
  goldenRatio: 1.618,
};

export interface ScaleStep {
  step: number;
  px: number;
  rem: number;
}

/** A modular scale: base × ratio^step for steps from -down to +up (largest first). */
export function typeScale(base: number, ratio: number, up: number, down: number): ScaleStep[] | null {
  if (!(base > 0 && ratio > 1 && up >= 0 && down >= 0 && up <= 12 && down <= 6)) return null;
  const out: ScaleStep[] = [];
  for (let step = up; step >= -down; step--) {
    const px = base * ratio ** step;
    out.push({ step, px, rem: px / base });
  }
  return out;
}

/** CSS custom properties for a scale: --step-0 is the base, --step-1 the next size up, --step--1 down. */
export function scaleCss(steps: ScaleStep[], unit: "rem" | "px"): string {
  const lines = steps.map((s) => `  --step-${s.step}: ${cssNum(unit === "rem" ? s.rem : s.px, unit === "rem" ? 4 : 2)}${unit};`);
  return `:root {\n${lines.join("\n")}\n}`;
}
