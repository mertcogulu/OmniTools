/**
 * PowerPoint 97–2003 (.ppt) reader, own code from [MS-PPT] and [MS-ODRAW]: the persist directory
 * of the last save, the document's fonts, pictures, hyperlinks and slide lists, the main masters'
 * colour schemes, text styles and shapes, and each slide's Office Art drawing (placeholders with
 * their outline text, text boxes, preset shapes, freeforms, pictures, lines, groups and
 * backgrounds), its notes and whether it is hidden; into the slide model shared with the PPTX
 * reader and writer.
 */
import { ToolError } from "@/lib/validation/errors";
import { isCfb, readCfb } from "./cfb";
import { summaryTitle } from "./doc";
import { pictureFormat, type Presentation, type PresentationSkipped } from "./pptx";
import type { PptxBullet, PptxLineStyle, PptxParagraph, PptxRun, PptxShape, PptxSlide, PptxTextBox } from "./pptx-writer";
import { serializeOutline, scaleOutline, type PathCommand, type SubPath } from "./shape-geometry";

/** EMU in a master unit (576 per inch). */
const MU = 914400 / 576;

const u16 = (b: Uint8Array, i: number) => (i + 2 <= b.length ? b[i]! | (b[i + 1]! << 8) : 0);
const u32 = (b: Uint8Array, i: number) => (i + 4 <= b.length ? (b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16) | (b[i + 3]! << 24)) >>> 0 : 0);
const i16 = (b: Uint8Array, i: number) => (u16(b, i) << 16) >> 16;
const i32 = (b: Uint8Array, i: number) => u32(b, i) | 0;
const hex = (r: number, g: number, b: number) => [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();

/** A record: its type, instance and version, and where its body starts and ends. */
interface Rec {
  type: number;
  inst: number;
  ver: number;
  start: number;
  end: number;
}
function recAt(b: Uint8Array, at: number, limit: number): Rec | null {
  if (at < 0 || at + 8 > limit) return null;
  const head = u16(b, at);
  return { ver: head & 0xf, inst: head >> 4, type: u16(b, at + 2), start: at + 8, end: Math.min(limit, at + 8 + u32(b, at + 4)) };
}
function kids(b: Uint8Array, r: Rec | null | undefined): Rec[] {
  const out: Rec[] = [];
  if (!r) return out;
  let p = r.start;
  while (p + 8 <= r.end && out.length < 100_000) {
    const k = recAt(b, p, r.end)!;
    out.push(k);
    if (k.end <= p) break;
    p = k.start + u32(b, p + 4);
  }
  return out;
}
const kid = (b: Uint8Array, r: Rec | null | undefined, type: number, inst?: number) => kids(b, r).find((k) => k.type === type && (inst === undefined || k.inst === inst));
/** The first record of a type anywhere below `r`. */
function find(b: Uint8Array, r: Rec | null | undefined, type: number, depth = 0): Rec | undefined {
  if (!r || depth > 12) return undefined;
  for (const k of kids(b, r)) {
    if (k.type === type) return k;
    if (k.ver === 0xf) {
      const f = find(b, k, type, depth + 1);
      if (f) return f;
    }
  }
  return undefined;
}
const utf16 = (b: Uint8Array, start: number, end: number) => {
  let s = "";
  for (let i = start; i + 1 < end; i += 2) s += String.fromCharCode(u16(b, i));
  return s;
};
const latin1 = (b: Uint8Array, start: number, end: number) => {
  let s = "";
  for (let i = start; i < end; i++) s += String.fromCharCode(b[i]!);
  return s;
};

// --- Text properties -------------------------------------------------------------------------------

type Colour = { rgb: string } | { scheme: number };
interface PF {
  bullet?: boolean;
  bulletChar?: string;
  bulletFont?: number;
  bulletColour?: Colour;
  bulletHasColour?: boolean;
  bulletHasFont?: boolean;
  align?: number;
  /** Percent of single, or negative: exact in master units. */
  lineSpacing?: number;
  spaceBefore?: number;
  spaceAfter?: number;
  /** Text and first-line (bullet) positions in master units. */
  leftMargin?: number;
  indent?: number;
}
interface CF {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  font?: number;
  size?: number;
  colour?: Colour;
  position?: number;
  pp9rt?: number;
}
const colourIndex = (b: Uint8Array, p: number): Colour => (b[p + 3] === 0xfe ? { rgb: hex(b[p]!, b[p + 1]!, b[p + 2]!) } : { scheme: b[p + 3]! & 7 });

/** A TextPFException: its masks, then the fields they announce, in the order the format keeps. */
function readPF(b: Uint8Array, p: number): [PF, number] {
  const m = u32(b, p);
  p += 4;
  const pf: PF = {};
  if (m & 0xf) {
    const flags = u16(b, p);
    if (m & 0x1) pf.bullet = !!(flags & 0x1);
    if (m & 0x2) pf.bulletHasFont = !!(flags & 0x2);
    if (m & 0x4) pf.bulletHasColour = !!(flags & 0x4);
    p += 2;
  }
  if (m & 0x80) {
    const c = u16(b, p);
    if (c) pf.bulletChar = String.fromCharCode(c >= 0xf000 && c <= 0xf0ff ? c - 0xf000 : c);
    p += 2;
  }
  if (m & 0x10) {
    pf.bulletFont = u16(b, p);
    p += 2;
  }
  if (m & 0x40) p += 2;
  if (m & 0x20) {
    pf.bulletColour = colourIndex(b, p);
    p += 4;
  }
  if (m & 0x800) {
    pf.align = u16(b, p);
    p += 2;
  }
  if (m & 0x1000) {
    pf.lineSpacing = i16(b, p);
    p += 2;
  }
  if (m & 0x2000) {
    pf.spaceBefore = i16(b, p);
    p += 2;
  }
  if (m & 0x4000) {
    pf.spaceAfter = i16(b, p);
    p += 2;
  }
  if (m & 0x100) {
    pf.leftMargin = i16(b, p);
    p += 2;
  }
  if (m & 0x400) {
    pf.indent = i16(b, p);
    p += 2;
  }
  if (m & 0x8000) p += 2;
  if (m & 0x100000) p += 2 + 4 * u16(b, p);
  if (m & 0x10000) p += 2;
  if (m & 0xe0000) p += 2;
  if (m & 0x200000) p += 2;
  return [pf, p];
}

/** A TextCFException: its masks, then the fields they announce. */
function readCF(b: Uint8Array, p: number): [CF, number] {
  const m = u32(b, p);
  p += 4;
  const cf: CF = {};
  if (m & 0x3cb7) {
    const style = u16(b, p);
    if (m & 0x1) cf.bold = !!(style & 0x1);
    if (m & 0x2) cf.italic = !!(style & 0x2);
    if (m & 0x4) cf.underline = !!(style & 0x4);
    if (m & 0x3c00) cf.pp9rt = (style >> 10) & 0xf;
    p += 2;
  }
  if (m & 0x10000) {
    cf.font = u16(b, p);
    p += 2;
  }
  if (m & 0x200000) p += 2;
  if (m & 0x400000) p += 2;
  if (m & 0x800000) p += 2;
  if (m & 0x20000) {
    cf.size = u16(b, p);
    p += 2;
  }
  if (m & 0x40000) {
    cf.colour = colourIndex(b, p);
    p += 4;
  }
  if (m & 0x80000) {
    cf.position = i16(b, p);
    p += 2;
  }
  if (m & 0x100000) p += 4;
  if (m & 0x1000000) p += 2;
  if (m & 0x2000000) p += 2;
  if (m & 0x4000000) p += 4;
  return [cf, p];
}

/** Styles by level (up to five) of one text type, from a TextMasterStyleAtom. */
function readMasterStyle(b: Uint8Array, r: Rec): { pf: PF; cf: CF }[] {
  const out: { pf: PF; cf: CF }[] = [];
  const count = Math.min(5, u16(b, r.start));
  let p = r.start + 2;
  for (let k = 0; k < count && p < r.end; k++) {
    const level = r.inst >= 5 ? Math.min(4, u16(b, p)) : k;
    if (r.inst >= 5) p += 2;
    const [pf, q] = readPF(b, p);
    const [cf, q2] = readCF(b, q);
    out[level] = { pf, cf };
    p = q2;
  }
  return out;
}

/**
 * A shape's own ruler (TextRulerAtom): text and bullet positions by indent level, in master
 * units, which take the place of the master's for that shape.
 */
type Ruler = { leftMargin?: number; indent?: number }[];
function readRuler(b: Uint8Array, r: Rec): Ruler {
  const m = u32(b, r.start);
  let p = r.start + 4;
  if (m & 0x2) p += 2;
  if (m & 0x1) p += 2;
  if (m & 0x4) p += 2 + 4 * u16(b, p);
  const out: Ruler = [];
  for (let level = 0; level < 5 && p <= r.end; level++) {
    const entry: { leftMargin?: number; indent?: number } = {};
    if (m & (0x8 << level)) {
      entry.leftMargin = i16(b, p);
      p += 2;
    }
    if (m & (0x100 << level)) {
      entry.indent = i16(b, p);
      p += 2;
    }
    out.push(entry);
  }
  return out;
}

/** Numbering from the PowerPoint 2000 extension: per pp9rt index, the scheme and first number. */
function readProps9(b: Uint8Array, r: Rec | undefined): ({ scheme: number; start: number } | null)[] {
  const out: ({ scheme: number; start: number } | null)[] = [];
  if (!r) return out;
  let p = r.start;
  while (p + 4 <= r.end && out.length < 64) {
    const m = u32(b, p);
    p += 4;
    if (m & 0x800000) p += 2;
    let has = false;
    if (m & 0x2000000) {
      has = !!u16(b, p);
      p += 2;
    }
    let num: { scheme: number; start: number } | null = null;
    if (m & 0x1000000) {
      num = { scheme: u16(b, p), start: i16(b, p + 2) || 1 };
      p += 4;
    }
    out.push(has && num ? num : null);
    // The character part (TextCFException9): its masks and the 2010 run id.
    const cm = u32(b, p);
    p += 4;
    if (cm & 0x100000) p += 4;
    // The special part (TextSIException): spelling, languages, bidi, run id and smart tags.
    const sm = u32(b, p);
    p += 4;
    if (sm & 0x1) p += 2;
    if (sm & 0x2) p += 2;
    if (sm & 0x4) p += 2;
    if (sm & 0x40) p += 2;
    if (sm & 0x20) p += 4;
    if (sm & 0x200) p += 4 + 4 * u32(b, p);
  }
  return out;
}

const SCHEMES = ["alphaLcPeriod", "alphaUcPeriod", "arabicParenR", "arabicPeriod", "romanLcParenBoth", "romanLcParenR", "romanLcPeriod", "romanUcPeriod", "alphaLcParenBoth", "alphaLcParenR", "alphaUcParenBoth", "alphaUcParenR", "arabicParenBoth", "arabicPlain", "romanUcParenBoth", "romanUcParenR"];

/** Office Art shape types (MSOSPT) as DrawingML presets. */
const SHAPE_TYPES: Record<number, string> = {
  1: "rect", 2: "roundRect", 3: "ellipse", 4: "diamond", 5: "triangle", 6: "rtTriangle", 7: "parallelogram", 8: "trapezoid", 9: "hexagon", 10: "octagon",
  11: "plus", 12: "star5", 13: "rightArrow", 14: "rightArrow", 15: "homePlate", 16: "cube", 17: "wedgeRoundRectCallout", 18: "star16", 21: "plaque", 22: "can",
  23: "donut", 55: "chevron", 56: "pentagon", 57: "noSmoking", 58: "star8", 59: "star16", 60: "star32", 61: "wedgeRectCallout", 62: "wedgeRoundRectCallout",
  63: "wedgeEllipseCallout", 64: "wave", 65: "foldedCorner", 66: "leftArrow", 67: "downArrow", 68: "upArrow", 69: "leftRightArrow", 70: "upDownArrow",
  71: "irregularSeal1", 72: "irregularSeal2", 73: "lightningBolt", 74: "heart", 76: "quadArrow", 84: "bevel", 85: "leftBracket", 86: "rightBracket",
  87: "leftBrace", 88: "rightBrace", 92: "star24", 94: "notchedRightArrow", 95: "blockArc", 96: "smileyFace", 109: "flowChartProcess", 110: "flowChartDecision",
  111: "flowChartInputOutput", 112: "flowChartPredefinedProcess", 113: "flowChartInternalStorage", 114: "flowChartDocument", 115: "flowChartMultidocument",
  116: "flowChartTerminator", 117: "flowChartPreparation", 118: "flowChartManualInput", 119: "flowChartManualOperation", 120: "flowChartConnector",
  121: "flowChartPunchedCard", 122: "flowChartPunchedTape", 123: "flowChartSummingJunction", 124: "flowChartOr", 125: "flowChartCollate", 126: "flowChartSort",
  127: "flowChartExtract", 128: "flowChartMerge", 129: "flowChartOfflineStorage", 130: "flowChartOnlineStorage", 131: "flowChartMagneticTape",
  132: "flowChartMagneticDisk", 133: "flowChartMagneticDrum", 134: "flowChartDisplay", 135: "flowChartDelay", 176: "flowChartAlternateProcess",
  177: "flowChartOffpageConnector", 183: "sun", 184: "moon", 185: "bracketPair", 186: "bracePair", 187: "star4", 188: "doubleWave",
};
const LINE_TYPES = new Set([20, 32, 33, 34, 35, 36, 37, 38, 39, 40]);
const TITLE_PLACEHOLDERS = new Set([1, 3, 13, 15, 17]);

// --- Shapes ----------------------------------------------------------------------------------------

/** A shape's properties: id → value, with complex data where it has some. */
type Props = Map<number, { v: number; data?: Uint8Array }>;
function readProps(b: Uint8Array, r: Rec, into: Props) {
  const n = r.inst;
  let data = r.start + n * 6;
  for (let k = 0; k < n; k++) {
    const at = r.start + k * 6;
    if (at + 6 > r.end) break;
    const opid = u16(b, at);
    const v = u32(b, at + 2);
    const id = opid & 0x3fff;
    if (opid & 0x8000) {
      into.set(id, { v, data: b.subarray(Math.min(data, r.end), Math.min(data + v, r.end)) });
      data += v;
    } else into.set(id, { v });
  }
}
/** A boolean property: bit `bit` of the set, when its "use" bit (16 higher) says it is set here. */
function flag(props: Props, id: number, bit: number, fallback: boolean): boolean {
  const p = props.get(id);
  if (!p || !(p.v & (1 << (bit + 16)))) return fallback;
  return !!(p.v & (1 << bit));
}
/** The points of a freeform (pVertices with pSegmentInfo) as subpaths. */
function freeform(props: Props): SubPath[] | null {
  const verts = props.get(0x0145)?.data;
  const segs = props.get(0x0146)?.data;
  if (!verts || verts.length < 6) return null;
  const count = u16(verts, 0);
  const size = u16(verts, 4);
  const elem = size === 0xfff0 ? 4 : size;
  const pts: [number, number][] = [];
  for (let k = 0; k < count && 6 + (k + 1) * elem <= verts.length; k++) {
    const at = 6 + k * elem;
    pts.push(elem === 8 ? [i32(verts, at), i32(verts, at + 4)] : [i16(verts, at), i16(verts, at + 2)]);
  }
  if (pts.length < 2) return null;
  const paths: SubPath[] = [];
  let cur: PathCommand[] = [];
  const close = () => {
    if (cur.length > 1) paths.push({ commands: cur, fill: true, stroke: true });
    cur = [];
  };
  let v = 0;
  const segList: number[] = [];
  if (segs && segs.length >= 6) {
    const n = u16(segs, 0);
    const sz = u16(segs, 4) === 4 ? 4 : 2;
    for (let k = 0; k < n && 6 + (k + 1) * sz <= segs.length; k++) segList.push(u16(segs, 6 + k * sz));
  } else {
    segList.push(0x4000, (pts.length - 1) | 0, 0x8000);
  }
  for (const s of segList) {
    const type = s >> 13;
    const n = s & 0x1fff;
    if (type === 2) {
      close();
      const p = pts[v++];
      if (p) cur.push({ op: "M", x: p[0], y: p[1] });
    } else if (type === 0) {
      for (let k = 0; k < Math.max(1, n); k++) {
        const p = pts[v++];
        if (p) cur.push({ op: cur.length ? "L" : "M", x: p[0], y: p[1] });
      }
    } else if (type === 1) {
      for (let k = 0; k < Math.max(1, n); k++) {
        const [a, c, e] = [pts[v], pts[v + 1], pts[v + 2]];
        v += 3;
        if (a && c && e) cur.push({ op: "C", x1: a[0], y1: a[1], x2: c[0], y2: c[1], x: e[0], y: e[1] });
      }
    } else if (type === 3) cur.push({ op: "Z" });
    else if (type === 4) close();
    else if (type === 5 || type === 6) v += 0;
  }
  close();
  return paths.length ? paths : null;
}

interface TextBlock {
  type: number;
  text: string;
  style?: Rec;
}
interface Master {
  scheme: string[];
  styles: Map<number, { pf: PF; cf: CF }[]>;
  shapes: PptxShape[];
  background?: { colour?: string; picture?: string };
}

/** A device-independent bitmap (a BMP without its file header) as a BMP file. */
function dibToBmp(dib: Uint8Array): Uint8Array | null {
  const size = u32(dib, 0);
  if (dib.length < 40 || size < 40 || size > 124) return null;
  const bits = u16(dib, 14);
  const compression = u32(dib, 16);
  const colours = u32(dib, 32) || (bits <= 8 ? 1 << bits : 0);
  const masks = size === 40 && compression === 3 ? 12 : 0;
  const offset = 14 + size + masks + colours * 4;
  if (offset > dib.length + 14) return null;
  const out = new Uint8Array(dib.length + 14);
  out.set([0x42, 0x4d], 0);
  new DataView(out.buffer).setUint32(2, out.length, true);
  new DataView(out.buffer).setUint32(10, offset, true);
  out.set(dib, 14);
  return out;
}

export function readPpt(data: Uint8Array): Presentation {
  if (!isCfb(data)) throw new ToolError("wrong_format", { detail: "not a compound file" });
  const cfb = readCfb(data);
  const names = cfb.entries.map((e) => e.path.toLowerCase());
  if (names.includes("encryptioninfo") || names.includes("encryptedpackage")) throw new ToolError("encrypted", { detail: "encrypted package" });
  const b = cfb.read("PowerPoint Document");
  if (!b) throw new ToolError("wrong_format", { detail: names.includes("worddocument") ? "a Word document" : names.includes("workbook") ? "an Excel workbook" : "no PowerPoint Document stream" });
  const user = cfb.read("Current User");
  const pictures = cfb.read("Pictures");

  // The last save: its edit, the chain of earlier edits, and the persist directory they build.
  let editAt = -1;
  if (user && user.length >= 20) {
    const token = u32(user, 12);
    if (token === 0xf3d1c4df) throw new ToolError("encrypted", { detail: "encrypted document" });
    if (u16(user, 2) === 0x0ff6) editAt = u32(user, 16);
  }
  if (editAt < 0 || u16(b, editAt + 2) !== 0x0ff5) {
    // Without a usable Current User stream: the last edit in the stream.
    for (let p = b.length - 36; p >= 0; p--)
      if (u16(b, p + 2) === 0x0ff5 && u32(b, p + 4) >= 28 && u32(b, p + 4) <= 32 && (b[p]! & 0xf) === 0) {
        editAt = p;
        break;
      }
  }
  if (editAt < 0) throw new ToolError("corrupt", { detail: "no user edit" });
  const edits: number[] = [];
  const seenEdits = new Set<number>();
  let docRef = 1;
  for (let at = editAt; at >= 0 && at + 36 <= b.length && !seenEdits.has(at) && edits.length < 10_000; ) {
    if (u16(b, at + 2) !== 0x0ff5) break;
    seenEdits.add(at);
    if (!edits.length) {
      docRef = u32(b, at + 24) || 1;
      if (u32(b, at + 4) >= 32 && u32(b, at + 36)) throw new ToolError("encrypted", { detail: "encrypted session" });
    }
    edits.push(u32(b, at + 20));
    const last = u32(b, at + 16);
    if (!last || last === at) break;
    at = last;
  }
  const persist = new Map<number, number>();
  for (const dirAt of edits.reverse()) {
    const dir = recAt(b, dirAt, b.length);
    if (!dir || dir.type !== 0x1772) continue;
    let p = dir.start;
    while (p + 4 <= dir.end) {
      const head = u32(b, p);
      const id = head & 0xfffff;
      const n = head >>> 20;
      p += 4;
      for (let k = 0; k < n && p + 4 <= dir.end; k++, p += 4) persist.set(id + k, u32(b, p));
    }
  }
  const objAt = (ref: number) => {
    const at = persist.get(ref);
    return at === undefined ? null : recAt(b, at, b.length);
  };
  const doc = objAt(docRef);
  if (!doc || doc.type !== 0x03e8) throw new ToolError("corrupt", { detail: "no document container" });

  // The document: size, fonts, defaults, pictures, hyperlinks and the lists of masters, slides and notes.
  const docAtom = kid(b, doc, 0x03e9);
  const width = Math.round(i32(b, docAtom ? docAtom.start : 0) * MU) || 9144000;
  const height = Math.round(i32(b, docAtom ? docAtom.start + 4 : 0) * MU) || 6858000;
  const env = kid(b, doc, 0x03f2);
  const fonts = new Map<number, string>();
  for (const f of kids(b, kid(b, env, 0x07d5)).filter((k) => k.type === 0x0fb7)) fonts.set(f.inst, utf16(b, f.start, Math.min(f.end, f.start + 64)).replace(/\0[\s\S]*$/, "").trim());
  const fontName = (ref: number | undefined) => (ref === undefined ? undefined : fonts.get(ref));
  const defaultCF = kid(b, env, 0x0fa4) ? readCF(b, kid(b, env, 0x0fa4)!.start)[0] : {};
  const defaultOther = kid(b, env, 0x0fa3, 4) ? readMasterStyle(b, kid(b, env, 0x0fa3, 4)!) : [];

  const skipped: PresentationSkipped = { charts: 0, media: 0, objects: 0, pictures: 0 };
  const media = new Map<string, Uint8Array>();
  const dgg = kid(b, kid(b, doc, 0x040b), 0xf000);
  const store = kids(b, kid(b, dgg, 0xf001));
  const defaults: Props = new Map();
  const dggOpt = kid(b, dgg, 0xf00b);
  if (dggOpt) readProps(b, dggOpt, defaults);
  const pictureKeys = new Map<number, string | null>();
  /** A picture of the store by its 1-based index, as a media key, or null when its format isn't kept. */
  const picture = (pib: number): string | null => {
    if (pictureKeys.has(pib)) return pictureKeys.get(pib)!;
    const fbse = store[pib - 1];
    let key: string | null = null;
    if (fbse) {
      let blip: { buf: Uint8Array; rec: Rec } | null = null;
      if (fbse.type === 0xf007) {
        const embedded = fbse.start + 36 + (b[fbse.start + 33] ?? 0);
        const inner = recAt(b, embedded, fbse.end);
        if (inner && inner.type >= 0xf018) blip = { buf: b, rec: inner };
        else if (pictures) {
          const delay = recAt(pictures, u32(b, fbse.start + 28), pictures.length);
          if (delay && delay.type >= 0xf018 && delay.type <= 0xf117) blip = { buf: pictures, rec: delay };
        }
      } else if (fbse.type >= 0xf018) blip = { buf: b, rec: fbse };
      if (blip) {
        const { buf, rec } = blip;
        const two = (rec.type === 0xf01d || rec.type === 0xf02a ? [0x46b, 0x6e3] : rec.type === 0xf01e ? [0x6e1] : [0x7a9]).includes(rec.inst);
        const bytes = buf.slice(Math.min(rec.end, rec.start + (two ? 32 : 16) + 1), rec.end);
        const format = pictureFormat(bytes);
        const bmp = !format && rec.type === 0xf01f ? dibToBmp(bytes) : null;
        if (format || bmp) {
          key = `Pictures/image${pib}.${format === "jpg" ? "jpeg" : (format ?? "bmp")}`;
          media.set(key, bmp ?? bytes);
        }
      }
    }
    pictureKeys.set(pib, key);
    return key;
  };

  const links = new Map<number, string>();
  for (const h of kids(b, kid(b, doc, 0x0409)).filter((k) => k.type === 0x0fd7)) {
    const id = u32(b, kid(b, h, 0x0fd3)?.start ?? -8);
    const target = kids(b, h).find((k) => k.type === 0x0fba && k.inst === 1);
    const url = target ? utf16(b, target.start, target.end).replace(/\0+$/, "") : "";
    if (/^(https?:|mailto:|ftp:)/i.test(url)) links.set(id, url);
  }

  const lists = new Map<number, { persist: number; slideId: number; texts: TextBlock[] }[]>();
  for (const list of kids(b, doc).filter((k) => k.type === 0x0ff0)) {
    const entries: { persist: number; slideId: number; texts: TextBlock[] }[] = [];
    for (const k of kids(b, list)) {
      if (k.type === 0x03f3) entries.push({ persist: u32(b, k.start), slideId: u32(b, k.start + 12), texts: [] });
      const cur = entries[entries.length - 1];
      if (!cur) continue;
      if (k.type === 0x0f9f) cur.texts.push({ type: u32(b, k.start), text: "" });
      const t = cur.texts[cur.texts.length - 1];
      if (t && k.type === 0x0fa0) t.text = utf16(b, k.start, k.end);
      if (t && k.type === 0x0fa8) t.text = latin1(b, k.start, k.end);
      if (t && k.type === 0x0fa1) t.style = k;
    }
    lists.set(list.inst, entries);
  }
  // Numbering of outline text, from the document's PowerPoint 2000 extension.
  const outline9 = new Map<string, ReturnType<typeof readProps9>>();
  const o9 = find(b, kid(b, doc, 0x1388), 0x0fae);
  let o9head: string | null = null;
  for (const k of kids(b, o9)) {
    if (k.type === 0x0faf) o9head = `${u32(b, k.start)}:${u32(b, k.start + 4)}`;
    else if (k.type === 0x0fac && o9head) outline9.set(o9head, readProps9(b, k));
  }

  // --- Text into paragraphs ---
  interface Ctx {
    scheme: string[];
    styles: Map<number, { pf: PF; cf: CF }[]>;
  }
  const colourOf = (c: Colour | undefined, ctx: Ctx) => (!c ? undefined : "rgb" in c ? c.rgb : ctx.scheme[c.scheme]);
  /** The style of text type `type` at `level`: document defaults, the body or title style it derives from, its own. */
  const levelStyle = (type: number, level: number, ctx: Ctx): { pf: PF; cf: CF } => {
    const base = type === 5 || type === 7 || type === 8 ? 1 : type === 6 ? 0 : type;
    const pick = (t: number) => {
      const l = ctx.styles.get(t);
      return l?.[Math.min(level, l.length - 1)] ?? l?.[0];
    };
    const own = base !== type ? pick(type) : undefined;
    const chain = [{ pf: defaultOther[0]?.pf ?? {}, cf: { ...defaultCF, ...(defaultOther[0]?.cf ?? {}) } }, pick(base), own].filter((x): x is { pf: PF; cf: CF } => !!x);
    const pf: PF = Object.assign({}, ...chain.map((c) => c.pf));
    // A subtitle or centred title shows no bullet unless its own style asks for one.
    if (type === 5 || type === 6) {
      pf.bullet = own?.pf.bullet ?? false;
      if (own?.pf.leftMargin === undefined) delete pf.leftMargin;
      if (own?.pf.indent === undefined) delete pf.indent;
    }
    return { pf, cf: Object.assign({}, ...chain.map((c) => c.cf)) };
  };

  const paragraphsOf = (block: TextBlock, ctx: Ctx, props9: ReturnType<typeof readProps9>, ranges: { from: number; to: number; url: string }[], ruler: Ruler): PptxParagraph[] => {
    const text = block.text.replace(/\r$/, "");
    const total = text.length + 1;
    const pfRuns: { count: number; level: number; pf: PF }[] = [];
    const cfRuns: { count: number; cf: CF }[] = [];
    if (block.style) {
      let p = block.style.start;
      for (let used = 0; used < total && p + 10 <= block.style.end; ) {
        const count = u32(b, p);
        const level = Math.min(4, u16(b, p + 4));
        const [pf, q] = readPF(b, p + 6);
        pfRuns.push({ count, level, pf });
        used += count || total;
        p = q;
      }
      for (let used = 0; used < total && p + 8 <= block.style.end; ) {
        const count = u32(b, p);
        const [cf, q] = readCF(b, p + 4);
        cfRuns.push({ count, cf });
        used += count || total;
        p = q;
      }
    }
    const runAt = <T extends { count: number }>(runs: T[], i: number): T | undefined => {
      let used = 0;
      for (const r of runs) {
        used += r.count;
        if (i < used) return r;
      }
      return runs[runs.length - 1];
    };
    const out: PptxParagraph[] = [];
    const counters: number[] = [];
    let start = 0;
    for (const para of text.split("\r")) {
      const pr = runAt(pfRuns, start);
      const level = pr?.level ?? 0;
      const base = levelStyle(block.type, level, ctx);
      const pf: PF = { ...base.pf, ...(ruler[level] ?? {}), ...(pr?.pf ?? {}) };
      // Runs: one per change of character style or link.
      const runs: PptxRun[] = [];
      let i = start;
      const end = start + para.length;
      while (i < end) {
        const cr = runAt(cfRuns, i);
        let next = end;
        let used = 0;
        for (const r of cfRuns) {
          used += r.count;
          if (used > i) {
            next = Math.min(end, used);
            break;
          }
        }
        for (const r of ranges) {
          if (r.from > i && r.from < next) next = r.from;
          if (r.to > i && r.to < next) next = r.to;
        }
        if (next <= i) next = end;
        const cf: CF = { ...base.cf, ...(cr?.cf ?? {}) };
        const link = ranges.find((r) => r.from <= i && r.to >= next)?.url;
        const run: PptxRun = { text: para.slice(i - start, next - start).replace(/\v/g, "\n"), size: cf.size || 18 };
        if (cf.bold) run.bold = true;
        if (cf.italic) run.italic = true;
        if (cf.underline) run.underline = true;
        if (cf.position) run.baseline = Math.max(-100, Math.min(100, cf.position));
        const font = fontName(cf.font);
        if (font) run.font = font;
        const colour = colourOf(cf.colour, ctx);
        if (colour) run.color = colour;
        if (link) run.link = link;
        const prev = runs[runs.length - 1];
        if (prev && !prev.link && !link && JSON.stringify({ ...prev, text: "" }) === JSON.stringify({ ...run, text: "" })) prev.text += run.text;
        else runs.push(run);
        i = next;
      }
      const firstCF: CF = { ...base.cf, ...(runAt(cfRuns, start)?.cf ?? {}) };
      const size = firstCF.size || 18;
      const p: PptxParagraph = { runs };
      if (!runs.length) p.size = size;
      const align = ["l", "ctr", "r", "just"][pf.align ?? 0] as PptxParagraph["align"];
      if (align && align !== "l") p.align = align;
      if (level) p.level = level;
      if (pf.leftMargin !== undefined || pf.indent !== undefined) {
        const left = (pf.leftMargin ?? 0) * MU;
        const first = (pf.indent ?? 0) * MU;
        if (left) p.indent = Math.round(left);
        if (first - left) p.firstLine = Math.round(first - left);
      }
      if (pf.lineSpacing !== undefined && pf.lineSpacing !== 100) {
        if (pf.lineSpacing > 0) p.lineSpacingPct = pf.lineSpacing;
        else if (pf.lineSpacing < 0) p.lineSpacingPts = -pf.lineSpacing / 8;
      }
      const space = (v: number | undefined) => (v === undefined || v === 0 ? undefined : v > 0 ? Math.round((v / 100) * size * 1.2 * 10) / 10 : -v / 8);
      const before = space(pf.spaceBefore);
      const after = space(pf.spaceAfter);
      if (before) p.spaceBefore = before;
      if (after) p.spaceAfter = after;
      // Bullets, or numbers from the 2000 extension (counted on from the list's start).
      const num = props9[firstCF.pp9rt ?? 0];
      while (counters.length > level + 1) counters.pop();
      if (pf.bullet && para.trim()) {
        let bullet: PptxBullet;
        if (num) bullet = { numbered: SCHEMES[num.scheme] ?? "arabicPeriod", ...(num.start !== 1 ? { start: num.start } : {}) };
        else {
          const font = pf.bulletHasFont !== false ? fontName(pf.bulletFont) : undefined;
          const colour = pf.bulletHasColour ? colourOf(pf.bulletColour, ctx) : undefined;
          bullet = { char: pf.bulletChar ?? "•", ...(font ? { font } : {}), ...(colour ? { color: colour } : {}) };
        }
        p.bullet = bullet;
      }
      out.push(p);
      start = end + 1;
    }
    return out;
  };

  // --- Drawings ---
  interface Box {
    x: number;
    y: number;
    w: number;
    h: number;
  }
  type Map2 = (r: Box) => Box;
  const readDrawing = (holder: Rec, ctx: Ctx & { outline: TextBlock[]; slideId: number; masterShapes: boolean }, out: PptxShape[], bg: { colour?: string; picture?: string }) => {
    const dg = find(b, kid(b, holder, 0x040c), 0xf002) ?? kid(b, holder, 0xf002);
    if (!dg) return;
    const colourRef = (v: number | undefined, fallback?: string): string | undefined => {
      if (v === undefined) return fallback;
      const flags = v >>> 24;
      if (flags & 0x08) return ctx.scheme[v & 0xff] ?? fallback;
      if (flags & 0x10) return fallback;
      return hex(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff);
    };
    const shape = (sp: Rec, map: Map2) => {
      const fsp = kid(b, sp, 0xf00a);
      if (!fsp) return;
      const type = fsp.inst;
      const flags = u32(b, fsp.start + 4);
      if (flags & 0x8) return;
      const props: Props = new Map();
      for (const k of kids(b, sp)) if (k.type === 0xf00b || k.type === 0xf121 || k.type === 0xf122) readProps(b, k, props);
      const v = (id: number) => props.get(id)?.v;
      const fillColour = () => colourRef(v(0x0181), colourRef(defaults.get(0x0181)?.v, "FFFFFF"));
      if (flags & 0x400) {
        // The background shape.
        const fillType = v(0x0180) ?? 0;
        const blip = v(0x0186);
        const pic = fillType >= 2 && fillType <= 3 && blip ? picture(blip) : null;
        if (pic) bg.picture = pic;
        else if (flag(props, 0x01bf, 4, true)) bg.colour = fillColour();
        return;
      }
      if (flag(props, 0x03bf, 1, false)) return;
      const client = kid(b, sp, 0xf011);
      const ph = find(b, client, 0x0bc3);
      const phType = ph ? b[ph.start + 4]! : 0;
      if (ctx.masterShapes && ph) return;
      // The box: on the slide, or in the parent group's coordinates.
      const ca = kid(b, sp, 0xf010);
      const ch = kid(b, sp, 0xf00f);
      let box: Box | null = null;
      if (ca && ca.end - ca.start >= 16) box = { x: i32(b, ca.start + 4), y: i32(b, ca.start), w: i32(b, ca.start + 8) - i32(b, ca.start + 4), h: i32(b, ca.start + 12) - i32(b, ca.start) };
      else if (ca && ca.end - ca.start >= 8) box = { x: i16(b, ca.start + 2), y: i16(b, ca.start), w: i16(b, ca.start + 4) - i16(b, ca.start + 2), h: i16(b, ca.start + 6) - i16(b, ca.start) };
      else if (ch) box = map({ x: i32(b, ch.start), y: i32(b, ch.start + 4), w: i32(b, ch.start + 8) - i32(b, ch.start), h: i32(b, ch.start + 12) - i32(b, ch.start + 4) });
      if (!box) return;
      if (ca) box = { x: box.x * MU, y: box.y * MU, w: box.w * MU, h: box.h * MU };
      let rotation = ((((v(0x0004) ?? 0) | 0) / 65536) % 360 + 360) % 360;
      // A box turned between 45° and 135° (or 225° and 315°) is stored turned: turn it back.
      if (rotation % 180 >= 45 && rotation % 180 < 135) box = { x: box.x + box.w / 2 - box.h / 2, y: box.y + box.h / 2 - box.w / 2, w: box.h, h: box.w };
      rotation = Math.round(rotation * 100) / 100;
      const place = { x: Math.round(box.x), y: Math.round(box.y), w: Math.max(0, Math.round(box.w)), h: Math.max(0, Math.round(box.h)), ...(rotation ? { rotation } : {}), ...(flags & 0x40 ? { flipH: true } : {}), ...(flags & 0x80 ? { flipV: true } : {}) };

      const lineOn = flag(props, 0x01ff, 3, !(type === 202 || (ph && !LINE_TYPES.has(type))));
      const lineColour = colourRef(v(0x01c0), colourRef(defaults.get(0x01c0)?.v, "000000"));
      const lineWidth = v(0x01cb) ?? 9525;
      const dash = (v(0x01ce) ?? 0) !== 0;
      if (LINE_TYPES.has(type) || flags & 0x100) {
        if (!lineOn || !lineColour) return;
        out.push({ type: "line", ...place, color: lineColour, width: lineWidth, ...(dash ? { dash: true } : {}), ...(v(0x01d0) ? { startArrow: true } : {}), ...(v(0x01d1) ? { endArrow: true } : {}) });
        return;
      }
      const pib = v(0x0104);
      if (pib || type === 75) {
        const key = pib ? picture(pib) : null;
        if (key) {
          const f = (id: number) => Math.max(-1, Math.min(1, ((v(id) ?? 0) | 0) / 65536));
          const crop: [number, number, number, number] = [f(0x0102), f(0x0100), f(0x0103), f(0x0101)];
          out.push({ type: "picture", ...place, media: key, ...(crop.some((c) => c) ? { crop } : {}) });
        } else if (flags & 0x10) skipped.objects++;
        else if (pib) skipped.pictures++;
        return;
      }
      if (flags & 0x10) {
        skipped.objects++;
        return;
      }

      // Text: the shape's own, or a placeholder's outline text.
      const tb = kid(b, sp, 0xf00d);
      let block: TextBlock | undefined;
      const ranges: { from: number; to: number; url: string }[] = [];
      let props9 = readProps9(b, find(b, client, 0x0fac));
      let ruler: Ruler = [];
      if (tb) {
        let pendingLink: string | undefined;
        for (const k of kids(b, tb)) {
          if (k.type === 0x0f9f) block = { type: u32(b, k.start), text: "" };
          else if (k.type === 0x0fa0 && block) block.text = utf16(b, k.start, k.end);
          else if (k.type === 0x0fa8 && block) block.text = latin1(b, k.start, k.end);
          else if (k.type === 0x0fa1 && block) block.style = k;
          else if (k.type === 0x0fa6) ruler = readRuler(b, k);
          else if (k.type === 0x0f9e) {
            block = ctx.outline[u32(b, k.start)];
            if (block) props9 = outline9.get(`${ctx.slideId}:${block.type}`) ?? props9;
          } else if (k.type === 0x0ff2 && k.inst === 0) {
            const info = kid(b, k, 0x0ff3);
            pendingLink = info ? links.get(u32(b, info.start + 4)) : undefined;
          } else if (k.type === 0x0fdf && k.inst === 0) {
            if (pendingLink) ranges.push({ from: u32(b, k.start), to: u32(b, k.start + 4), url: pendingLink });
            pendingLink = undefined;
          }
        }
      }
      const paragraphs = block && block.text.replace(/[\r\v\s]/g, "") ? paragraphsOf(block, ctx, props9, ranges, ruler) : [];
      const outlinePaths = type === 0 ? freeform(props) : null;
      const geometry = SHAPE_TYPES[type];
      const bare = type === 202 || !!ph;
      const filled = flag(props, 0x01bf, 4, !bare);
      const fillType = v(0x0180) ?? 0;
      const fillBlip = fillType >= 2 && fillType <= 3 ? v(0x0186) : undefined;
      if (fillBlip && filled) {
        const key = picture(fillBlip);
        if (key) out.push({ type: "picture", ...place, media: key });
      }
      const fill = filled && !fillBlip && (v(0x0182) ?? 0x10000) > 0 ? fillColour() : undefined;
      const line: PptxLineStyle | undefined = lineOn && lineColour ? { color: lineColour, width: lineWidth, ...(dash ? { dash: true } : {}) } : undefined;
      if (!paragraphs.length && !fill && !line) return;
      const anchor = v(0x0087) ?? 0;
      const box2: PptxTextBox = {
        type: "text",
        ...place,
        paragraphs,
        wrap: (v(0x0085) ?? 0) !== 2,
        insets: [v(0x0081) ?? 91440, v(0x0082) ?? 45720, v(0x0083) ?? 91440, v(0x0084) ?? 45720],
        ...(anchor === 1 || anchor === 4 ? { anchor: "ctr" as const } : anchor === 2 || anchor === 5 || anchor === 7 || anchor === 9 ? { anchor: "b" as const } : {}),
        ...(outlinePaths ? { outline: serializeOutline(scaleOutline(outlinePaths, 0, 0, v(0x0142) ?? 21600, v(0x0143) ?? 21600)) } : geometry && geometry !== "rect" ? { geometry } : {}),
        ...(fill ? { fill } : {}),
        ...(line ? { line } : {}),
        ...(TITLE_PLACEHOLDERS.has(phType) ? { title: true } : {}),
        ...([1, 3, 5].includes(v(0x0088) ?? 0) ? { vertical: true } : {}),
      };
      out.push(box2);
    };
    const group = (gr: Rec, map: Map2, depth: number) => {
      const items = kids(b, gr);
      items.forEach((item, k) => {
        if (k === 0 || depth > 16) return;
        if (item.type === 0xf004) shape(item, map);
        else if (item.type === 0xf003) {
          // A group: its own coordinates (the FSPGR rectangle) stretched over its box.
          const head = kid(b, item, 0xf004);
          const spgr = kid(b, head, 0xf009);
          const ca = kid(b, head, 0xf010);
          const ch = kid(b, head, 0xf00f);
          let outer: Box | null = null;
          if (ca && ca.end - ca.start >= 16) outer = { x: i32(b, ca.start + 4) * MU, y: i32(b, ca.start) * MU, w: (i32(b, ca.start + 8) - i32(b, ca.start + 4)) * MU, h: (i32(b, ca.start + 12) - i32(b, ca.start)) * MU };
          else if (ca) outer = { x: i16(b, ca.start + 2) * MU, y: i16(b, ca.start) * MU, w: (i16(b, ca.start + 4) - i16(b, ca.start + 2)) * MU, h: (i16(b, ca.start + 6) - i16(b, ca.start)) * MU };
          else if (ch) outer = map({ x: i32(b, ch.start), y: i32(b, ch.start + 4), w: i32(b, ch.start + 8) - i32(b, ch.start), h: i32(b, ch.start + 12) - i32(b, ch.start + 4) });
          if (!spgr || !outer) return;
          const [gl, gt, gr2, gb] = [i32(b, spgr.start), i32(b, spgr.start + 4), i32(b, spgr.start + 8), i32(b, spgr.start + 12)];
          const sx = gr2 - gl ? outer.w / (gr2 - gl) : 1;
          const sy = gb - gt ? outer.h / (gb - gt) : 1;
          const o = outer;
          group(item, (r) => ({ x: o.x + (r.x - gl) * sx, y: o.y + (r.y - gt) * sy, w: r.w * sx, h: r.h * sy }), depth + 1);
        }
      });
    };
    const top = kid(b, dg, 0xf003);
    if (top) group(top, (r) => r, 0);
    for (const k of kids(b, dg)) if (k.type === 0xf004) shape(k, (r) => r);
  };

  // --- Masters ---
  const masters = new Map<number, Master>();
  const readScheme = (holder: Rec | null): string[] | null => {
    const s = holder ? kid(b, holder, 0x07f0, 1) : undefined;
    if (!s) return null;
    return Array.from({ length: 8 }, (_, k) => hex(b[s.start + k * 4]!, b[s.start + k * 4 + 1]!, b[s.start + k * 4 + 2]!));
  };
  const FALLBACK_SCHEME = ["FFFFFF", "000000", "808080", "000000", "BBE0E3", "333399", "009999", "99CC00"];
  // Main masters first, then title masters, which take styles (and maybe shapes) from their main master.
  const masterList = (lists.get(1) ?? []).map((m) => ({ ...m, rec: objAt(m.persist) }));
  for (const main of [true, false])
    for (const m of masterList) {
      const rec = m.rec;
      if (!rec || rec.type !== (main ? 0x03f8 : 0x03ee)) continue;
      const atom = kid(b, rec, 0x03ef);
      const base = main ? undefined : masters.get(atom ? u32(b, atom.start + 12) : 0);
      const baseFlags = atom ? u16(b, atom.start + 20) : 0;
      const styles = new Map<number, { pf: PF; cf: CF }[]>(base?.styles ?? []);
      for (const k of kids(b, rec)) if (k.type === 0x0fa3) styles.set(k.inst, readMasterStyle(b, k));
      const scheme = base && baseFlags & 0x2 ? base.scheme : (readScheme(rec) ?? base?.scheme ?? FALLBACK_SCHEME);
      const master: Master = { scheme, styles, shapes: [...(base && baseFlags & 0x1 ? base.shapes : [])] };
      const bg: { colour?: string; picture?: string } = {};
      readDrawing(rec, { ...master, outline: [], slideId: m.slideId, masterShapes: true }, master.shapes, bg);
      master.background = !bg.colour && !bg.picture && base ? base.background : bg;
      masters.set(m.slideId, master);
    }
  const firstMaster = masters.values().next().value as Master | undefined;
  const fallbackMaster: Master = firstMaster ?? { scheme: FALLBACK_SCHEME, styles: new Map(), shapes: [] };

  // --- Notes ---
  const notesById = new Map<number, PptxParagraph[]>();
  for (const n of lists.get(2) ?? []) {
    const rec = objAt(n.persist);
    if (!rec || rec.type !== 0x03f0) continue;
    const shapes: PptxShape[] = [];
    const ctx = { scheme: readScheme(rec) ?? fallbackMaster.scheme, styles: fallbackMaster.styles, outline: n.texts, slideId: n.slideId, masterShapes: false };
    readDrawing(rec, ctx, shapes, {});
    const body = shapes.filter((s): s is PptxTextBox => s.type === "text" && s.paragraphs.some((p) => p.runs.some((r) => r.text.trim())));
    const texts = body.length > 1 ? body.filter((s) => !s.title) : body;
    if (texts.length) notesById.set(n.slideId, texts.flatMap((s) => s.paragraphs.map((p) => ({ ...p, runs: p.runs.map((r) => ({ ...r, size: 12 })) }))));
  }

  // --- Slides ---
  const slides: PptxSlide[] = [];
  for (const s of lists.get(0) ?? []) {
    const rec = objAt(s.persist);
    if (!rec || rec.type !== 0x03ee) continue;
    const atom = kid(b, rec, 0x03ef);
    const masterId = atom ? u32(b, atom.start + 12) : 0;
    const notesId = atom ? u32(b, atom.start + 16) : 0;
    const slideFlags = atom ? u16(b, atom.start + 20) : 0x7;
    const master = masters.get(masterId) ?? fallbackMaster;
    const scheme = slideFlags & 0x2 ? master.scheme : (readScheme(rec) ?? master.scheme);
    const info = kid(b, rec, 0x03f9);
    const hidden = info ? !!(u16(b, info.start + 10) & 0x4) : false;
    const shapes: PptxShape[] = [];
    const bg: { colour?: string; picture?: string } = {};
    readDrawing(rec, { scheme, styles: master.styles, outline: s.texts, slideId: s.slideId, masterShapes: false }, shapes, bg);
    const background = slideFlags & 0x4 || (!bg.colour && !bg.picture) ? master.background ?? {} : bg;
    const slide: PptxSlide = { shapes: [...(slideFlags & 0x1 ? master.shapes : []), ...shapes] };
    if (background.picture) slide.background = background.picture;
    else if (background.colour) slide.backgroundColor = background.colour;
    const notes = notesById.get(notesId);
    if (notesId && notes) slide.notes = notes;
    if (hidden) slide.hidden = true;
    slides.push(slide);
  }
  if (!slides.length && !(lists.get(0) ?? []).length && !persist.size) throw new ToolError("corrupt", { detail: "no slides" });
  const title = summaryTitle(cfb.read("\u0005SummaryInformation"));
  return { width, height, slides, media, skipped, ...(title ? { title } : {}) };
}
