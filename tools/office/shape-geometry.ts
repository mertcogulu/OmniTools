/**
 * Outlines of DrawingML preset shapes, shared by the ODP writer and reader and the slide renderer.
 * Paths use ODF's enhanced-path syntax in a 21600 × 21600 box stretched over the shape (so
 * adjustable corners and arrowheads keep PowerPoint's default proportions of a square shape):
 * M move, L line, C curve, Q quadratic curve, X quarter ellipse starting across, Y quarter
 * ellipse starting down, U a whole or part ellipse (centre, radii, start and end degrees),
 * Z close, F no fill for the subpath, S no line for it, N end of subpath.
 */

const S = 21600;
const H = S / 2;

/** A regular polygon with `n` corners, the first at the top. */
function polygon(n: number): string {
  const pts = Array.from({ length: n }, (_, k) => {
    const a = -Math.PI / 2 + (2 * Math.PI * k) / n;
    return `${Math.round(H + H * Math.cos(a))} ${Math.round(H + H * Math.sin(a))}`;
  });
  return `M ${pts[0]} L ${pts.slice(1).join(" ")} Z N`;
}

/** A star with `n` points; `inner` is the inner radius as a share of the outer one. */
function star(n: number, inner: number): string {
  const pts = Array.from({ length: 2 * n }, (_, k) => {
    const a = -Math.PI / 2 + (Math.PI * k) / n;
    const r = k % 2 ? H * inner : H;
    return `${Math.round(H + r * Math.cos(a))} ${Math.round(H + r * Math.sin(a))}`;
  });
  return `M ${pts[0]} L ${pts.slice(1).join(" ")} Z N`;
}

const RECT = "M 0 0 L 21600 0 21600 21600 0 21600 Z N";
const ELLIPSE = "U 10800 10800 10800 10800 0 360 Z N";
const ROUND_RECT = "M 3600 0 L 18000 0 X 21600 3600 L 21600 18000 Y 18000 21600 L 3600 21600 X 0 18000 L 0 3600 Y 3600 0 Z N";
const CAN = "M 0 3600 Y 10800 0 X 21600 3600 L 21600 18000 Y 10800 21600 X 0 18000 Z N M 0 3600 Y 10800 7200 X 21600 3600 F N";

/**
 * Each preset: the ODF shape type written for it (LibreOffice's own name where it has one, else
 * `ooxml-<preset>` as LibreOffice writes shapes it took from PowerPoint) and its outline.
 */
export const PRESET_SHAPES: Record<string, [string, string]> = {
  rect: ["rectangle", RECT],
  ellipse: ["ellipse", ELLIPSE],
  roundRect: ["round-rectangle", ROUND_RECT],
  triangle: ["isosceles-triangle", "M 10800 0 L 21600 21600 0 21600 Z N"],
  rtTriangle: ["right-triangle", "M 0 0 L 21600 21600 0 21600 Z N"],
  diamond: ["diamond", "M 10800 0 L 21600 10800 10800 21600 0 10800 Z N"],
  parallelogram: ["parallelogram", "M 5400 0 L 21600 0 16200 21600 0 21600 Z N"],
  trapezoid: ["trapezoid", "M 5400 0 L 16200 0 21600 21600 0 21600 Z N"],
  pentagon: ["pentagon", "M 10800 0 L 21600 8250 17520 21600 4080 21600 0 8250 Z N"],
  hexagon: ["hexagon", "M 5400 0 L 16200 0 21600 10800 16200 21600 5400 21600 0 10800 Z N"],
  heptagon: ["ooxml-heptagon", polygon(7)],
  octagon: ["octagon", "M 6326 0 L 15274 0 21600 6326 21600 15274 15274 21600 6326 21600 0 15274 0 6326 Z N"],
  decagon: ["ooxml-decagon", polygon(10)],
  dodecagon: ["ooxml-dodecagon", polygon(12)],
  rightArrow: ["right-arrow", "M 0 5400 L 16200 5400 16200 0 21600 10800 16200 21600 16200 16200 0 16200 Z N"],
  leftArrow: ["left-arrow", "M 21600 5400 L 5400 5400 5400 0 0 10800 5400 21600 5400 16200 21600 16200 Z N"],
  upArrow: ["up-arrow", "M 5400 21600 L 5400 5400 0 5400 10800 0 21600 5400 16200 5400 16200 21600 Z N"],
  downArrow: ["down-arrow", "M 5400 0 L 5400 16200 0 16200 10800 21600 21600 16200 16200 16200 16200 0 Z N"],
  leftRightArrow: ["left-right-arrow", "M 0 10800 L 4320 0 4320 5400 17280 5400 17280 0 21600 10800 17280 21600 17280 16200 4320 16200 4320 21600 Z N"],
  upDownArrow: ["up-down-arrow", "M 10800 0 L 21600 4320 16200 4320 16200 17280 21600 17280 10800 21600 0 17280 5400 17280 5400 4320 0 4320 Z N"],
  quadArrow: ["quad-arrow", "M 10800 0 L 14040 3240 12420 3240 12420 9180 18360 9180 18360 7560 21600 10800 18360 14040 18360 12420 12420 12420 12420 18360 14040 18360 10800 21600 7560 18360 9180 18360 9180 12420 3240 12420 3240 14040 0 10800 3240 7560 3240 9180 9180 9180 9180 3240 7560 3240 Z N"],
  notchedRightArrow: ["notched-right-arrow", "M 0 5400 L 16200 5400 16200 0 21600 10800 16200 21600 16200 16200 0 16200 5400 10800 Z N"],
  homePlate: ["pentagon-right", "M 0 0 L 16200 0 21600 10800 16200 21600 0 21600 Z N"],
  chevron: ["chevron", "M 0 0 L 16200 0 21600 10800 16200 21600 0 21600 5400 10800 Z N"],
  star4: ["star4", star(4, 0.25)],
  star5: ["star5", "M 10800 0 L 13340 7830 21600 7830 14920 12670 17460 20500 10800 15660 4140 20500 6680 12670 0 7830 8260 7830 Z N"],
  star6: ["ooxml-star6", star(6, 0.577)],
  star7: ["ooxml-star7", star(7, 0.692)],
  star8: ["star8", star(8, 0.75)],
  star10: ["ooxml-star10", star(10, 0.851)],
  star12: ["star12", star(12, 0.75)],
  star16: ["ooxml-star16", star(16, 0.75)],
  star24: ["star24", star(24, 0.75)],
  star32: ["ooxml-star32", star(32, 0.75)],
  plus: ["cross", "M 5400 0 L 16200 0 16200 5400 21600 5400 21600 16200 16200 16200 16200 21600 5400 21600 5400 16200 0 16200 0 5400 5400 5400 Z N"],
  snip1Rect: ["ooxml-snip1Rect", "M 0 0 L 18000 0 21600 3600 21600 21600 0 21600 Z N"],
  snip2SameRect: ["ooxml-snip2SameRect", "M 3600 0 L 18000 0 21600 3600 21600 21600 0 21600 0 3600 Z N"],
  round1Rect: ["ooxml-round1Rect", "M 0 0 L 18000 0 X 21600 3600 L 21600 21600 0 21600 Z N"],
  round2SameRect: ["ooxml-round2SameRect", "M 3600 0 L 18000 0 X 21600 3600 L 21600 21600 0 21600 0 3600 Y 3600 0 Z N"],
  frame: ["ooxml-frame", "M 0 0 L 21600 0 21600 21600 0 21600 Z M 2700 2700 L 2700 18900 18900 18900 18900 2700 Z N"],
  bevel: ["ooxml-bevel", "M 0 0 L 21600 0 21600 21600 0 21600 Z N M 2700 2700 L 18900 2700 18900 18900 2700 18900 Z F N"],
  donut: ["ring", "U 10800 10800 10800 10800 0 360 Z U 10800 10800 8100 8100 0 360 Z N"],
  can: ["can", CAN],
  cube: ["cube", "M 0 5400 L 5400 0 21600 0 21600 16200 16200 21600 0 21600 Z N M 0 5400 L 16200 5400 21600 0 F N M 16200 5400 L 16200 21600 F N"],
  heart: ["heart", "M 10800 21600 C 5400 16200 0 11000 0 5800 C 0 2200 2700 0 5400 0 C 8100 0 10800 2200 10800 4800 C 10800 2200 13500 0 16200 0 C 18900 0 21600 2200 21600 5800 C 21600 11000 16200 16200 10800 21600 Z N"],
  lightningBolt: ["lightning", "M 8458 0 L 0 3923 7564 8416 4993 9720 12197 13904 9987 14934 21600 21600 14768 12911 16558 12016 11030 6840 12831 6120 8458 0 Z N"],
  moon: ["moon", "M 21600 0 C 9600 0 0 4800 0 10800 C 0 16800 9600 21600 21600 21600 C 14400 18000 10800 14400 10800 10800 C 10800 7200 14400 3600 21600 0 Z N"],
  teardrop: ["ooxml-teardrop", "M 10800 0 L 21600 0 21600 10800 C 21600 16765 16765 21600 10800 21600 C 4835 21600 0 16765 0 10800 C 0 4835 4835 0 10800 0 Z N"],
  wedgeRectCallout: ["rectangular-callout", "M 0 0 L 21600 0 21600 21600 7200 21600 6300 24300 3600 21600 0 21600 Z N"],
  wedgeRoundRectCallout: ["round-rectangular-callout", "M 3600 0 L 18000 0 X 21600 3600 L 21600 18000 Y 18000 21600 L 7200 21600 6300 24300 3600 21600 X 0 18000 L 0 3600 Y 3600 0 Z N"],
  flowChartProcess: ["flowchart-process", RECT],
  flowChartAlternateProcess: ["flowchart-alternate-process", ROUND_RECT],
  flowChartDecision: ["flowchart-decision", "M 10800 0 L 21600 10800 10800 21600 0 10800 Z N"],
  flowChartInputOutput: ["flowchart-data", "M 4320 0 L 21600 0 17280 21600 0 21600 Z N"],
  flowChartPredefinedProcess: ["flowchart-predefined-process", `${RECT} M 2700 0 L 2700 21600 F N M 18900 0 L 18900 21600 F N`],
  flowChartInternalStorage: ["flowchart-internal-storage", `${RECT} M 4230 0 L 4230 21600 F N M 0 4230 L 21600 4230 F N`],
  flowChartDocument: ["flowchart-document", "M 0 0 L 21600 0 21600 17360 C 13050 17220 13340 20770 5620 21600 C 2860 21100 1850 20700 0 20120 Z N"],
  flowChartTerminator: ["flowchart-terminator", "M 3470 0 L 18130 0 X 21600 10800 Y 18130 21600 L 3470 21600 X 0 10800 Y 3470 0 Z N"],
  flowChartPreparation: ["flowchart-preparation", "M 4350 0 L 17250 0 21600 10800 17250 21600 4350 21600 0 10800 Z N"],
  flowChartManualInput: ["flowchart-manual-input", "M 0 4300 L 21600 0 21600 21600 0 21600 Z N"],
  flowChartManualOperation: ["flowchart-manual-operation", "M 0 0 L 21600 0 17250 21600 4350 21600 Z N"],
  flowChartConnector: ["flowchart-connector", ELLIPSE],
  flowChartOffpageConnector: ["flowchart-off-page-connector", "M 0 0 L 21600 0 21600 17150 10800 21600 0 17150 Z N"],
  flowChartMerge: ["flowchart-merge", "M 0 0 L 21600 0 10800 21600 Z N"],
  flowChartExtract: ["flowchart-extract", "M 10800 0 L 21600 21600 0 21600 Z N"],
  flowChartDelay: ["flowchart-delay", "M 0 0 L 10800 0 X 21600 10800 Y 10800 21600 L 0 21600 Z N"],
  flowChartMagneticDisk: ["flowchart-magnetic-disk", CAN],
  flowChartOnlineStorage: ["flowchart-stored-data", "M 3600 0 L 21600 0 X 18000 10800 Y 21600 21600 L 3600 21600 X 0 10800 Y 3600 0 Z N"],
  flowChartOr: ["flowchart-or", `${ELLIPSE} M 10800 0 L 10800 21600 F N M 0 10800 L 21600 10800 F N`],
};

/** Presets by ODF shape type, LibreOffice's other names for the same outlines included. */
export const PRESET_OF_ODF_TYPE: Record<string, string> = {
  ...Object.fromEntries(Object.entries(PRESET_SHAPES).reverse().map(([k, [t]]) => [t, k])),
  rect: "rect",
  circle: "ellipse",
  "mso-spt100": "rect",
};

export type PathCommand =
  | { op: "M" | "L"; x: number; y: number }
  | { op: "C"; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { op: "Z" };
/** A subpath of a parsed outline, in the 21600 box. */
export interface SubPath {
  commands: PathCommand[];
  fill: boolean;
  stroke: boolean;
}

/** Bézier factor for a quarter ellipse. */
const KAPPA = 0.5522847498;

/** Parses an enhanced path into subpaths of lines and curves (ellipse parts become curves). */
export function parseOutline(path: string): SubPath[] {
  const tokens = path.match(/[A-Za-z]|-?\d*\.?\d+(?:[eE][-+]?\d+)?/g) ?? [];
  const out: SubPath[] = [];
  let cur: SubPath = { commands: [], fill: true, stroke: true };
  let x = 0;
  let y = 0;
  let i = 0;
  let op = "";
  const num = () => Number(tokens[i++]);
  const hasNum = () => i < tokens.length && !/^[A-Za-z]$/.test(tokens[i]!);
  const finish = () => {
    if (cur.commands.length) out.push(cur);
    cur = { commands: [], fill: true, stroke: true };
  };
  // A part of an ellipse as curves of at most 90 degrees each.
  const arc = (cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, move: boolean) => {
    const pt = (a: number) => [cx + rx * Math.cos((a * Math.PI) / 180), cy + ry * Math.sin((a * Math.PI) / 180)] as const;
    const [sx, sy] = pt(a0);
    cur.commands.push({ op: move ? "M" : "L", x: sx, y: sy });
    const steps = Math.max(1, Math.ceil(Math.abs(a1 - a0) / 90));
    const d = (a1 - a0) / steps;
    for (let k = 0; k < steps; k++) {
      const t0 = ((a0 + d * k) * Math.PI) / 180;
      const t1 = ((a0 + d * (k + 1)) * Math.PI) / 180;
      const f = (4 / 3) * Math.tan((t1 - t0) / 4);
      const [p0x, p0y] = [cx + rx * Math.cos(t0), cy + ry * Math.sin(t0)];
      const [p1x, p1y] = [cx + rx * Math.cos(t1), cy + ry * Math.sin(t1)];
      cur.commands.push({ op: "C", x1: p0x - f * rx * Math.sin(t0), y1: p0y + f * ry * Math.cos(t0), x2: p1x + f * rx * Math.sin(t1), y2: p1y - f * ry * Math.cos(t1), x: p1x, y: p1y });
    }
    [x, y] = pt(a1);
  };
  while (i < tokens.length) {
    if (!hasNum()) op = tokens[i++]!;
    switch (op) {
      case "M":
        if (cur.commands.length && cur.commands.some((c) => c.op !== "M")) {
          // A new subpath inside the same N block keeps its fill and line flags.
          const flags = { fill: cur.fill, stroke: cur.stroke };
          out.push(cur);
          cur = { commands: [], ...flags };
        }
        x = num();
        y = num();
        cur.commands.push({ op: "M", x, y });
        op = "L";
        break;
      case "L":
        x = num();
        y = num();
        cur.commands.push({ op: "L", x, y });
        break;
      case "C": {
        const [x1, y1, x2, y2] = [num(), num(), num(), num()];
        x = num();
        y = num();
        cur.commands.push({ op: "C", x1, y1, x2, y2, x, y });
        break;
      }
      case "Q": {
        const [qx, qy] = [num(), num()];
        const [ex, ey] = [num(), num()];
        cur.commands.push({ op: "C", x1: x + (2 / 3) * (qx - x), y1: y + (2 / 3) * (qy - y), x2: ex + (2 / 3) * (qx - ex), y2: ey + (2 / 3) * (qy - ey), x: ex, y: ey });
        [x, y] = [ex, ey];
        break;
      }
      case "X":
      case "Y": {
        // A quarter ellipse to the point, its tangent across (X) or down (Y) at the start; the two alternate.
        const [ex, ey] = [num(), num()];
        const across = op === "X";
        cur.commands.push(across ? { op: "C", x1: x + KAPPA * (ex - x), y1: y, x2: ex, y2: ey - KAPPA * (ey - y), x: ex, y: ey } : { op: "C", x1: x, y1: y + KAPPA * (ey - y), x2: ex - KAPPA * (ex - x), y2: ey, x: ex, y: ey });
        [x, y] = [ex, ey];
        op = across ? "Y" : "X";
        break;
      }
      case "U":
      case "T": {
        const [cx, cy, rx, ry, a0, a1] = [num(), num(), num(), num(), num(), num()];
        arc(cx, cy, rx, ry, a0, a1 <= a0 && op === "U" && a1 === 0 ? 360 : a1, op === "U" || !cur.commands.length);
        break;
      }
      case "Z":
        cur.commands.push({ op: "Z" });
        break;
      case "F":
        cur.fill = false;
        break;
      case "S":
        cur.stroke = false;
        break;
      case "N":
        finish();
        break;
      default:
        // Commands not used by the presets (arcs by end points and the like): skip their numbers.
        while (hasNum()) i++;
    }
  }
  finish();
  return out;
}

const round = (v: number) => Math.round(v * 10) / 10;

/** Writes subpaths back as an enhanced path in the 21600 box: M, L, C and Z, with F and S flags. */
export function serializeOutline(paths: SubPath[]): string {
  return paths
    .map((sp) => {
      const parts = sp.commands.map((c) => (c.op === "Z" ? "Z" : c.op === "C" ? `C ${round(c.x1)} ${round(c.y1)} ${round(c.x2)} ${round(c.y2)} ${round(c.x)} ${round(c.y)}` : `${c.op} ${round(c.x)} ${round(c.y)}`));
      return `${parts.join(" ")}${sp.fill ? "" : " F"}${sp.stroke ? "" : " S"} N`;
    })
    .join(" ");
}

/** Scales subpaths from a box of `w` × `h` (starting at `x0`, `y0`) to the 21600 box. */
export function scaleOutline(paths: SubPath[], x0: number, y0: number, w: number, h: number): SubPath[] {
  const sx = (v: number) => (w ? ((v - x0) / w) * 21600 : 0);
  const sy = (v: number) => (h ? ((v - y0) / h) * 21600 : 0);
  return paths.map((sp) => ({
    ...sp,
    commands: sp.commands.map((c) => (c.op === "Z" ? c : c.op === "C" ? { op: "C", x1: sx(c.x1), y1: sy(c.y1), x2: sx(c.x2), y2: sy(c.y2), x: sx(c.x), y: sy(c.y) } : { op: c.op, x: sx(c.x), y: sy(c.y) })),
  }));
}

/**
 * An elliptical arc as curves: from the current point (`x`, `y`) on an ellipse of radii `rx`, `ry`,
 * starting at `start` and turning `sweep` degrees (clockwise on screen when positive).
 */
export function arcCurves(x: number, y: number, rx: number, ry: number, start: number, sweep: number): PathCommand[] {
  const out: PathCommand[] = [];
  const t0 = (start * Math.PI) / 180;
  const cx = x - rx * Math.cos(t0);
  const cy = y - ry * Math.sin(t0);
  const steps = Math.max(1, Math.ceil(Math.abs(sweep) / 90));
  const d = (sweep * Math.PI) / 180 / steps;
  for (let k = 0; k < steps; k++) {
    const a = t0 + d * k;
    const b = a + d;
    const f = (4 / 3) * Math.tan(d / 4);
    out.push({ op: "C", x1: cx + rx * (Math.cos(a) - f * Math.sin(a)), y1: cy + ry * (Math.sin(a) + f * Math.cos(a)), x2: cx + rx * (Math.cos(b) + f * Math.sin(b)), y2: cy + ry * (Math.sin(b) - f * Math.cos(b)), x: cx + rx * Math.cos(b), y: cy + ry * Math.sin(b) });
  }
  return out;
}

/** An SVG path's commands (absolute or relative, arcs included) as subpaths of lines and curves. */
export function parseSvgPath(d: string): SubPath[] {
  const tokens = d.match(/[A-Za-z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? [];
  const out: SubPath[] = [];
  let cur: SubPath = { commands: [], fill: true, stroke: true };
  let i = 0;
  let op = "";
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let lastC: [number, number] | null = null;
  let lastQ: [number, number] | null = null;
  const num = () => Number(tokens[i++]);
  const hasNum = () => i < tokens.length && !/^[A-Za-z]$/.test(tokens[i]!);
  const push = () => {
    if (cur.commands.length) out.push(cur);
    cur = { commands: [], fill: true, stroke: true };
  };
  while (i < tokens.length) {
    if (!hasNum()) op = tokens[i++]!;
    const rel = op === op.toLowerCase();
    const ox = rel ? x : 0;
    const oy = rel ? y : 0;
    const o = op.toUpperCase();
    if (o !== "Z" && !hasNum()) continue;
    let c: [number, number] | null = null;
    let q: [number, number] | null = null;
    switch (o) {
      case "M":
        push();
        x = ox + num();
        y = oy + num();
        [sx, sy] = [x, y];
        cur.commands.push({ op: "M", x, y });
        op = rel ? "l" : "L";
        break;
      case "L":
        x = ox + num();
        y = oy + num();
        cur.commands.push({ op: "L", x, y });
        break;
      case "H":
        x = ox + num();
        cur.commands.push({ op: "L", x, y });
        break;
      case "V":
        y = oy + num();
        cur.commands.push({ op: "L", x, y });
        break;
      case "C":
      case "S": {
        const prevC: [number, number] | null = lastC;
        const first: [number, number] = o === "C" ? [ox + num(), oy + num()] : prevC ? [2 * x - prevC[0], 2 * y - prevC[1]] : [x, y];
        const x1: number = first[0];
        const y1: number = first[1];
        const [x2, y2] = [ox + num(), oy + num()];
        const [ex, ey] = [ox + num(), oy + num()];
        cur.commands.push({ op: "C", x1, y1, x2, y2, x: ex, y: ey });
        c = [x2, y2];
        [x, y] = [ex, ey];
        break;
      }
      case "Q":
      case "T": {
        const prevQ: [number, number] | null = lastQ;
        const control: [number, number] = o === "Q" ? [ox + num(), oy + num()] : prevQ ? [2 * x - prevQ[0], 2 * y - prevQ[1]] : [x, y];
        const qx: number = control[0];
        const qy: number = control[1];
        const [ex, ey] = [ox + num(), oy + num()];
        cur.commands.push({ op: "C", x1: x + (2 / 3) * (qx - x), y1: y + (2 / 3) * (qy - y), x2: ex + (2 / 3) * (qx - ex), y2: ey + (2 / 3) * (qy - ey), x: ex, y: ey });
        q = [qx, qy];
        [x, y] = [ex, ey];
        break;
      }
      case "A": {
        let rx = Math.abs(num());
        let ry = Math.abs(num());
        const phi = (num() * Math.PI) / 180;
        const large = num() !== 0;
        const sweep = num() !== 0;
        const [ex, ey] = [ox + num(), oy + num()];
        if (!rx || !ry || (ex === x && ey === y)) {
          cur.commands.push({ op: "L", x: ex, y: ey });
          [x, y] = [ex, ey];
          break;
        }
        // The endpoint form converted to centre form (SVG implementation notes, F.6.5).
        const cos = Math.cos(phi);
        const sin = Math.sin(phi);
        const dx = (x - ex) / 2;
        const dy = (y - ey) / 2;
        const x1 = cos * dx + sin * dy;
        const y1 = -sin * dx + cos * dy;
        const scale = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
        if (scale > 1) {
          rx *= Math.sqrt(scale);
          ry *= Math.sqrt(scale);
        }
        const sign = large === sweep ? -1 : 1;
        const num2 = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
        const k = sign * Math.sqrt(Math.max(0, num2 / (rx * rx * y1 * y1 + ry * ry * x1 * x1)));
        const cx1 = (k * rx * y1) / ry;
        const cy1 = (-k * ry * x1) / rx;
        const cx = cos * cx1 - sin * cy1 + (x + ex) / 2;
        const cy = sin * cx1 + cos * cy1 + (y + ey) / 2;
        const angle = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
        const t1 = angle(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
        let dt = angle((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
        if (!sweep && dt > 0) dt -= 2 * Math.PI;
        if (sweep && dt < 0) dt += 2 * Math.PI;
        const steps = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2)));
        const d2 = dt / steps;
        const f = (4 / 3) * Math.tan(d2 / 4);
        const pt = (t: number) => [cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos] as const;
        const dpt = (t: number) => [-rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos] as const;
        for (let s = 0; s < steps; s++) {
          const a = t1 + d2 * s;
          const b = a + d2;
          const [ax, ay] = pt(a);
          const [bx, by] = pt(b);
          const [dax, day] = dpt(a);
          const [dbx, dby] = dpt(b);
          cur.commands.push({ op: "C", x1: ax + f * dax, y1: ay + f * day, x2: bx - f * dbx, y2: by - f * dby, x: bx, y: by });
        }
        [x, y] = [ex, ey];
        break;
      }
      case "Z":
        cur.commands.push({ op: "Z" });
        [x, y] = [sx, sy];
        break;
      default:
        while (hasNum()) i++;
    }
    lastC = c;
    lastQ = q;
  }
  push();
  return out;
}

/** The bounds of subpaths (control points included, which is enough to place them). */
export function outlineBounds(paths: SubPath[]): { x: number; y: number; w: number; h: number } {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (x: number, y: number) => {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  };
  for (const sp of paths)
    for (const c of sp.commands) {
      if (c.op === "Z") continue;
      if (c.op === "C") {
        add(c.x1, c.y1);
        add(c.x2, c.y2);
      }
      add(c.x, c.y);
    }
  return x0 === Infinity ? { x: 0, y: 0, w: 0, h: 0 } : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
