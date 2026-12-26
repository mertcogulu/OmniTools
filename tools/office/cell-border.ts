/**
 * Cell borders (unit-tested): each edge of a cell is one of Excel's line styles with an optional
 * colour, kept in a CellStyle as "thin" or "medium 1F4E79" (black is the automatic colour, written
 * without one). Read and written as XLSX borders and as OpenDocument fo:border values, and drawn by
 * the spreadsheet editor.
 */
import { cssColor } from "./text-color";

export const BORDER_STYLES = [
  "thin",
  "medium",
  "thick",
  "dashed",
  "dotted",
  "double",
  "hair",
  "mediumDashed",
  "dashDot",
  "mediumDashDot",
  "dashDotDot",
  "mediumDashDotDot",
  "slantDashDot",
] as const;
export type BorderStyle = (typeof BORDER_STYLES)[number];

/** The CellStyle keys of a cell's four edges. */
export const EDGES = ["borderTop", "borderBottom", "borderLeft", "borderRight"] as const;
export type Edge = (typeof EDGES)[number];

const isStyle = (s: string | undefined): s is BorderStyle => !!s && (BORDER_STYLES as readonly string[]).includes(s);

/** An edge's line and colour; null for text that isn't one. */
export function parseBorder(v: string | undefined): { style: BorderStyle; color?: string } | null {
  if (!v) return null;
  const [style, color] = v.split(" ");
  if (!isStyle(style)) return null;
  return color && /^[0-9A-F]{6}$/.test(color) ? { style, color } : { style };
}

/** An edge's value; black and no colour are the automatic colour. */
export function borderValue(style: BorderStyle, color?: string | null): string {
  return color && color !== "000000" ? `${style} ${color}` : style;
}

/** A border value that is valid, or undefined. */
export function tidyBorder(v: string | undefined): string | undefined {
  const b = parseBorder(v);
  return b ? borderValue(b.style, b.color) : undefined;
}

/** How a line is drawn on screen: its width in pixels and its CSS style. */
export function borderCss(style: BorderStyle): { width: number; css: "solid" | "dashed" | "dotted" | "double" } {
  switch (style) {
    case "medium":
      return { width: 2, css: "solid" };
    case "thick":
      return { width: 3, css: "solid" };
    case "double":
      return { width: 3, css: "double" };
    case "dotted":
    case "hair":
      return { width: 1, css: "dotted" };
    case "dashed":
    case "dashDot":
    case "dashDotDot":
      return { width: 1, css: "dashed" };
    case "mediumDashed":
    case "mediumDashDot":
    case "mediumDashDotDot":
    case "slantDashDot":
      return { width: 2, css: "dashed" };
    default:
      return { width: 1, css: "solid" };
  }
}

/** An XLSX border edge's line (its style attribute and colour); undefined for none. */
export function ooxmlBorder(style: string | undefined, color: string | null): string | undefined {
  return isStyle(style) ? borderValue(style, color) : undefined;
}

/** An edge as an XLSX border element (left, right, top or bottom). */
export function ooxmlBorderXml(side: string, v: string | undefined): string {
  const b = parseBorder(v);
  if (!b) return `<${side}/>`;
  return `<${side} style="${b.style}">${b.color ? `<color rgb="FF${b.color}"/>` : '<color auto="1"/>'}</${side}>`;
}

const LENGTH_PT: Record<string, number> = { pt: 1, mm: 72 / 25.4, cm: 72 / 2.54, in: 72, px: 0.75 };
/** OpenDocument's dashed lines, as Excel's thin and medium ones. */
const ODF_DASHES: Record<string, [BorderStyle, BorderStyle]> = {
  dashed: ["dashed", "mediumDashed"],
  "fine-dashed": ["dashed", "mediumDashed"],
  "dash-dot": ["dashDot", "mediumDashDot"],
  "dash-dot-dot": ["dashDotDot", "mediumDashDotDot"],
};
const ODF_KINDS = new Set(["solid", "dashed", "dotted", "double", "fine-dashed", "dash-dot", "dash-dot-dot", "double-thin", "groove", "ridge", "inset", "outset"]);

/**
 * An OpenDocument border ("0.74pt solid #000000", "none") as an edge's line: null for no line,
 * undefined for a value that can't be read. Widths up to 1.25pt are thin, up to 2.25pt medium.
 */
export function odfBorder(v: string | undefined): string | null | undefined {
  if (!v || !v.trim()) return undefined;
  const parts = v.trim().toLowerCase().split(/\s+/);
  if (parts.includes("none") || parts.includes("hidden")) return null;
  let pt = 0.75;
  let kind = "solid";
  let color: string | null = null;
  for (const p of parts) {
    const len = /^(\d*\.?\d+)(pt|mm|cm|in|px)$/.exec(p);
    if (len) pt = Number(len[1]) * LENGTH_PT[len[2]!]!;
    else if (p === "thin" || p === "medium" || p === "thick") pt = { thin: 0.75, medium: 1.75, thick: 2.5 }[p];
    else if (ODF_KINDS.has(p)) kind = p;
    else color = cssColor(p) ?? color;
  }
  if (!(pt > 0)) return null;
  const wide = pt > 1.25;
  let style: BorderStyle;
  if (kind === "double" || kind === "double-thin") style = "double";
  else if (kind === "dotted") style = "dotted";
  else if (ODF_DASHES[kind]) style = ODF_DASHES[kind]![wide ? 1 : 0];
  else style = pt > 2.25 ? "thick" : wide ? "medium" : "thin";
  return borderValue(style, color);
}

/** Each line's OpenDocument width and style, in the styles every reader knows (dash-dots become dashes). */
const ODF_LINES: Record<BorderStyle, [string, string]> = {
  thin: ["0.75pt", "solid"],
  medium: ["1.75pt", "solid"],
  thick: ["2.5pt", "solid"],
  double: ["2.5pt", "double"],
  dotted: ["0.75pt", "dotted"],
  hair: ["0.75pt", "dotted"],
  dashed: ["0.75pt", "dashed"],
  dashDot: ["0.75pt", "dashed"],
  dashDotDot: ["0.75pt", "dashed"],
  mediumDashed: ["1.75pt", "dashed"],
  mediumDashDot: ["1.75pt", "dashed"],
  mediumDashDotDot: ["1.75pt", "dashed"],
  slantDashDot: ["1.75pt", "dashed"],
};

/** An edge's line as an OpenDocument border. */
export function odfBorderValue(v: string | undefined): string | null {
  const b = parseBorder(v);
  if (!b) return null;
  const [width, kind] = ODF_LINES[b.style];
  return `${width} ${kind} #${(b.color ?? "000000").toLowerCase()}`;
}
