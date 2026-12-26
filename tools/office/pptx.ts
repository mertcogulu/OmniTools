/**
 * Read PowerPoint presentations (PPTX, PresentationML) into the slide model the PPTX and ODP
 * writers share: text boxes and shapes with their text, fills and outlines, pictures, lines,
 * tables, slide backgrounds and speaker notes. Placeholders take their position and text styles
 * from the slide layout and master, theme colours and fonts are resolved, and the master's and
 * layout's own shapes (logos, bars) are drawn on each slide. Charts, media and embedded objects
 * are counted as left out; SmartArt is read from its saved drawing. Own code.
 */
import { ToolError } from "@/lib/validation/errors";
import { extractEntry, listZip, type ZipEntry } from "@/tools/archive/zip-reader";
import { isCfb, readCfb } from "./cfb";
import { arcCurves, outlineBounds, scaleOutline, serializeOutline, type PathCommand, type SubPath } from "./shape-geometry";
import type { PptxCell, PptxParagraph, PptxPicture, PptxRun, PptxShape, PptxSlide, PptxTextBox } from "./pptx-writer";
import { localName, parseXml, textOf, type XNode } from "./xml";

export interface PresentationSkipped {
  charts: number;
  /** Video and sound (their poster pictures are kept). */
  media: number;
  /** Embedded objects and other content without a picture. */
  objects: number;
  /** Pictures in formats other than PNG, JPEG and GIF. */
  pictures: number;
}
export interface Presentation {
  /** Slide size in EMU. */
  width: number;
  height: number;
  slides: PptxSlide[];
  /** Pictures by key (the part's path). */
  media: Map<string, Uint8Array>;
  title?: string;
  skipped: PresentationSkipped;
}

const utf8 = new TextDecoder();
const kids = (n: XNode | undefined, name?: string): XNode[] => (n ? (n.children.filter((c) => typeof c !== "string" && (!name || localName(c.name) === name)) as XNode[]) : []);
const kid = (n: XNode | undefined, name: string): XNode | undefined => kids(n, name)[0];
const path = (n: XNode | undefined, ...names: string[]): XNode | undefined => names.reduce<XNode | undefined>((m, name) => kid(m, name), n);
const num = (v: string | undefined, d = 0) => {
  const x = v === undefined ? NaN : Number(v);
  return Number.isFinite(x) ? x : d;
};
const bool = (v: string | undefined) => v === "1" || v === "true" || v === "on";

/** A picture's format by signature: only these are kept. */
export function pictureFormat(b: Uint8Array): "png" | "jpg" | "gif" | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b[0] === 0xff && b[1] === 0xd8) return "jpg";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "gif";
  return null;
}

/**
 * A freeform's outline from DrawingML custom geometry, in the 21600 box. Only paths written with
 * plain numbers are read (PowerPoint writes freeforms that way); one that uses guides is left as a rectangle.
 */
function customOutline(geom: XNode | undefined, ext: XNode | undefined): string | undefined {
  const paths: SubPath[] = [];
  for (const p of kids(kid(geom, "pathLst"), "path")) {
    // A path without its own size uses the shape's.
    const w = num(p.attrs.w, num(ext?.attrs.cx));
    const h = num(p.attrs.h, num(ext?.attrs.cy));
    const commands: PathCommand[] = [];
    let x = 0;
    let y = 0;
    const at = (pt: XNode | undefined): [number, number] | null => {
      const px = Number(pt?.attrs.x);
      const py = Number(pt?.attrs.y);
      return Number.isFinite(px) && Number.isFinite(py) ? [px, py] : null;
    };
    for (const c of kids(p)) {
      const n = localName(c.name);
      const pts = kids(c, "pt").map(at);
      if (pts.some((q) => !q)) return undefined;
      const q = pts as [number, number][];
      if ((n === "moveTo" || n === "lnTo") && q[0]) {
        [x, y] = q[0];
        commands.push({ op: n === "moveTo" ? "M" : "L", x, y });
      } else if (n === "cubicBezTo" && q.length === 3) {
        commands.push({ op: "C", x1: q[0]![0], y1: q[0]![1], x2: q[1]![0], y2: q[1]![1], x: q[2]![0], y: q[2]![1] });
        [x, y] = q[2]!;
      } else if (n === "quadBezTo" && q.length === 2) {
        const [[qx, qy], [ex, ey]] = q as [[number, number], [number, number]];
        commands.push({ op: "C", x1: x + (2 / 3) * (qx - x), y1: y + (2 / 3) * (qy - y), x2: ex + (2 / 3) * (qx - ex), y2: ey + (2 / 3) * (qy - ey), x: ex, y: ey });
        [x, y] = [ex, ey];
      } else if (n === "arcTo") {
        const [wR, hR, st, sw] = [c.attrs.wR, c.attrs.hR, c.attrs.stAng, c.attrs.swAng].map(Number);
        if (![wR, hR, st, sw].every(Number.isFinite)) return undefined;
        const arc = arcCurves(x, y, wR!, hR!, st! / 60000, sw! / 60000);
        commands.push(...arc);
        const last = arc[arc.length - 1];
        if (last && last.op === "C") [x, y] = [last.x, last.y];
      } else if (n === "close") commands.push({ op: "Z" });
    }
    if (commands.length < 2) continue;
    const sub: SubPath = { commands, fill: p.attrs.fill !== "none", stroke: p.attrs.stroke !== "0" && p.attrs.stroke !== "false" };
    const b = w && h ? { x: 0, y: 0, w, h } : outlineBounds([sub]);
    paths.push(...scaleOutline([sub], b.x, b.y, b.w, b.h));
  }
  return paths.length ? serializeOutline(paths) : undefined;
}

function resolve(base: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = base.split("/").slice(0, -1);
  for (const seg of target.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg && seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}

// --- Colours ------------------------------------------------------------------------------------

const PRESET: Record<string, string> = {
  black: "000000", white: "FFFFFF", red: "FF0000", green: "008000", lime: "00FF00", blue: "0000FF", yellow: "FFFF00", cyan: "00FFFF", magenta: "FF00FF",
  gray: "808080", grey: "808080", silver: "C0C0C0", maroon: "800000", navy: "000080", olive: "808000", purple: "800080", teal: "008080", orange: "FFA500",
  ltGray: "D3D3D3", dkGray: "A9A9A9", darkGray: "A9A9A9", lightGray: "D3D3D3", dkBlue: "00008B", dkRed: "8B0000", dkGreen: "006400",
};
const SYSTEM: Record<string, string> = { windowText: "000000", window: "FFFFFF", btnFace: "F0F0F0", btnText: "000000", highlight: "0078D7", highlightText: "FFFFFF", grayText: "6D6D6D" };

function hexToRgb(h: string): [number, number, number] {
  const v = parseInt(h, 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}
const rgbToHex = (r: number, g: number, b: number) => [r, g, b].map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, "0")).join("").toUpperCase();
function toHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function fromHsl(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    t = (t + 1) % 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}

interface Theme {
  colours: Map<string, string>;
  major: string;
  minor: string;
  /** Line widths of the theme's line styles, in EMU. */
  lines: number[];
}

/** A colour element's RRGGBB after its modifiers; undefined when fully transparent or unknown. */
function colourOf(el: XNode | undefined, ctx: Ctx, placeholder?: string): string | undefined {
  if (!el) return undefined;
  const name = localName(el.name);
  let hex: string | undefined;
  if (name === "srgbClr") hex = el.attrs.val;
  else if (name === "sysClr") hex = el.attrs.lastClr ?? SYSTEM[el.attrs.val ?? ""];
  else if (name === "prstClr") hex = PRESET[el.attrs.val ?? ""];
  else if (name === "scrgbClr") hex = rgbToHex(num(el.attrs.r) / 100000 * 255, num(el.attrs.g) / 100000 * 255, num(el.attrs.b) / 100000 * 255);
  else if (name === "hslClr") hex = rgbToHex(...fromHsl(num(el.attrs.hue) / 21600000, num(el.attrs.sat) / 100000, num(el.attrs.lum) / 100000));
  else if (name === "schemeClr") {
    const v = el.attrs.val ?? "";
    hex = v === "phClr" ? placeholder : ctx.theme.colours.get(ctx.clrMap[v] ?? v);
  }
  if (!hex || !/^[0-9A-Fa-f]{6}$/.test(hex)) return undefined;
  let [r, g, b] = hexToRgb(hex);
  for (const m of kids(el)) {
    const v = num(m.attrs.val) / 100000;
    switch (localName(m.name)) {
      case "alpha":
        if (v <= 0.02) return undefined;
        break;
      case "lumMod":
      case "lumOff": {
        const [h, s, l] = toHsl(r, g, b);
        [r, g, b] = fromHsl(h, s, Math.max(0, Math.min(1, localName(m.name) === "lumMod" ? l * v : l + v)));
        break;
      }
      // Tints and shades mix with white or black in linear light, as PowerPoint and LibreOffice draw them.
      case "tint":
        [r, g, b] = [r, g, b].map((c) => fromLinear(1 - v * (1 - toLinear(c)))) as [number, number, number];
        break;
      case "shade":
        [r, g, b] = [r, g, b].map((c) => fromLinear(toLinear(c) * v)) as [number, number, number];
        break;
    }
  }
  return rgbToHex(r, g, b);
}
function toLinear(c: number): number {
  const v = Math.max(0, Math.min(255, c)) / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}
function fromLinear(l: number): number {
  const v = Math.max(0, Math.min(1, l));
  return 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
}
const COLOUR_TAGS = new Set(["srgbClr", "schemeClr", "sysClr", "prstClr", "scrgbClr", "hslClr"]);
const colourChild = (n: XNode | undefined) => kids(n).find((c) => COLOUR_TAGS.has(localName(c.name)));

/** A fill: a colour, "none", or undefined when not set here. Gradients use their first stop. */
function fillOf(parent: XNode | undefined, ctx: Ctx, placeholder?: string): string | "none" | undefined {
  for (const f of kids(parent)) {
    const n = localName(f.name);
    if (n === "noFill") return "none";
    if (n === "solidFill") return colourOf(colourChild(f), ctx, placeholder) ?? "none";
    if (n === "gradFill") {
      const stops = kids(kid(f, "gsLst"), "gs").sort((a, b) => num(a.attrs.pos) - num(b.attrs.pos));
      return colourOf(colourChild(stops[0]), ctx, placeholder) ?? "none";
    }
    if (n === "pattFill") return colourOf(colourChild(kid(f, "fgClr")), ctx, placeholder) ?? "none";
  }
  return undefined;
}

// --- Package --------------------------------------------------------------------------------------

interface Rel {
  type: string;
  target: string;
  external: boolean;
}
interface Ctx {
  theme: Theme;
  clrMap: Record<string, string>;
  rels: Map<string, Rel>;
  part: string;
}

interface Part {
  path: string;
  xml: XNode;
  rels: Map<string, Rel>;
}

/** A placeholder's type and index. */
interface Ph {
  type: string;
  idx?: string;
}
const TITLE = new Set(["title", "ctrTitle"]);
function phOf(sp: XNode): Ph | undefined {
  const nv = kids(sp).find((c) => /^nv.*Pr$/.test(localName(c.name)));
  const ph = path(nv, "nvPr", "ph");
  if (!ph) return undefined;
  return { type: ph.attrs.type ?? "obj", ...(ph.attrs.idx !== undefined ? { idx: ph.attrs.idx } : {}) };
}
/** The layout or master shape a placeholder inherits from. */
function matchPh(tree: XNode | undefined, ph: Ph, master: boolean): XNode | undefined {
  const shapes = kids(tree).filter((s) => phOf(s));
  const group = (t: string) => (TITLE.has(t) ? "title" : ["dt", "ftr", "sldNum", "hdr"].includes(t) ? t : "body");
  if (!master && ph.idx !== undefined) {
    const byIdx = shapes.find((s) => phOf(s)!.idx === ph.idx);
    if (byIdx) return byIdx;
  }
  return shapes.find((s) => phOf(s)!.type === ph.type) ?? shapes.find((s) => group(phOf(s)!.type) === group(ph.type));
}

interface Transform {
  x: (v: number) => number;
  y: (v: number) => number;
  sx: number;
  sy: number;
}
const IDENTITY: Transform = { x: (v) => v, y: (v) => v, sx: 1, sy: 1 };

const ALIGN: Record<string, PptxParagraph["align"]> = { l: "l", ctr: "ctr", r: "r", just: "just", dist: "just", justLow: "just" };

export function readPptx(data: Uint8Array): Presentation {
  let entries: ZipEntry[];
  try {
    entries = listZip(data, { maxEntries: 50_000 }).entries;
  } catch {
    // A password-protected deck is a compound file holding the encrypted package, as is a PowerPoint 97 deck.
    if (isCfb(data)) {
      let encrypted = false;
      try {
        encrypted = readCfb(data).entries.some((e) => e.path === "EncryptionInfo");
      } catch {
        // Not a readable compound file either.
      }
      throw new ToolError(encrypted ? "encrypted" : "wrong_format");
    }
    throw new ToolError("wrong_format");
  }
  const byName = new Map(entries.map((e) => [e.path, e]));
  const raw = (p: string): Uint8Array | null => {
    const e = byName.get(p);
    if (!e || e.dir) return null;
    if (e.encrypted) throw new ToolError("encrypted");
    return extractEntry(data, e);
  };
  if (!byName.has("ppt/presentation.xml")) {
    throw new ToolError(byName.has("word/document.xml") || byName.has("xl/workbook.xml") || byName.has("content.xml") ? "wrong_format" : "corrupt");
  }
  const parts = new Map<string, Part | null>();
  const load = (p: string): Part | null => {
    if (parts.has(p)) return parts.get(p)!;
    const bytes = raw(p);
    let part: Part | null = null;
    if (bytes) {
      const xml = parseXml(utf8.decode(bytes));
      const relBytes = raw(resolve(p, `_rels/${p.split("/").pop()}.rels`));
      const rels = new Map<string, Rel>();
      if (relBytes) {
        for (const r of kids(kid(parseXml(utf8.decode(relBytes)), "Relationships"), "Relationship")) {
          const external = r.attrs.TargetMode === "External";
          rels.set(r.attrs.Id ?? "", { type: (r.attrs.Type ?? "").split("/").pop()!, target: external ? (r.attrs.Target ?? "") : resolve(p, r.attrs.Target ?? ""), external });
        }
      }
      part = { path: p, xml: elementsRoot(xml), rels };
    }
    parts.set(p, part);
    return part;
  };
  const relOfType = (part: Part, type: string) => [...part.rels.values()].find((r) => r.type === type && !r.external);

  const pres = load("ppt/presentation.xml");
  if (!pres) throw new ToolError("corrupt");
  const size = kid(pres.xml, "sldSz");
  const width = num(size?.attrs.cx, 9144000);
  const height = num(size?.attrs.cy, 6858000);
  const defaultText = kid(pres.xml, "defaultTextStyle");
  const tableStyles = new Map<string, XNode>();
  for (const st of [...kids(kid(parseXml(BUILT_IN_TABLE_STYLES), "s")), ...kids(load("ppt/tableStyles.xml")?.xml, "tblStyle")]) if (st.attrs.styleId) tableStyles.set(st.attrs.styleId, st);
  const media = new Map<string, Uint8Array>();
  const skipped: PresentationSkipped = { charts: 0, media: 0, objects: 0, pictures: 0 };

  const themes = new Map<string, Theme>();
  const themeOf = (master: Part): Theme => {
    const rel = relOfType(master, "theme");
    const key = rel?.target ?? "";
    const known = themes.get(key);
    if (known) return known;
    const t: Theme = { colours: new Map(), major: "Calibri", minor: "Calibri", lines: [9525, 25400, 38100] };
    const part = rel ? load(rel.target) : null;
    const elementsOf = path(part?.xml, "themeElements");
    for (const c of kids(kid(elementsOf, "clrScheme"))) {
      const el = colourChild(c);
      const hex = el && (localName(el.name) === "sysClr" ? (el.attrs.lastClr ?? SYSTEM[el.attrs.val ?? ""]) : el.attrs.val);
      if (hex) t.colours.set(localName(c.name), hex.toUpperCase());
    }
    const fonts = kid(elementsOf, "fontScheme");
    t.major = path(fonts, "majorFont", "latin")?.attrs.typeface || t.major;
    t.minor = path(fonts, "minorFont", "latin")?.attrs.typeface || t.minor;
    const lines = kids(path(elementsOf, "fmtScheme", "lnStyleLst"), "ln").map((l) => num(l.attrs.w, 12700));
    if (lines.length) t.lines = lines;
    themes.set(key, t);
    return t;
  };

  const pictureOf = (rid: string | undefined, part: Part): string | null => {
    const rel = rid ? part.rels.get(rid) : undefined;
    if (!rel || rel.external) return null;
    if (media.has(rel.target)) return rel.target;
    const bytes = raw(rel.target);
    if (!bytes) return null;
    if (!pictureFormat(bytes)) {
      skipped.pictures++;
      return null;
    }
    media.set(rel.target, bytes);
    return rel.target;
  };

  const slides: PptxSlide[] = [];
  const slideIds = kids(kid(pres.xml, "sldIdLst"), "sldId");
  for (const sid of slideIds) {
    const rel = pres.rels.get(sid.attrs["r:id"] ?? "");
    const slide = rel ? load(rel.target) : null;
    if (!slide) continue;
    const layoutRel = relOfType(slide, "slideLayout");
    const layout = layoutRel ? load(layoutRel.target) : null;
    const masterRel = layout ? relOfType(layout, "slideMaster") : undefined;
    const master = masterRel ? load(masterRel.target) : null;
    const theme = master ? themeOf(master) : { colours: new Map(), major: "Calibri", minor: "Calibri", lines: [9525, 25400, 38100] };
    const clrMap: Record<string, string> = { ...(kid(master?.xml, "clrMap")?.attrs ?? { bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2" }) };
    for (const p of [layout, slide]) Object.assign(clrMap, path(p?.xml, "clrMapOvr", "overrideClrMapping")?.attrs ?? {});
    const trees = { slide: path(slide.xml, "cSld", "spTree"), layout: path(layout?.xml, "cSld", "spTree"), master: path(master?.xml, "cSld", "spTree") };
    const txStyles = kid(master?.xml, "txStyles");
    const out: PptxSlide = { shapes: [] };
    if (slide.xml.attrs.show === "0") out.hidden = true;

    // Background: the slide's, else the layout's, else the master's.
    for (const p of [slide, layout, master]) {
      const bg = path(p?.xml, "cSld", "bg");
      if (!p || !bg) continue;
      const ctx: Ctx = { theme, clrMap, rels: p.rels, part: p.path };
      const bgPr = kid(bg, "bgPr");
      const blip = path(bgPr, "blipFill", "blip");
      if (blip) {
        const key = pictureOf(blip.attrs["r:embed"], p);
        if (key) out.background = key;
      } else if (bgPr) {
        const f = fillOf(bgPr, ctx);
        if (f && f !== "none") out.backgroundColor = f;
      } else {
        const ref = kid(bg, "bgRef");
        const c = colourOf(colourChild(ref), ctx);
        if (c) out.backgroundColor = c;
      }
      break;
    }

    const readTree = (tree: XNode | undefined, part: Part, owner: "slide" | "layout" | "master", tf: Transform, frameOffset?: { x: number; y: number }) => {
      const ctx: Ctx = { theme, clrMap, rels: part.rels, part: part.path };
      for (const el of kids(tree)) {
        if (localName(el.name) === "AlternateContent") {
          const pick = kid(el, "Fallback") ?? kid(el, "Choice");
          if (!pick) continue;
          for (const inner of kids(pick)) readTree({ name: "tree", attrs: {}, children: [inner] }, part, owner, tf, frameOffset);
          continue;
        }
        const name = localName(el.name);
        const ph = phOf(el);
        // Placeholders of layouts and masters are prompts, not content.
        if (ph && owner !== "slide") continue;
        const inheritedFrom = ph ? [matchPh(trees.layout, ph, false), matchPh(trees.master, ph, true)].filter((x): x is XNode => !!x) : [];
        const spPrOf = (n: XNode) => kids(n).find((c) => localName(c.name) === "spPr" || localName(c.name) === "grpSpPr");
        const xfrmOf = (n: XNode) => (name === "graphicFrame" ? kid(n, "xfrm") : kid(spPrOf(n), "xfrm"));
        const xfrm = xfrmOf(el) ?? inheritedFrom.map(xfrmOf).find((x) => x);
        const off = kid(xfrm, "off");
        const ext = kid(xfrm, "ext");
        const ox = (frameOffset?.x ?? 0) + num(off?.attrs.x);
        const oy = (frameOffset?.y ?? 0) + num(off?.attrs.y);
        const box = { x: tf.x(ox), y: tf.y(oy), w: num(ext?.attrs.cx) * tf.sx, h: num(ext?.attrs.cy) * tf.sy };
        const rotation = num(xfrm?.attrs.rot) / 60000;
        const flips = { ...(bool(xfrm?.attrs.flipH) ? { flipH: true } : {}), ...(bool(xfrm?.attrs.flipV) ? { flipV: true } : {}) };
        const rot = rotation ? { rotation } : {};

        if (name === "grpSp") {
          const gx = kid(kid(el, "grpSpPr"), "xfrm");
          const chOff = kid(gx, "chOff");
          const chExt = kid(gx, "chExt");
          const cw = num(chExt?.attrs.cx, num(ext?.attrs.cx));
          const ch = num(chExt?.attrs.cy, num(ext?.attrs.cy));
          const sx = cw ? num(ext?.attrs.cx) / cw : 1;
          const sy = ch ? num(ext?.attrs.cy) / ch : 1;
          const cx0 = num(chOff?.attrs.x);
          const cy0 = num(chOff?.attrs.y);
          const inner: Transform = { x: (v) => tf.x(ox + (v - cx0) * sx), y: (v) => tf.y(oy + (v - cy0) * sy), sx: tf.sx * sx, sy: tf.sy * sy };
          readTree(el, part, owner, inner);
          continue;
        }

        if (name === "pic") {
          const nvPr = path(el, "nvPicPr", "nvPr");
          if (kids(nvPr).some((c) => ["videoFile", "audioFile", "quickTimeFile"].includes(localName(c.name))) || (nvPr && findDeep(nvPr, "media"))) skipped.media++;
          const blipFill = kid(el, "blipFill");
          const key = pictureOf(kid(blipFill, "blip")?.attrs["r:embed"], part);
          if (!key) continue;
          const src = kid(blipFill, "srcRect");
          const crop = src ? ([src.attrs.l, src.attrs.t, src.attrs.r, src.attrs.b].map((v) => num(v) / 100000) as [number, number, number, number]) : undefined;
          const pic: PptxPicture = { type: "picture", ...box, media: key, ...rot, ...flips, ...(crop && crop.some((c) => c) ? { crop } : {}) };
          const descr = path(el, "nvPicPr", "cNvPr")?.attrs.descr;
          if (descr) pic.descr = descr;
          out.shapes.push(pic);
          continue;
        }

        if (name === "graphicFrame") {
          const data = path(el, "graphic", "graphicData");
          const uri = data?.attrs.uri ?? "";
          if (uri.endsWith("/table")) {
            const table = readTable(kid(data, "tbl"), ctx, box, tableStyles, defaultText);
            if (table) out.shapes.push(table);
          } else if (uri.endsWith("/chart") || uri.includes("chartex")) skipped.charts++;
          else if (uri.endsWith("/diagram")) {
            // SmartArt: PowerPoint saves the drawn shapes beside the diagram's data, which names them.
            const dmRel = part.rels.get(kid(data, "relIds")?.attrs["r:dm"] ?? "");
            const dm = dmRel ? load(dmRel.target) : null;
            const ext = dm ? findDeep(dm.xml, "dataModelExt") : undefined;
            const drawings = [...part.rels.values()].filter((r) => r.type === "diagramDrawing" && !r.external);
            const drawingRel = (ext ? part.rels.get(ext.attrs.relId ?? "") : undefined) ?? (drawings.length === 1 ? drawings[0] : undefined);
            const dPart = drawingRel ? load(drawingRel.target) : null;
            if (dPart) readTree(path(dPart.xml, "spTree"), dPart, owner, tf, { x: ox, y: oy });
            else skipped.objects++;
          } else {
            // An embedded object: its picture, where it has one in a format kept.
            const key = pictureOf(path(findPic(data), "blipFill", "blip")?.attrs["r:embed"], part);
            if (key) out.shapes.push({ type: "picture", ...box, media: key });
            else skipped.objects++;
          }
          continue;
        }

        if (name !== "sp" && name !== "cxnSp") continue;
        const spPr = spPrOf(el);
        const style = kid(el, "style");
        const geom = kid(spPr, "prstGeom")?.attrs.prst ?? (kid(spPr, "custGeom") ? "rect" : undefined) ?? inheritedFrom.map((s) => kid(spPrOf(s), "prstGeom")?.attrs.prst).find((x) => x) ?? "rect";
        const outline = kid(spPr, "prstGeom") ? undefined : customOutline(kid(spPr, "custGeom"), path(spPr, "xfrm", "ext"));
        // Fill and outline: the shape's own, its placeholder's, then its style's theme references.
        let fill = fillOf(spPr, ctx);
        for (const s of inheritedFrom) fill ??= fillOf(spPrOf(s), ctx);
        const fillRef = kid(style, "fillRef");
        if (fill === undefined && fillRef && num(fillRef.attrs.idx) > 0) fill = colourOf(colourChild(fillRef), ctx);
        const ln = kid(spPr, "ln") ?? inheritedFrom.map((s) => kid(spPrOf(s), "ln")).find((x) => x);
        const lnRef = kid(style, "lnRef");
        let lineColour = ln ? fillOf(ln, ctx) : undefined;
        if (lineColour === undefined && lnRef && num(lnRef.attrs.idx) > 0) lineColour = colourOf(colourChild(lnRef), ctx);
        const lineWidth = num(ln?.attrs.w, lnRef ? (theme.lines[num(lnRef.attrs.idx) - 1] ?? 12700) : 12700) * Math.min(tf.sx, tf.sy);
        const line = lineColour && lineColour !== "none" ? { color: lineColour, width: lineWidth, ...(kid(ln, "prstDash") && kid(ln, "prstDash")!.attrs.val !== "solid" ? { dash: true } : {}) } : undefined;

        if (name === "cxnSp" || ["line", "straightConnector1", "bentConnector2", "bentConnector3", "curvedConnector3"].includes(geom)) {
          if (!line) continue;
          const head = kid(ln, "headEnd")?.attrs.type;
          const tail = kid(ln, "tailEnd")?.attrs.type;
          out.shapes.push({ type: "line", ...box, ...flips, color: line.color, width: line.width, ...(line.dash ? { dash: true } : {}), ...(head && head !== "none" ? { startArrow: true } : {}), ...(tail && tail !== "none" ? { endArrow: true } : {}) });
          continue;
        }

        // A picture fill makes the shape a picture.
        const blip = path(spPr, "blipFill", "blip");
        if (blip) {
          const key = pictureOf(blip.attrs["r:embed"], part);
          if (key) out.shapes.push({ type: "picture", ...box, media: key, ...rot, ...flips });
        }

        const txBody = kid(el, "txBody");
        const bodyPrs = [kid(txBody, "bodyPr"), ...inheritedFrom.map((s) => kid(kid(s, "txBody"), "bodyPr"))].filter((x): x is XNode => !!x);
        const bodyAttr = (a: string) => bodyPrs.map((b) => b.attrs[a]).find((v) => v !== undefined);
        const autofit = bodyPrs.map((b) => kid(b, "normAutofit") ?? kid(b, "spAutoFit") ?? kid(b, "noAutofit")).find((x) => x);
        const fontScale = autofit && localName(autofit.name) === "normAutofit" ? num(autofit.attrs.fontScale, 100000) / 100000 : 1;
        const lnReduction = autofit && localName(autofit.name) === "normAutofit" ? num(autofit.attrs.lnSpcReduction) / 100000 : 0;
        const masterStyle = ph ? kid(txStyles, TITLE.has(ph.type) ? "titleStyle" : "bodyStyle") : kid(txStyles, "otherStyle");
        const fontRef = kid(style, "fontRef");
        const chain: Chain = {
          styles: [kid(txBody, "lstStyle"), ...inheritedFrom.map((s) => kid(kid(s, "txBody"), "lstStyle")), masterStyle, ph ? undefined : defaultText].filter((x): x is XNode => !!x),
          fontColour: colourOf(colourChild(fontRef), ctx),
          fontFamily: fontRef?.attrs.idx === "major" ? theme.major : fontRef?.attrs.idx === "minor" ? theme.minor : undefined,
          scale: fontScale,
          lnReduction,
        };
        const paragraphs = kids(txBody, "p").map((p) => readParagraph(p, chain, ctx));
        const hasText = paragraphs.some((p) => p.runs.some((r) => r.text.trim()));
        const visible = (fill && fill !== "none") || line;
        if (!hasText && !visible) continue;
        if (blip && !hasText) continue;
        const ins = (a: string, d: number) => num(bodyAttr(a), d) * tf.sx;
        const anchor = bodyAttr("anchor");
        const shape: PptxTextBox = {
          type: "text",
          ...box,
          ...rot,
          ...flips,
          paragraphs: hasText ? paragraphs : [],
          wrap: bodyAttr("wrap") !== "none",
          insets: [ins("lIns", 91440), ins("tIns", 45720), ins("rIns", 91440), ins("bIns", 45720)],
          ...(anchor === "ctr" || anchor === "b" ? { anchor } : {}),
          ...(outline ? { outline } : geom !== "rect" ? { geometry: geom } : {}),
          ...(fill && fill !== "none" && !blip ? { fill } : {}),
          ...(line ? { line } : {}),
          ...(ph && TITLE.has(ph.type) ? { title: true } : {}),
          ...(bodyAttr("vert") && bodyAttr("vert") !== "horz" ? { vertical: true } : {}),
        };
        out.shapes.push(shape);
      }
    };

    const showMaster = slide.xml.attrs.showMasterSp !== "0" && layout?.xml.attrs.showMasterSp !== "0";
    if (master && showMaster) readTree(trees.master, master, "master", IDENTITY);
    if (layout) readTree(trees.layout, layout, "layout", IDENTITY);
    readTree(trees.slide, slide, "slide", IDENTITY);

    // Speaker notes: the notes page's body placeholder.
    const notesRel = relOfType(slide, "notesSlide");
    const notes = notesRel ? load(notesRel.target) : null;
    if (notes) {
      const body = kids(path(notes.xml, "cSld", "spTree")).find((s) => phOf(s)?.type === "body");
      const ctx: Ctx = { theme, clrMap, rels: notes.rels, part: notes.path };
      const paragraphs = kids(kid(body, "txBody"), "p").map((p) => readParagraph(p, { styles: [], scale: 1, lnReduction: 0 }, ctx));
      if (paragraphs.some((p) => p.runs.some((r) => r.text.trim()))) out.notes = paragraphs.map((p) => ({ runs: p.runs.map(({ text, size, bold, italic, underline }) => ({ text, size, ...(bold ? { bold } : {}), ...(italic ? { italic } : {}), ...(underline ? { underline } : {}) })) }));
    }
    slides.push(out);
  }
  if (!slides.length && !slideIds.length) {
    // An empty presentation is still one.
  }
  const core = raw("docProps/core.xml");
  const titleNode = core ? findDeep(parseXml(utf8.decode(core)), "title") : undefined;
  const title = titleNode ? textOf(titleNode).trim() : "";
  return { width, height, slides, media, ...(title ? { title } : {}), skipped };
}

function elementsRoot(root: XNode): XNode {
  return kids(root)[0] ?? root;
}
function findDeep(n: XNode, name: string): XNode | undefined {
  for (const c of kids(n)) {
    if (localName(c.name) === name) return c;
    const f = findDeep(c, name);
    if (f) return f;
  }
  return undefined;
}
function findPic(n: XNode | undefined): XNode | undefined {
  if (!n) return undefined;
  for (const c of kids(n)) {
    if (localName(c.name) === "pic") return c;
    const f = findPic(c);
    if (f) return f;
  }
  return undefined;
}

interface Chain {
  /** List styles from the most specific (the shape's) to the least. */
  styles: XNode[];
  fontColour?: string;
  fontFamily?: string;
  /** The shape's autofit font scale, applied to sizes. */
  scale: number;
  lnReduction: number;
}

const BULLET_TAGS = new Set(["buNone", "buChar", "buAutoNum", "buBlip"]);

function readParagraph(p: XNode, chain: Chain, ctx: Ctx): PptxParagraph {
  const pPr = kid(p, "pPr");
  const level = Math.max(0, Math.min(8, num(pPr?.attrs.lvl)));
  const levels = chain.styles.map((s) => kid(s, `lvl${level + 1}pPr`) ?? (level === 0 ? kid(s, "defPPr") : undefined)).filter((x): x is XNode => !!x);
  const pNodes = [pPr, ...levels].filter((x): x is XNode => !!x);
  const pAttr = (a: string) => pNodes.map((n) => n.attrs[a]).find((v) => v !== undefined);
  const pChild = (name: string) => pNodes.map((n) => kid(n, name)).find((x) => x);
  const defRPrs = levels.map((l) => kid(l, "defRPr")).filter((x): x is XNode => !!x);

  const runs: PptxRun[] = [];
  const runOf = (rPr: XNode | undefined, text: string) => {
    const nodes = [rPr, ...defRPrs].filter((x): x is XNode => !!x);
    const attr = (a: string) => nodes.map((n) => n.attrs[a]).find((v) => v !== undefined);
    let colour: string | undefined;
    for (const n of nodes.slice(0, 1)) colour = fillOf(n, ctx) as string | undefined;
    if (colour === undefined && chain.fontColour) colour = chain.fontColour;
    if (colour === undefined) for (const n of nodes.slice(1)) if ((colour = fillOf(n, ctx) as string | undefined) !== undefined) break;
    const latin = nodes.map((n) => kid(n, "latin")?.attrs.typeface).find((v) => v);
    const font = latin === "+mj-lt" ? ctx.theme.major : latin === "+mn-lt" ? ctx.theme.minor : latin || chain.fontFamily || ctx.theme.minor;
    const size = (num(attr("sz"), 1800) / 100) * chain.scale;
    const u = attr("u");
    const strike = attr("strike");
    const baseline = num(attr("baseline")) / 1000;
    const link = rPr ? kid(rPr, "hlinkClick")?.attrs["r:id"] : undefined;
    const target = link ? ctx.rels.get(link) : undefined;
    const run: PptxRun = {
      text,
      size: Math.round(size * 10) / 10,
      ...(bool(attr("b")) ? { bold: true } : {}),
      ...(bool(attr("i")) ? { italic: true } : {}),
      ...(u && u !== "none" ? { underline: true } : {}),
      ...(strike && strike !== "noStrike" ? { strike: true } : {}),
      ...(baseline ? { baseline } : {}),
      font,
      ...(colour && colour !== "none" ? { color: colour } : {}),
      ...(target?.external && /^(https?:|mailto:)/i.test(target.target) ? { link: target.target } : {}),
    };
    // A run like the one before it (a line break, a field) joins it.
    const last = runs[runs.length - 1];
    if (last && JSON.stringify({ ...last, text: "" }) === JSON.stringify({ ...run, text: "" })) last.text += text;
    else runs.push(run);
  };
  for (const c of kids(p)) {
    const n = localName(c.name);
    if (n === "r" || n === "fld") runOf(kid(c, "rPr"), textOf(kid(c, "t") ?? { name: "", attrs: {}, children: [] }));
    else if (n === "br") runOf(kid(c, "rPr"), "\n");
  }
  const endSize = num(([kid(p, "endParaRPr"), ...defRPrs].find((n) => n?.attrs.sz !== undefined))?.attrs.sz, 1800) / 100 * chain.scale;

  const para: PptxParagraph = { runs };
  const align = ALIGN[pAttr("algn") ?? "l"];
  if (align && align !== "l") para.align = align;
  const marL = num(pAttr("marL"));
  if (marL) para.indent = marL;
  const first = num(pAttr("indent"));
  if (first) para.firstLine = first;
  if (level) para.level = level;
  if (!runs.length) para.size = Math.round(endSize * 10) / 10;
  const bulletNode = pNodes.map((n) => kids(n).find((c) => BULLET_TAGS.has(localName(c.name)))).find((x) => x);
  if (bulletNode && localName(bulletNode.name) === "buChar" && runs.some((r) => r.text.trim())) {
    const font = pChild("buFont")?.attrs.typeface;
    const clr = pChild("buClr");
    const colour = clr ? colourOf(colourChild(clr), ctx) : undefined;
    para.bullet = { char: bulletNode.attrs.char || "\u2022", ...(font && !font.startsWith("+") ? { font } : {}), ...(colour ? { color: colour } : {}) };
  } else if (bulletNode && localName(bulletNode.name) === "buAutoNum" && runs.some((r) => r.text.trim())) {
    para.bullet = { numbered: bulletNode.attrs.type ?? "arabicPeriod", ...(bulletNode.attrs.startAt ? { start: num(bulletNode.attrs.startAt, 1) } : {}) };
  } else if (bulletNode && localName(bulletNode.name) === "buBlip" && runs.some((r) => r.text.trim())) para.bullet = { char: "\u2022" };
  const size = runs[0]?.size ?? endSize;
  const spacing = (name: string) => {
    const s = pChild(name);
    const pts = kid(s, "spcPts");
    const pct = kid(s, "spcPct");
    if (pts) return num(pts.attrs.val) / 100;
    if (pct) return (num(pct.attrs.val) / 100000) * size * 1.2;
    return undefined;
  };
  const before = spacing("spcBef");
  const after = spacing("spcAft");
  if (before) para.spaceBefore = Math.round(before * 10) / 10;
  if (after) para.spaceAfter = Math.round(after * 10) / 10;
  const ln = pChild("lnSpc");
  if (kid(ln, "spcPct")) {
    const pct = num(kid(ln, "spcPct")!.attrs.val) / 1000 - chain.lnReduction * 100;
    if (Math.abs(pct - 100) > 0.5) para.lineSpacingPct = Math.max(10, Math.round(pct));
  } else if (kid(ln, "spcPts")) para.lineSpacingPts = num(kid(ln, "spcPts")!.attrs.val) / 100;
  return para;
}

/**
 * PowerPoint's default table style, Medium Style 2 – Accent 1, which files name without defining.
 * Taken from the parts and colours the specification's preset table styles give it.
 */
const BUILT_IN_TABLE_STYLES = `<s><a:tblStyle styleId="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}" styleName="Medium Style 2 - Accent 1"><a:wholeTbl><a:tcTxStyle><a:fontRef idx="minor"/><a:schemeClr val="dk1"/></a:tcTxStyle><a:tcStyle><a:tcBdr><a:insideH><a:ln w="12700"><a:solidFill><a:schemeClr val="lt1"/></a:solidFill></a:ln></a:insideH></a:tcBdr><a:fill><a:solidFill><a:schemeClr val="accent1"><a:tint val="20000"/></a:schemeClr></a:solidFill></a:fill></a:tcStyle></a:wholeTbl><a:band1H><a:tcStyle><a:fill><a:solidFill><a:schemeClr val="accent1"><a:tint val="40000"/></a:schemeClr></a:solidFill></a:fill></a:tcStyle></a:band1H><a:band1V><a:tcStyle><a:fill><a:solidFill><a:schemeClr val="accent1"><a:tint val="40000"/></a:schemeClr></a:solidFill></a:fill></a:tcStyle></a:band1V><a:lastCol><a:tcTxStyle b="on"><a:fontRef idx="minor"/><a:schemeClr val="lt1"/></a:tcTxStyle><a:tcStyle><a:fill><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:fill></a:tcStyle></a:lastCol><a:firstCol><a:tcTxStyle b="on"><a:fontRef idx="minor"/><a:schemeClr val="lt1"/></a:tcTxStyle><a:tcStyle><a:fill><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:fill></a:tcStyle></a:firstCol><a:lastRow><a:tcTxStyle b="on"><a:fontRef idx="minor"/><a:schemeClr val="lt1"/></a:tcTxStyle><a:tcStyle><a:fill><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:fill></a:tcStyle></a:lastRow><a:firstRow><a:tcTxStyle b="on"><a:fontRef idx="minor"/><a:schemeClr val="lt1"/></a:tcTxStyle><a:tcStyle><a:fill><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:fill></a:tcStyle></a:firstRow></a:tblStyle></s>`;

function readTable(tbl: XNode | undefined, ctx: Ctx, box: { x: number; y: number; w: number; h: number }, tableStyles: Map<string, XNode>, defaultText: XNode | undefined): PptxShape | null {
  if (!tbl) return null;
  const cols = kids(kid(tbl, "tblGrid"), "gridCol").map((c) => num(c.attrs.w));
  if (!cols.length) return null;
  const tblPr = kid(tbl, "tblPr");
  const style = tableStyles.get(textOf(kid(tblPr, "tableStyleId") ?? { name: "", attrs: {}, children: [] }).trim());
  const flag = (a: string) => bool(tblPr?.attrs[a]);
  const trs = kids(tbl, "tr");
  // The table style's parts that reach a cell, the most specific last.
  const partsOf = (r: number, c: number) => {
    if (!style) return [];
    const names = ["wholeTbl"];
    const lastRow = flag("lastRow") && r === trs.length - 1;
    const bodyRow = r - (flag("firstRow") ? 1 : 0);
    if (flag("bandRow") && bodyRow >= 0 && !lastRow) names.push(bodyRow % 2 === 0 ? "band1H" : "band2H");
    const bodyCol = c - (flag("firstCol") ? 1 : 0);
    if (flag("bandCol") && bodyCol >= 0 && !(flag("lastCol") && c === cols.length - 1)) names.push(bodyCol % 2 === 0 ? "band1V" : "band2V");
    if (flag("lastCol") && c === cols.length - 1) names.push("lastCol");
    if (flag("firstCol") && c === 0) names.push("firstCol");
    if (lastRow) names.push("lastRow");
    if (flag("firstRow") && r === 0) names.push("firstRow");
    return names.map((n) => kid(style, n)).filter((x): x is XNode => !!x);
  };
  const tx1 = colourOf({ name: "a:schemeClr", attrs: { val: "tx1" }, children: [] }, ctx);
  // Lines from the table style, or the first cell's own (a table written with one line all round).
  const firstTcPr = kid(kid(trs[0], "tc"), "tcPr");
  const insideH = path(style, "wholeTbl", "tcStyle", "tcBdr", "insideH", "ln") ?? kid(firstTcPr, "lnT") ?? kid(firstTcPr, "lnL");
  const borderColour = insideH ? fillOf(insideH, ctx) : undefined;
  const rows = trs.map((tr, r) => ({
    height: num(tr.attrs.h),
    cells: kids(tr, "tc").map((tc, c): PptxCell => {
      const tcPr = kid(tc, "tcPr");
      let styleFill: string | "none" | undefined;
      let styleColour: string | undefined;
      let styleBold: boolean | undefined;
      for (const part of partsOf(r, c)) {
        const tcStyle = kid(part, "tcStyle");
        const f = fillOf(kid(tcStyle, "fill"), ctx) ?? colourOf(colourChild(kid(tcStyle, "fillRef")), ctx);
        if (f !== undefined) styleFill = f;
        const tx = kid(part, "tcTxStyle");
        const colour = colourOf(colourChild(tx), ctx);
        if (colour) styleColour = colour;
        if (tx?.attrs.b === "on") styleBold = true;
        else if (tx?.attrs.b === "off") styleBold = false;
      }
      const fill = fillOf(tcPr, ctx) ?? styleFill;
      const chain: Chain = { styles: defaultText ? [defaultText] : [], fontColour: styleColour ?? tx1, scale: 1, lnReduction: 0 };
      const paragraphs = kids(kid(tc, "txBody"), "p").map((p) => readParagraph(p, chain, ctx));
      if (styleBold) for (const p of paragraphs) for (const run of p.runs) run.bold ??= true;
      const anchor = tcPr?.attrs.anchor;
      return {
        paragraphs,
        ...(num(tc.attrs.gridSpan, 1) > 1 ? { span: num(tc.attrs.gridSpan, 1) } : {}),
        ...(num(tc.attrs.rowSpan, 1) > 1 ? { rowSpan: num(tc.attrs.rowSpan, 1) } : {}),
        ...(bool(tc.attrs.hMerge) || bool(tc.attrs.vMerge) ? { merged: true } : {}),
        ...(fill && fill !== "none" ? { fill } : {}),
        ...(anchor === "ctr" || anchor === "b" ? { anchor } : {}),
      };
    }),
  }));
  return { type: "table", ...box, columns: cols, rows, ...(insideH && borderColour && borderColour !== "none" ? { border: { color: borderColour, width: num(insideH.attrs.w, 12700) } } : {}) };
}
