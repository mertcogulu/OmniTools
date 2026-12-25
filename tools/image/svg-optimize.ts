/**
 * SVG optimizer (own code, unit-tested): a small XML tokenizer and tree, plus conservative,
 * reversible-in-appearance clean-ups. Never touches <style> or <script> contents and keeps
 * text content exactly, so the drawing is unchanged except for the chosen number precision.
 */

export interface SvgoOptions {
  removeComments: boolean;
  removeMetadata: boolean;
  removeEditorData: boolean;
  removeXmlDeclaration: boolean;
  removeDoctype: boolean;
  /** Keep <title> and <desc> (they give the image an accessible name). */
  keepTitleDesc: boolean;
  collapseGroups: boolean;
  shortenColors: boolean;
  minifyPaths: boolean;
  /** Decimal places for numbers, or null to keep them. */
  precision: number | null;
  /** Indent output for reading instead of minifying. */
  pretty: boolean;
}

export const DEFAULT_SVGO: SvgoOptions = {
  removeComments: true,
  removeMetadata: true,
  removeEditorData: true,
  removeXmlDeclaration: true,
  removeDoctype: true,
  keepTitleDesc: true,
  collapseGroups: true,
  shortenColors: true,
  minifyPaths: true,
  precision: 3,
  pretty: false,
};

export class SvgError extends Error {
  constructor(
    readonly code: "not_svg" | "malformed",
    readonly detail = "",
  ) {
    super(code);
  }
}

type Attr = [name: string, value: string];
interface El {
  k: "el";
  name: string;
  attrs: Attr[];
  children: Node[];
}
type Node = El | { k: "text"; v: string } | { k: "cdata"; v: string } | { k: "comment"; v: string } | { k: "pi"; v: string } | { k: "doctype"; v: string };

const NAME = /^[A-Za-z_:][-\w:.]*/;

export function parseXml(src: string): Node[] {
  const root: El = { k: "el", name: "#root", attrs: [], children: [] };
  const stack: El[] = [root];
  let i = 0;
  const top = () => stack[stack.length - 1]!;
  while (i < src.length) {
    const lt = src.indexOf("<", i);
    if (lt === -1 || lt > i) {
      const end = lt === -1 ? src.length : lt;
      top().children.push({ k: "text", v: src.slice(i, end) });
      i = end;
      continue;
    }
    if (src.startsWith("<!--", i)) {
      const e = src.indexOf("-->", i + 4);
      if (e < 0) throw new SvgError("malformed", "comment");
      top().children.push({ k: "comment", v: src.slice(i + 4, e) });
      i = e + 3;
    } else if (src.startsWith("<![CDATA[", i)) {
      const e = src.indexOf("]]>", i + 9);
      if (e < 0) throw new SvgError("malformed", "cdata");
      top().children.push({ k: "cdata", v: src.slice(i + 9, e) });
      i = e + 3;
    } else if (src.startsWith("<?", i)) {
      const e = src.indexOf("?>", i + 2);
      if (e < 0) throw new SvgError("malformed", "pi");
      top().children.push({ k: "pi", v: src.slice(i, e + 2) });
      i = e + 2;
    } else if (src.startsWith("<!", i)) {
      // DOCTYPE, possibly with an internal subset in brackets.
      let j = i + 2,
        depth = 0;
      for (; j < src.length; j++) {
        const c = src[j];
        if (c === "[") depth++;
        else if (c === "]") depth--;
        else if (c === ">" && depth <= 0) break;
      }
      if (j >= src.length) throw new SvgError("malformed", "doctype");
      top().children.push({ k: "doctype", v: src.slice(i, j + 1) });
      i = j + 1;
    } else if (src[i + 1] === "/") {
      const m = NAME.exec(src.slice(i + 2));
      const e = src.indexOf(">", i);
      if (!m || e < 0) throw new SvgError("malformed", "close");
      const el = stack.pop();
      if (!el || el.name !== m[0] || stack.length === 0) throw new SvgError("malformed", m[0]);
      i = e + 1;
    } else {
      const m = NAME.exec(src.slice(i + 1));
      if (!m) throw new SvgError("malformed", "tag");
      const el: El = { k: "el", name: m[0], attrs: [], children: [] };
      let j = i + 1 + m[0].length;
      for (;;) {
        while (/\s/.test(src[j] ?? "")) j++;
        if (src.startsWith("/>", j)) {
          top().children.push(el);
          j += 2;
          break;
        }
        if (src[j] === ">") {
          top().children.push(el);
          stack.push(el);
          j++;
          break;
        }
        const an = NAME.exec(src.slice(j));
        if (!an) throw new SvgError("malformed", el.name);
        j += an[0].length;
        while (/\s/.test(src[j] ?? "")) j++;
        if (src[j] !== "=") throw new SvgError("malformed", an[0]);
        j++;
        while (/\s/.test(src[j] ?? "")) j++;
        const q = src[j];
        if (q !== '"' && q !== "'") throw new SvgError("malformed", an[0]);
        const e = src.indexOf(q, j + 1);
        if (e < 0) throw new SvgError("malformed", an[0]);
        el.attrs.push([an[0], src.slice(j + 1, e)]);
        j = e + 1;
      }
      i = j;
    }
  }
  if (stack.length !== 1) throw new SvgError("malformed", top().name);
  return root.children;
}

/* ---------- numbers, paths and colours ---------- */

/** Shortest text for a number at a precision: 0.500 → .5, -0.25 → -.25, 1e-7 → 0. */
export function fmtNum(n: number, precision: number | null): string {
  let v = precision === null ? n : Number(n.toFixed(precision));
  if (Object.is(v, -0)) v = 0;
  let s = String(v);
  if (/e/i.test(s)) {
    // Very small or large numbers: plain decimal when that's not longer.
    const fixed = v.toFixed(Math.min(20, precision ?? 20)).replace(/\.?0+$/, "");
    if (fixed.length <= s.length) s = fixed;
  }
  return s.replace(/^(-?)0\./, "$1.");
}

const NUM_RE = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;

/** Joins numbers with the fewest separators that keep them apart. */
function joinNums(nums: string[]): string {
  let out = "";
  let prev = "";
  for (const n of nums) {
    if (prev && !(n.startsWith("-") || (n.startsWith(".") && /[.eE]/.test(prev)))) out += " ";
    out += n;
    prev = n;
  }
  return out;
}

const PATH_ARGS: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };

/** Minified path data; returns the input unchanged if it doesn't parse. */
export function minifyPath(d: string, precision: number | null): string {
  const tokens = d.match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g);
  if (!tokens) return d;
  // Anything other than commands, numbers, whitespace and commas means we don't understand it.
  if (d.replace(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?|[\s,]/g, "") !== "") return d;
  let out = "";
  let i = 0;
  let cmd = "";
  while (i < tokens.length) {
    const t = tokens[i]!;
    if (/[A-Za-z]/.test(t)) {
      cmd = t;
      i++;
      out += t;
      if (cmd.toLowerCase() === "z") continue;
    } else if (!cmd) return d;
    const n = PATH_ARGS[cmd.toLowerCase()]!;
    if (n === 0) return d; // numbers after Z
    // Read all argument groups for this command.
    const nums: string[] = [];
    let count = 0;
    while (i < tokens.length && !/[A-Za-z]/.test(tokens[i]!)) {
      const k = count % n;
      const v = Number(tokens[i]);
      // Arc flags are single digits 0/1 and must stay exact.
      nums.push(cmd.toLowerCase() === "a" && (k === 3 || k === 4) ? String(v) : fmtNum(v, precision));
      i++;
      count++;
    }
    if (count % n !== 0 || count === 0) return d;
    const joined = joinNums(nums);
    out += joined;
  }
  return out;
}

const NUMERIC_ATTRS = new Set(["x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "fx", "fy", "width", "height", "stroke-width", "stroke-dashoffset", "stroke-miterlimit", "opacity", "fill-opacity", "stroke-opacity", "stop-opacity", "offset", "font-size", "dx", "dy", "points", "viewBox", "stroke-dasharray", "transform", "gradientTransform", "patternTransform", "refX", "refY", "markerWidth", "markerHeight", "stdDeviation", "letter-spacing", "word-spacing"]);

function roundNumbersIn(value: string, precision: number | null, compact: boolean): string {
  if (compact && /^[-+\d.,\seE]+$/.test(value)) {
    const nums = value.match(NUM_RE) ?? [];
    return joinNums(nums.map((m) => fmtNum(Number(m), precision)));
  }
  return value.replace(NUM_RE, (m) => fmtNum(Number(m), precision));
}

const COLOR_ATTRS = new Set(["fill", "stroke", "stop-color", "flood-color", "lighting-color", "color"]);

export function shortenColor(v: string): string {
  const t = v.trim();
  let m = /^#([0-9a-f]{6})$/i.exec(t);
  if (m) {
    const h = m[1]!.toLowerCase();
    return h[0] === h[1] && h[2] === h[3] && h[4] === h[5] ? `#${h[0]}${h[2]}${h[4]}` : `#${h}`;
  }
  m = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i.exec(t);
  if (m && m.slice(1).every((x) => Number(x) <= 255)) {
    return shortenColor("#" + m.slice(1).map((x) => Number(x).toString(16).padStart(2, "0")).join(""));
  }
  if (/^#[0-9a-f]{3}$/i.test(t)) return t.toLowerCase();
  return v;
}

/* ---------- optimisation ---------- */

/** Prefixes removed even when undeclared; others only when declared with an editor's namespace URI. */
const EDITOR_PREFIXES = ["inkscape", "sodipodi"];
const EDITOR_NS_URIS = /inkscape\.org|sodipodi|bohemiancoding\.com\/sketch|serif\.com|boxy-svg\.com|figma|vectornator|ns\.adobe\.com/;
const TEXT_ELEMENTS = new Set(["text", "tspan", "textPath", "title", "desc", "style", "script", "foreignObject"]);

export interface SvgoResult {
  output: string;
  before: number;
  after: number;
  removed: { comments: number; metadata: number; editorItems: number; groups: number };
  /** The SVG has <script> or event attributes (kept unchanged). */
  hasScript: boolean;
}

export function optimizeSvg(src: string, o: SvgoOptions): SvgoResult {
  const nodes = parseXml(src.replace(/^﻿/, ""));
  const svg = nodes.find((n): n is El => n.k === "el");
  if (!svg || (svg.name !== "svg" && !svg.name.endsWith(":svg"))) throw new SvgError("not_svg");
  const removed = { comments: 0, metadata: 0, editorItems: 0, groups: 0 };
  let hasScript = false;
  const usedPrefixes = new Set<string>();
  const editor = new Set(EDITOR_PREFIXES);
  for (const [n, v] of svg.attrs) if (n.startsWith("xmlns:") && EDITOR_NS_URIS.test(v)) editor.add(n.slice(6));
  const isEditor = (name: string) => {
    const i = name.indexOf(":");
    return i > 0 && name.slice(0, i) !== "xmlns" && editor.has(name.slice(0, i));
  };

  const clean = (el: El, parent: string): Node[] => {
    if (el.name === "script" || el.attrs.some(([n]) => /^on/i.test(n))) hasScript = true;
    // Element-level removals.
    if (o.removeEditorData && isEditor(el.name)) {
      removed.editorItems++;
      return [];
    }
    if (o.removeMetadata && el.name === "metadata") {
      removed.metadata++;
      return [];
    }
    if (!o.keepTitleDesc && (el.name === "title" || el.name === "desc") && el !== svg) {
      removed.metadata++;
      return [];
    }
    // Attributes.
    const attrs: Attr[] = [];
    for (const [n, raw] of el.attrs) {
      let v = raw;
      if (o.removeEditorData) {
        if (isEditor(n)) {
          removed.editorItems++;
          continue;
        }
        if (n.startsWith("xmlns:") && editor.has(n.slice(6))) {
          removed.editorItems++;
          continue;
        }
      }
      if (n === "d" && o.minifyPaths) v = minifyPath(v, o.precision);
      else if (NUMERIC_ATTRS.has(n) && (o.precision !== null || o.minifyPaths)) v = roundNumbersIn(v, o.precision, o.minifyPaths && (n === "points" || n === "viewBox" || n === "stroke-dasharray"));
      if (o.shortenColors && COLOR_ATTRS.has(n)) v = shortenColor(v);
      if (o.shortenColors && n === "style") v = v.replace(/#([0-9a-f]{6})\b/gi, (m) => shortenColor(m));
      attrs.push([n, v]);
    }
    // Children.
    const kids: Node[] = [];
    const keepText = TEXT_ELEMENTS.has(el.name) || el.attrs.some(([n, v]) => n === "xml:space" && v === "preserve");
    for (const c of el.children) {
      if (c.k === "comment") {
        if (o.removeComments && !c.v.startsWith("!")) {
          removed.comments++;
          continue;
        }
        kids.push(c);
      } else if (c.k === "text") {
        if (keepText) kids.push(c);
        else if (c.v.trim()) kids.push({ k: "text", v: c.v.trim() });
      } else if (c.k === "el") kids.push(...clean(c, el.name));
      else kids.push(c);
    }
    const out: El = { k: "el", name: el.name, attrs, children: kids };
    if (o.collapseGroups && el !== svg && el.name === "g") {
      if (!kids.length) {
        removed.groups++;
        return [];
      }
      if (!attrs.length && parent !== "switch") {
        removed.groups++;
        return kids;
      }
    }
    if (o.collapseGroups && el.name === "defs" && !kids.length) {
      removed.groups++;
      return [];
    }
    return [out];
  };

  const top: Node[] = [];
  for (const n of nodes) {
    if (n.k === "el") top.push(...clean(n, "#root"));
    else if (n.k === "comment") {
      if (o.removeComments && !n.v.startsWith("!")) removed.comments++;
      else top.push(n);
    } else if (n.k === "pi") {
      if (!(o.removeXmlDeclaration && /^<\?xml[\s?]/.test(n.v))) top.push(n);
    } else if (n.k === "doctype") {
      // A DOCTYPE with an internal subset may declare entities the drawing uses: keep it.
      if (!(o.removeDoctype && !n.v.includes("["))) top.push(n);
    }
  }

  // Drop namespace declarations no element or attribute uses.
  const collect = (el: Node) => {
    if (el.k !== "el") return;
    const p = el.name.split(":");
    if (p.length > 1) usedPrefixes.add(p[0]!);
    for (const [n] of el.attrs) {
      const q = n.split(":");
      if (q.length > 1 && q[0] !== "xmlns") usedPrefixes.add(q[0]!);
    }
    el.children.forEach(collect);
  };
  top.forEach(collect);
  const root = top.find((n): n is El => n.k === "el")!;
  root.attrs = root.attrs.filter(([n]) => {
    if (!n.startsWith("xmlns:")) return true;
    const used = usedPrefixes.has(n.slice(6));
    if (!used) removed.editorItems++;
    return used;
  });

  const output = serialize(top, o.pretty);
  const enc = new TextEncoder();
  return { output, before: enc.encode(src).length, after: enc.encode(output).length, removed, hasScript };
}

function attrText([n, v]: Attr): string {
  return v.includes('"') ? `${n}='${v}'` : `${n}="${v}"`;
}

function serialize(nodes: Node[], pretty: boolean, depth = 0, inText = false): string {
  const pad = pretty && !inText ? "  ".repeat(depth) : "";
  const nl = pretty && !inText ? "\n" : "";
  let out = "";
  for (const n of nodes) {
    switch (n.k) {
      case "el": {
        const open = `<${n.name}${n.attrs.length ? " " + n.attrs.map(attrText).join(" ") : ""}`;
        if (!n.children.length) out += `${pad}${open}/>${nl}`;
        else {
          const text = inText || TEXT_ELEMENTS.has(n.name) || n.children.some((c) => c.k === "text" || c.k === "cdata");
          if (text) out += `${pad}${open}>${serialize(n.children, pretty, 0, true)}</${n.name}>${nl}`;
          else out += `${pad}${open}>${nl}${serialize(n.children, pretty, depth + 1)}${pad}</${n.name}>${nl}`;
        }
        break;
      }
      case "text":
        out += n.v;
        break;
      case "cdata":
        out += `<![CDATA[${n.v}]]>`;
        break;
      case "comment":
        out += `${pad}<!--${n.v}-->${nl}`;
        break;
      default:
        out += `${pad}${n.v}${nl}`;
    }
  }
  return out;
}

/**
 * The same SVG with width and height set in pixels so its longest side is `maxSide`, for drawing
 * it onto a canvas. Size comes from viewBox, else from width/height in px; null if neither exists.
 */
export function withPixelSize(src: string, maxSide: number): { svg: string; width: number; height: number } | null {
  const nodes = parseXml(src.replace(/^﻿/, ""));
  const root = nodes.find((n): n is El => n.k === "el");
  if (!root || (root.name !== "svg" && !root.name.endsWith(":svg"))) throw new SvgError("not_svg");
  const get = (n: string) => root.attrs.find(([a]) => a === n)?.[1];
  let w = 0,
    h = 0;
  const vb = get("viewBox")?.trim().split(/[\s,]+/).map(Number);
  if (vb && vb.length === 4 && vb[2]! > 0 && vb[3]! > 0) [w, h] = [vb[2]!, vb[3]!];
  else {
    const px = (v: string | undefined) => (v && /^\s*[\d.]+\s*(px)?\s*$/.test(v) ? Number.parseFloat(v) : 0);
    [w, h] = [px(get("width")), px(get("height"))];
    if (!(w > 0 && h > 0)) return null;
    root.attrs.push(["viewBox", `0 0 ${w} ${h}`]);
  }
  const k = maxSide / Math.max(w, h);
  const width = Math.max(1, Math.round(w * k)),
    height = Math.max(1, Math.round(h * k));
  root.attrs = root.attrs.filter(([a]) => a !== "width" && a !== "height");
  root.attrs.push(["width", String(width)], ["height", String(height)]);
  if (!root.attrs.some(([a]) => a === "preserveAspectRatio")) root.attrs.push(["preserveAspectRatio", "xMidYMid meet"]);
  return { svg: serialize(nodes, false), width, height };
}
