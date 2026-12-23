/**
 * CSS transform, clip-path and flexbox builders (unit-tested). Each returns the
 * shortest CSS that gives the chosen result; defaults are left out.
 */
import { cssNum } from "./css";

export interface Transform {
  translateX: number; // px
  translateY: number;
  rotate: number; // deg
  scaleX: number;
  scaleY: number;
  skewX: number; // deg
  skewY: number;
}

export const IDENTITY: Transform = { translateX: 0, translateY: 0, rotate: 0, scaleX: 1, scaleY: 1, skewX: 0, skewY: 0 };

const px = (x: number) => (x === 0 ? "0" : `${cssNum(x)}px`);

/** Functions in the usual order (translate, rotate, scale, skew); identity parts are dropped. */
export function transformCss(t: Transform): string {
  const parts: string[] = [];
  if (t.translateX || t.translateY) parts.push(t.translateY ? `translate(${px(t.translateX)}, ${px(t.translateY)})` : `translateX(${px(t.translateX)})`);
  if (t.rotate) parts.push(`rotate(${cssNum(t.rotate)}deg)`);
  if (t.scaleX !== 1 || t.scaleY !== 1) parts.push(t.scaleX === t.scaleY ? `scale(${cssNum(t.scaleX)})` : `scale(${cssNum(t.scaleX)}, ${cssNum(t.scaleY)})`);
  if (t.skewX || t.skewY) parts.push(t.skewY ? `skew(${cssNum(t.skewX)}deg, ${cssNum(t.skewY)}deg)` : `skewX(${cssNum(t.skewX)}deg)`);
  return parts.length ? parts.join(" ") : "none";
}

export type Point = [number, number]; // % of the box

export const CLIP_PRESETS: Record<string, Point[]> = {
  triangle: [[50, 0], [100, 100], [0, 100]],
  rhombus: [[50, 0], [100, 50], [50, 100], [0, 50]],
  trapezoid: [[20, 0], [80, 0], [100, 100], [0, 100]],
  parallelogram: [[25, 0], [100, 0], [75, 100], [0, 100]],
  pentagon: [[50, 0], [100, 38], [82, 100], [18, 100], [0, 38]],
  hexagon: [[25, 0], [75, 0], [100, 50], [75, 100], [25, 100], [0, 50]],
  octagon: [[30, 0], [70, 0], [100, 30], [100, 70], [70, 100], [30, 100], [0, 70], [0, 30]],
  star: [[50, 0], [61, 35], [98, 35], [68, 57], [79, 91], [50, 70], [21, 91], [32, 57], [2, 35], [39, 35]],
  arrowRight: [[0, 20], [60, 20], [60, 0], [100, 50], [60, 100], [60, 80], [0, 80]],
  chevron: [[75, 0], [100, 50], [75, 100], [0, 100], [25, 50], [0, 0]],
  message: [[0, 0], [100, 0], [100, 75], [75, 75], [75, 100], [50, 75], [0, 75]],
  cross: [[35, 0], [65, 0], [65, 35], [100, 35], [100, 65], [65, 65], [65, 100], [35, 100], [35, 65], [0, 65], [0, 35], [35, 35]],
};

export const MAX_POINTS = 24;
const pct = (x: number) => (x === 0 ? "0" : `${cssNum(Math.min(100, Math.max(0, x)), 1)}%`);

export function polygonCss(points: Point[]): string {
  return `polygon(${points.map(([x, y]) => `${pct(x)} ${pct(y)}`).join(", ")})`;
}
export const circleCss = (radius: number, cx = 50, cy = 50) => `circle(${pct(radius)} at ${pct(cx)} ${pct(cy)})`;
export const ellipseCss = (rx: number, ry: number, cx = 50, cy = 50) => `ellipse(${pct(rx)} ${pct(ry)} at ${pct(cx)} ${pct(cy)})`;
export function insetCss(top: number, right: number, bottom: number, left: number, round = 0): string {
  const v = [top, right, bottom, left].map(pct);
  const [a, b, c, d] = v as [string, string, string, string];
  const box = a === b && b === c && c === d ? a : a === c && b === d ? `${a} ${b}` : b === d ? `${a} ${b} ${c}` : `${a} ${b} ${c} ${d}`;
  return round > 0 ? `inset(${box} round ${px(round)})` : `inset(${box})`;
}

export interface Flex {
  direction: "row" | "row-reverse" | "column" | "column-reverse";
  wrap: "nowrap" | "wrap" | "wrap-reverse";
  justify: "flex-start" | "center" | "flex-end" | "space-between" | "space-around" | "space-evenly";
  align: "stretch" | "flex-start" | "center" | "flex-end" | "baseline";
  alignContent: "normal" | "flex-start" | "center" | "flex-end" | "space-between" | "space-around" | "stretch";
  gap: number; // px
}

export const FLEX_DEFAULT: Flex = { direction: "row", wrap: "nowrap", justify: "flex-start", align: "stretch", alignContent: "normal", gap: 0 };

/** Container CSS with only the properties that differ from the defaults. */
export function flexCss(f: Flex, selector = ".container"): string {
  const lines = ["display: flex;"];
  if (f.direction !== "row") lines.push(`flex-direction: ${f.direction};`);
  if (f.wrap !== "nowrap") lines.push(`flex-wrap: ${f.wrap};`);
  if (f.justify !== "flex-start") lines.push(`justify-content: ${f.justify};`);
  if (f.align !== "stretch") lines.push(`align-items: ${f.align};`);
  // align-content only matters when lines can wrap.
  if (f.alignContent !== "normal" && f.wrap !== "nowrap") lines.push(`align-content: ${f.alignContent};`);
  if (f.gap > 0) lines.push(`gap: ${px(f.gap)};`);
  return `${selector} {\n${lines.map((l) => `  ${l}`).join("\n")}\n}`;
}

export interface Grid {
  columns: number;
  rows: number;
  /** "fr" equal columns, "auto" content-sized, "minmax" responsive auto-fill. */
  mode: "fr" | "auto" | "minmax";
  minWidth: number; // px, for minmax
  columnGap: number;
  rowGap: number;
  justifyItems: "stretch" | "start" | "center" | "end";
  alignItems: "stretch" | "start" | "center" | "end";
}

export const GRID_DEFAULT: Grid = { columns: 3, rows: 0, mode: "fr", minWidth: 160, columnGap: 16, rowGap: 16, justifyItems: "stretch", alignItems: "stretch" };

export function gridColumns(g: Grid): string {
  if (g.mode === "minmax") return `repeat(auto-fill, minmax(${px(g.minWidth)}, 1fr))`;
  return `repeat(${g.columns}, ${g.mode === "fr" ? "1fr" : "auto"})`;
}

export function gridCss(g: Grid, selector = ".container"): string {
  const lines = ["display: grid;", `grid-template-columns: ${gridColumns(g)};`];
  if (g.rows > 0) lines.push(`grid-template-rows: repeat(${g.rows}, auto);`);
  if (g.columnGap === g.rowGap) {
    if (g.columnGap > 0) lines.push(`gap: ${px(g.columnGap)};`);
  } else lines.push(`gap: ${px(g.rowGap)} ${px(g.columnGap)};`);
  if (g.justifyItems !== "stretch") lines.push(`justify-items: ${g.justifyItems};`);
  if (g.alignItems !== "stretch") lines.push(`align-items: ${g.alignItems};`);
  return `${selector} {\n${lines.map((l) => `  ${l}`).join("\n")}\n}`;
}
