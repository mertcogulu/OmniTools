/**
 * Write PowerPoint presentations (PPTX, PresentationML): slides of positioned text boxes and
 * pictures, with an optional picture as each slide's background, on one blank layout and a
 * complete default theme, as PowerPoint, Keynote, LibreOffice and Google Slides expect. Own code.
 */
import { zipSync } from "fflate";
import { parseOutline } from "./shape-geometry";

/** English Metric Units per point (914,400 per inch). */
export const EMU_PER_PT = 12_700;
/** PowerPoint's limits for the slide size: 1 to 56 inches. */
export const MIN_SLIDE_EMU = 914_400;
export const MAX_SLIDE_EMU = 51_206_400;

export interface PptxRun {
  /** "\n" is a line break within the paragraph. */
  text: string;
  /** Points. */
  size: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  /** Raised (positive) or lowered (negative), in percent of the size. */
  baseline?: number;
  /** Font family; the presentation's font when absent. */
  font?: string;
  /** RRGGBB. */
  color?: string;
  /** A web or mail link. */
  link?: string;
}
export type PptxBullet = { char: string; font?: string; color?: string } | { numbered: string; start?: number };
export interface PptxParagraph {
  runs: PptxRun[];
  align?: "l" | "ctr" | "r" | "just";
  /** Left indent in EMU. */
  indent?: number;
  /** First-line indent in EMU, negative for a hanging one. */
  firstLine?: number;
  /** Outline level, 0 to 8. */
  level?: number;
  bullet?: PptxBullet;
  /** Points. */
  spaceBefore?: number;
  spaceAfter?: number;
  /** Line spacing in percent of single, or exactly in points. */
  lineSpacingPct?: number;
  lineSpacingPts?: number;
  /** The text size of an empty paragraph, in points. */
  size?: number;
}
interface Box {
  /** Position and size in EMU. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Degrees clockwise. */
  rotation?: number;
  flipH?: boolean;
  flipV?: boolean;
}
export interface PptxLineStyle {
  /** RRGGBB. */
  color: string;
  /** EMU. */
  width: number;
  dash?: boolean;
}
/** A text box, or a shape (with or without text) when it has a geometry, fill or outline. */
export interface PptxTextBox extends Box {
  type: "text";
  paragraphs: PptxParagraph[];
  /** Exact distance between lines in points for every paragraph; single spacing when absent. */
  lineSpacing?: number;
  /** Wrap lines at the box's width (no wrapping when absent). */
  wrap?: boolean;
  /** Left, top, right and bottom insets in EMU (none when absent). */
  insets?: [number, number, number, number];
  anchor?: "t" | "ctr" | "b";
  /** DrawingML preset geometry (rect when absent). */
  geometry?: string;
  /** A drawn outline instead of a preset: an enhanced path (M, L, C, Z, F, S, N) in a 21600 × 21600 box over the shape. */
  outline?: string;
  /** RRGGBB. */
  fill?: string;
  line?: PptxLineStyle;
  /** The slide's title. */
  title?: boolean;
  /** Text runs top to bottom. */
  vertical?: boolean;
}
export interface PptxPicture extends Box {
  type: "picture";
  /** A key of the media map. */
  media: string;
  name?: string;
  /** Alternative text. */
  descr?: string;
  /** Left, top, right and bottom crop as fractions of the picture. */
  crop?: [number, number, number, number];
}
export interface PptxLine extends Box {
  type: "line";
  color: string;
  /** EMU. */
  width: number;
  dash?: boolean;
  startArrow?: boolean;
  endArrow?: boolean;
}
export interface PptxCell {
  paragraphs: PptxParagraph[];
  /** Columns and rows the cell spans. */
  span?: number;
  rowSpan?: number;
  /** Covered by a spanning cell. */
  merged?: boolean;
  fill?: string;
  anchor?: "t" | "ctr" | "b";
}
export interface PptxTable extends Box {
  type: "table";
  /** Column widths in EMU. */
  columns: number[];
  rows: { height: number; cells: PptxCell[] }[];
  /** Cell borders. */
  border?: PptxLineStyle;
}
export type PptxShape = PptxTextBox | PptxPicture | PptxLine | PptxTable;
export interface PptxSlide {
  shapes: PptxShape[];
  /** A picture (media key) stretched over the whole slide as its background. */
  background?: string;
  /** RRGGBB. */
  backgroundColor?: string;
  /** Speaker notes. */
  notes?: PptxParagraph[];
  /** Skipped in slide shows. */
  hidden?: boolean;
}
export interface WritePptxOptions {
  /** Slide size in EMU. */
  width: number;
  height: number;
  title?: string;
  font: string;
  /** BCP 47 language for spelling. */
  lang?: string;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// Characters XML 1.0 forbids.
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "");
const int = (v: number) => String(Math.max(0, Math.round(v)));

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const CT = "application/vnd.openxmlformats-officedocument";
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const EMPTY_TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

/** Image format by signature; only PNG, JPEG and GIF are written. */
function imageExt(b: Uint8Array): "png" | "jpg" | "gif" | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b[0] === 0xff && b[1] === 0xd8) return "jpg";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "gif";
  return null;
}

function theme(font: string): string {
  const fonts = (name: string) => `<a:${name}><a:latin typeface="${esc(font)}"/><a:ea typeface=""/><a:cs typeface=""/></a:${name}>`;
  const solid = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = (w: number) => `<a:ln w="${w}" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/><a:miter lim="800000"/></a:ln>`;
  const colours: [string, string][] = [
    ["accent1", "4472C4"],
    ["accent2", "ED7D31"],
    ["accent3", "A5A5A5"],
    ["accent4", "FFC000"],
    ["accent5", "5B9BD5"],
    ["accent6", "70AD47"],
    ["hlink", "0563C1"],
    ["folHlink", "954F72"],
  ];
  return `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Tulyra"><a:themeElements><a:clrScheme name="Tulyra"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2>${colours.map(([k, v]) => `<a:${k}><a:srgbClr val="${v}"/></a:${k}>`).join("")}</a:clrScheme><a:fontScheme name="Tulyra">${fonts("majorFont")}${fonts("minorFont")}</a:fontScheme><a:fmtScheme name="Tulyra"><a:fillStyleLst>${solid}${solid}${solid}</a:fillStyleLst><a:lnStyleLst>${line(6350)}${line(12700)}${line(19050)}</a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst>${solid}${solid}${solid}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;
}

/** Writes a slide part's relationships: pictures (one id per picture in every slide) and links. */
interface Rels {
  picture(key: string): string | null;
  link(url: string): string;
}

const sz = (pt: number) => Math.round(Math.min(4000, Math.max(1, pt)) * 100);
const colour = (c: string) => `<a:solidFill><a:srgbClr val="${c}"/></a:solidFill>`;
const lineXml = (l: PptxLineStyle | undefined) => (l ? `<a:ln w="${int(l.width)}">${colour(l.color)}${l.dash ? '<a:prstDash val="dash"/>' : ""}</a:ln>` : "<a:ln><a:noFill/></a:ln>");
const transform = (b: { x: number; y: number; w: number; h: number; rotation?: number; flipH?: boolean; flipV?: boolean }, tag = "a:xfrm") =>
  `<${tag}${b.rotation ? ` rot="${Math.round((((b.rotation % 360) + 360) % 360) * 60000)}"` : ""}${b.flipH ? ' flipH="1"' : ""}${b.flipV ? ' flipV="1"' : ""}><a:off x="${int(b.x)}" y="${int(b.y)}"/><a:ext cx="${int(Math.max(1, b.w))}" cy="${int(Math.max(1, b.h))}"/></${tag}>`;

function runXml(r: PptxRun, o: WritePptxOptions, rels: Rels): string {
  const font = esc(r.font ?? o.font);
  const attrs = `lang="${esc(o.lang ?? "en-US")}" sz="${sz(r.size)}"${r.bold ? ' b="1"' : ""}${r.italic ? ' i="1"' : ""}${r.underline ? ' u="sng"' : ""}${r.strike ? ' strike="sngStrike"' : ""}${r.baseline ? ` baseline="${Math.round(Math.max(-100, Math.min(100, r.baseline)) * 1000)}"` : ""} dirty="0"`;
  const link = r.link && /^(https?:|mailto:)/i.test(r.link) ? `<a:hlinkClick r:id="${rels.link(r.link)}"/>` : "";
  const rPr = `<a:rPr ${attrs}>${r.color ? colour(r.color) : ""}<a:latin typeface="${font}"/><a:cs typeface="${font}"/>${link}</a:rPr>`;
  return clean(r.text)
    .split("\n")
    .map((t, k) => `${k ? `<a:br>${rPr}</a:br>` : ""}${t ? `<a:r>${rPr}<a:t>${esc(t)}</a:t></a:r>` : ""}`)
    .join("");
}

function paragraphXml(p: PptxParagraph, o: WritePptxOptions, rels: Rels, exact?: number): string {
  const size = p.runs[0]?.size ?? p.size ?? 18;
  const level = p.level ? Math.max(0, Math.min(8, Math.round(p.level))) : 0;
  const attrs = `${p.indent ? ` marL="${int(p.indent)}"` : ""}${p.firstLine ? ` indent="${Math.round(p.firstLine)}"` : ""}${level ? ` lvl="${level}"` : ""}${p.align && p.align !== "l" ? ` algn="${p.align}"` : ""}`;
  const pts = exact ?? p.lineSpacingPts;
  const spacing = pts ? `<a:lnSpc><a:spcPts val="${Math.round(Math.min(1584, Math.max(0, pts)) * 100)}"/></a:lnSpc>` : p.lineSpacingPct ? `<a:lnSpc><a:spcPct val="${Math.round(Math.max(1, p.lineSpacingPct) * 1000)}"/></a:lnSpc>` : "";
  const space = (v: number | undefined) => `<a:spcPts val="${Math.round(Math.min(1584, Math.max(0, v ?? 0)) * 100)}"/>`;
  const b = p.bullet;
  const bullet = !b ? "<a:buNone/>" : "char" in b ? `${b.color ? `<a:buClr><a:srgbClr val="${b.color}"/></a:buClr>` : ""}${b.font ? `<a:buFont typeface="${esc(b.font)}"/>` : ""}<a:buChar char="${esc(b.char.slice(0, 2) || "\u2022")}"/>` : `<a:buAutoNum type="${esc(b.numbered)}"${b.start && b.start > 1 ? ` startAt="${Math.round(b.start)}"` : ""}/>`;
  return `<a:p><a:pPr${attrs}>${spacing}<a:spcBef>${space(p.spaceBefore)}</a:spcBef><a:spcAft>${space(p.spaceAfter)}</a:spcAft>${bullet}</a:pPr>${p.runs.map((r) => runXml(r, o, rels)).join("")}<a:endParaRPr lang="${esc(o.lang ?? "en-US")}" sz="${sz(size)}" dirty="0"/></a:p>`;
}

/** A drawn outline as DrawingML custom geometry. */
function customGeometry(outline: string): string {
  const paths = parseOutline(outline).filter((p) => p.commands.length > 1);
  if (!paths.length) return "";
  // A grid ten times finer than the outline's keeps its tenths.
  const pt = (x: number, y: number) => `<a:pt x="${Math.round(x * 10)}" y="${Math.round(y * 10)}"/>`;
  const xml = paths
    .map((p) => {
      const body = p.commands.map((c) => (c.op === "M" ? `<a:moveTo>${pt(c.x, c.y)}</a:moveTo>` : c.op === "L" ? `<a:lnTo>${pt(c.x, c.y)}</a:lnTo>` : c.op === "C" ? `<a:cubicBezTo>${pt(c.x1, c.y1)}${pt(c.x2, c.y2)}${pt(c.x, c.y)}</a:cubicBezTo>` : "<a:close/>")).join("");
      return `<a:path w="216000" h="216000"${p.fill ? "" : ' fill="none"'}${p.stroke ? "" : ' stroke="0"'}>${body}</a:path>`;
    })
    .join("");
  return `<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst>${xml}</a:pathLst></a:custGeom>`;
}

function textBoxXml(b: PptxTextBox, id: number, o: WritePptxOptions, rels: Rels): string {
  const paragraphs = b.paragraphs.length ? b.paragraphs.map((p) => paragraphXml(p, o, rels, b.lineSpacing)).join("") : `<a:p><a:endParaRPr lang="${esc(o.lang ?? "en-US")}" dirty="0"/></a:p>`;
  const [l, t, r, bt] = b.insets ?? [0, 0, 0, 0];
  const nv = b.title ? `<p:nvSpPr><p:cNvPr id="${id}" name="Title ${id - 1}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>` : `<p:nvSpPr><p:cNvPr id="${id}" name="${b.geometry || b.fill || b.line ? "Shape" : "Text"} ${id - 1}"/><p:cNvSpPr${b.geometry || b.fill || b.line ? "" : ' txBox="1"'}/><p:nvPr/></p:nvSpPr>`;
  const geometry = /^[a-zA-Z0-9]+$/.test(b.geometry ?? "") ? b.geometry : "rect";
  const custom = b.outline ? customGeometry(b.outline) : "";
  return `<p:sp>${nv}<p:spPr>${transform(b)}${custom || `<a:prstGeom prst="${geometry}"><a:avLst/></a:prstGeom>`}${b.fill ? colour(b.fill) : "<a:noFill/>"}${lineXml(b.line)}</p:spPr><p:txBody><a:bodyPr${b.vertical ? ' vert="vert"' : ""} wrap="${b.wrap ? "square" : "none"}" lIns="${int(l)}" tIns="${int(t)}" rIns="${int(r)}" bIns="${int(bt)}" rtlCol="0" anchor="${b.anchor ?? "t"}"><a:noAutofit/></a:bodyPr><a:lstStyle/>${paragraphs}</p:txBody></p:sp>`;
}

function pictureXml(p: PptxPicture, id: number, rel: string): string {
  const c = p.crop?.map((v) => Math.round(Math.max(-1, Math.min(1, v)) * 100000));
  const crop = c && c.some((v) => v) ? `<a:srcRect l="${c[0]}" t="${c[1]}" r="${c[2]}" b="${c[3]}"/>` : "";
  return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${esc(clean(p.name ?? `Picture ${id - 1}`))}"${p.descr ? ` descr="${esc(clean(p.descr))}"` : ""}/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rel}"/>${crop}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${transform(p)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
}

function connectorXml(l: PptxLine, id: number): string {
  const ends = `${l.startArrow ? '<a:headEnd type="triangle"/>' : ""}${l.endArrow ? '<a:tailEnd type="triangle"/>' : ""}`;
  return `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="Line ${id - 1}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${transform({ ...l, w: Math.max(0, l.w), h: Math.max(0, l.h) })}<a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:ln w="${int(l.width)}">${colour(l.color)}${l.dash ? '<a:prstDash val="dash"/>' : ""}${ends}</a:ln></p:spPr></p:cxnSp>`;
}

function tableXml(t: PptxTable, id: number, o: WritePptxOptions, rels: Rels): string {
  const border = t.border ? ["lnL", "lnR", "lnT", "lnB"].map((n) => `<a:${n} w="${int(t.border!.width)}">${colour(t.border!.color)}</a:${n}>`).join("") : "";
  // Cells covered by a cell above are vertical merges; by one to the left, horizontal ones.
  const down: number[] = [];
  const rows = t.rows
    .map((row) => {
      const cells = row.cells
        .map((c, col) => {
          const vertical = (down[col] ?? 0) > 0;
          if (vertical) down[col]!--;
          if (!c.merged && c.rowSpan && c.rowSpan > 1) for (let k = 0; k < (c.span ?? 1); k++) down[col + k] = c.rowSpan - 1;
          const paragraphs = c.paragraphs.length ? c.paragraphs.map((p) => paragraphXml(p, o, rels)).join("") : `<a:p><a:endParaRPr lang="${esc(o.lang ?? "en-US")}" dirty="0"/></a:p>`;
          const span = `${c.span && c.span > 1 ? ` gridSpan="${c.span}"` : ""}${c.rowSpan && c.rowSpan > 1 ? ` rowSpan="${c.rowSpan}"` : ""}${c.merged ? (vertical ? ' vMerge="1"' : ' hMerge="1"') : ""}`;
          return `<a:tc${span}><a:txBody><a:bodyPr/><a:lstStyle/>${paragraphs}</a:txBody><a:tcPr marL="91440" marR="91440" marT="45720" marB="45720"${c.anchor && c.anchor !== "t" ? ` anchor="${c.anchor}"` : ""}>${border}${c.fill ? colour(c.fill) : ""}</a:tcPr></a:tc>`;
        })
        .join("");
      return `<a:tr h="${int(row.height)}">${cells}</a:tr>`;
    })
    .join("");
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table ${id - 1}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>${transform(t, "p:xfrm")}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"/><a:tblGrid>${t.columns.map((w) => `<a:gridCol w="${int(w)}"/>`).join("")}</a:tblGrid>${rows}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
}

/** The presentation as a PPTX package. Pictures in formats other than PNG and JPEG are left out. */
export function writePptx(slides: PptxSlide[], media: Map<string, Uint8Array>, o: WritePptxOptions): Uint8Array {
  const width = Math.min(MAX_SLIDE_EMU, Math.max(MIN_SLIDE_EMU, Math.round(o.width)));
  const height = Math.min(MAX_SLIDE_EMU, Math.max(MIN_SLIDE_EMU, Math.round(o.height)));
  const files: Record<string, Uint8Array | string> = {};
  // Each picture is stored once, however many slides use it.
  const stored = new Map<string, string>();
  const store = (key: string): string | null => {
    const known = stored.get(key);
    if (known) return known;
    const bytes = media.get(key);
    const ext = bytes ? imageExt(bytes) : null;
    if (!bytes || !ext) return null;
    const name = `image${stored.size + 1}.${ext}`;
    files[`ppt/media/${name}`] = bytes;
    stored.set(key, name);
    return name;
  };
  const list = slides.length ? slides : [{ shapes: [] }];
  const anyNotes = list.some((s) => s.notes?.some((p) => p.runs.some((r) => r.text.trim())));
  const notesSlides: number[] = [];
  list.forEach((slide, k) => {
    const hasTitle = slide.shapes.some((s) => s.type === "text" && s.title);
    const rels = [`<Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout${hasTitle ? 2 : 1}.xml"/>`];
    const linked = new Set<string>();
    const links = new Map<string, string>();
    const slideRels: Rels = {
      // A picture keeps one id in every slide: some readers mix up pictures of different slides
      // that share an id.
      picture(key) {
        const name = store(key);
        if (!name) return null;
        const id = `rIdImg${name.replace(/\D/g, "")}`;
        if (!linked.has(id)) rels.push(`<Relationship Id="${id}" Type="${REL}/image" Target="../media/${name}"/>`);
        linked.add(id);
        return id;
      },
      link(url) {
        const known = links.get(url);
        if (known) return known;
        const id = `rIdLink${links.size + 1}`;
        links.set(url, id);
        rels.push(`<Relationship Id="${id}" Type="${REL}/hyperlink" Target="${esc(clean(url))}" TargetMode="External"/>`);
        return id;
      },
    };
    const bgRel = slide.background ? slideRels.picture(slide.background) : null;
    const bg = bgRel
      ? `<p:bg><p:bgPr><a:blipFill dpi="0" rotWithShape="1"><a:blip r:embed="${bgRel}"/><a:srcRect/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>`
      : slide.backgroundColor
        ? `<p:bg><p:bgPr>${colour(slide.backgroundColor)}<a:effectLst/></p:bgPr></p:bg>`
        : "";
    let id = 2;
    const shapes = slide.shapes
      .map((s) => {
        if (s.type === "text") return s.paragraphs.some((p) => p.runs.some((r) => r.text)) || s.fill || s.line || s.geometry ? textBoxXml(s, id++, o, slideRels) : "";
        if (s.type === "line") return connectorXml(s, id++);
        if (s.type === "table") return s.columns.length && s.rows.length ? tableXml(s, id++, o, slideRels) : "";
        const rel = slideRels.picture(s.media);
        return rel ? pictureXml(s, id++, rel) : "";
      })
      .join("");
    if (anyNotes && slide.notes?.some((p) => p.runs.some((r) => r.text.trim()))) {
      const n = notesSlides.length + 1;
      notesSlides.push(n);
      rels.push(`<Relationship Id="rIdNotes" Type="${REL}/notesSlide" Target="../notesSlides/notesSlide${n}.xml"/>`);
      const noLinks: Rels = { picture: () => null, link: () => "" };
      const body = slide.notes.map((p) => paragraphXml({ ...p, bullet: undefined }, o, noLinks)).join("");
      files[`ppt/notesSlides/notesSlide${n}.xml`] = `${XML}<p:notes ${NS}><p:cSld><p:spTree>${EMPTY_TREE}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${body.replace(/<a:hlinkClick r:id="[^"]*"\/>/g, "")}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`;
      files[`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`] = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/notesMaster" Target="../notesMasters/notesMaster1.xml"/><Relationship Id="rId2" Type="${REL}/slide" Target="../slides/slide${k + 1}.xml"/></Relationships>`;
    }
    files[`ppt/slides/slide${k + 1}.xml`] = `${XML}<p:sld ${NS}${slide.hidden ? ' show="0"' : ""}><p:cSld>${bg}<p:spTree>${EMPTY_TREE}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
    files[`ppt/slides/_rels/slide${k + 1}.xml.rels`] = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join("")}</Relationships>`;
  });
  const count = list.length;
  const exts = new Set([...stored.values()].map((n) => n.split(".").pop()!));
  const slideIds = Array.from({ length: count }, (_, k) => `<p:sldId id="${256 + k}" r:id="rId${k + 2}"/>`).join("");
  const notes = notesSlides.length > 0;
  const presRels = [
    `<Relationship Id="rId1" Type="${REL}/slideMaster" Target="slideMasters/slideMaster1.xml"/>`,
    ...Array.from({ length: count }, (_, k) => `<Relationship Id="rId${k + 2}" Type="${REL}/slide" Target="slides/slide${k + 1}.xml"/>`),
    `<Relationship Id="rId${count + 2}" Type="${REL}/theme" Target="theme/theme1.xml"/>`,
    `<Relationship Id="rId${count + 3}" Type="${REL}/presProps" Target="presProps.xml"/>`,
    `<Relationship Id="rId${count + 4}" Type="${REL}/viewProps" Target="viewProps.xml"/>`,
    `<Relationship Id="rId${count + 5}" Type="${REL}/tableStyles" Target="tableStyles.xml"/>`,
    ...(notes ? [`<Relationship Id="rId${count + 6}" Type="${REL}/notesMaster" Target="notesMasters/notesMaster1.xml"/>`] : []),
  ];
  const level = (n: number, size: number) => `<a:lvl${n}pPr marL="${(n - 1) * 457200}" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="${size}" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl${n}pPr>`;
  const styles = (size: number) => [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => level(n, size)).join("");
  const rels = (items: string[]) => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.join("")}</Relationships>`;
  const clrMap = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';
  const ph = (id: number, name: string, type: string, box: string, text: string) =>
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="${type}"${type === "body" ? ' idx="1"' : ""}/></p:nvPr></p:nvSpPr><p:spPr>${box}${box ? '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>' : ""}</p:spPr><p:txBody><a:bodyPr${box ? ' lIns="91440" tIns="45720" rIns="91440" bIns="45720" anchor="ctr"' : ""}/><a:lstStyle/><a:p>${text ? `<a:r><a:rPr lang="en-US"/><a:t>${text}</a:t></a:r>` : ""}<a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`;
  const titleBox = transform({ x: width * 0.07, y: height * 0.05, w: width * 0.86, h: height * 0.2 });
  const layout = (n: number, type: string, name: string, tree: string) => `${XML}<p:sldLayout ${NS} type="${type}" preserve="1"><p:cSld name="${name}"><p:spTree>${EMPTY_TREE}${tree}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
  const types = [
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>',
    ...[...exts].map((e) => `<Default Extension="${e}" ContentType="image/${e === "jpg" ? "jpeg" : e}"/>`),
    `<Override PartName="/ppt/presentation.xml" ContentType="${CT}.presentationml.presentation.main+xml"/>`,
    `<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${CT}.presentationml.slideMaster+xml"/>`,
    ...[1, 2].map((n) => `<Override PartName="/ppt/slideLayouts/slideLayout${n}.xml" ContentType="${CT}.presentationml.slideLayout+xml"/>`),
    ...Array.from({ length: count }, (_, k) => `<Override PartName="/ppt/slides/slide${k + 1}.xml" ContentType="${CT}.presentationml.slide+xml"/>`),
    ...(notes ? [`<Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="${CT}.presentationml.notesMaster+xml"/>`, `<Override PartName="/ppt/theme/theme2.xml" ContentType="${CT}.theme+xml"/>`] : []),
    ...notesSlides.map((n) => `<Override PartName="/ppt/notesSlides/notesSlide${n}.xml" ContentType="${CT}.presentationml.notesSlide+xml"/>`),
    `<Override PartName="/ppt/theme/theme1.xml" ContentType="${CT}.theme+xml"/><Override PartName="/ppt/presProps.xml" ContentType="${CT}.presentationml.presProps+xml"/><Override PartName="/ppt/viewProps.xml" ContentType="${CT}.presentationml.viewProps+xml"/><Override PartName="/ppt/tableStyles.xml" ContentType="${CT}.presentationml.tableStyles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="${CT}.extended-properties+xml"/>`,
  ];

  Object.assign(files, {
    "[Content_Types].xml": `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${types.join("")}</Types>`,
    "_rels/.rels": rels([`<Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/>`, '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>', `<Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/>`]),
    "ppt/presentation.xml": `${XML}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>${notes ? `<p:notesMasterIdLst><p:notesMasterId r:id="rId${count + 6}"/></p:notesMasterIdLst>` : ""}<p:sldIdLst>${slideIds}</p:sldIdLst><p:sldSz cx="${width}" cy="${height}"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle>${styles(1800)}</p:defaultTextStyle></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": rels(presRels),
    "ppt/slideMasters/slideMaster1.xml": `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${EMPTY_TREE}${ph(2, "Title Placeholder 1", "title", titleBox, "Click to edit Master title style")}</p:spTree></p:cSld>${clrMap}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/><p:sldLayoutId id="2147483650" r:id="rId2"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle>${level(1, 4400)}</p:titleStyle><p:bodyStyle>${styles(1800)}</p:bodyStyle><p:otherStyle>${styles(1800)}</p:otherStyle></p:txStyles></p:sldMaster>`,
    "ppt/slideMasters/_rels/slideMaster1.xml.rels": rels([1, 2].map((n) => `<Relationship Id="rId${n}" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout${n}.xml"/>`).concat(`<Relationship Id="rId3" Type="${REL}/theme" Target="../theme/theme1.xml"/>`)),
    "ppt/slideLayouts/slideLayout1.xml": layout(1, "blank", "Blank", ""),
    "ppt/slideLayouts/slideLayout2.xml": layout(2, "titleOnly", "Title Only", ph(2, "Title 1", "title", "", "")),
    ...Object.fromEntries([1, 2].map((n) => [`ppt/slideLayouts/_rels/slideLayout${n}.xml.rels`, rels([`<Relationship Id="rId1" Type="${REL}/slideMaster" Target="../slideMasters/slideMaster1.xml"/>`])])),
    "ppt/theme/theme1.xml": theme(o.font),
    "ppt/presProps.xml": `${XML}<p:presentationPr ${NS}/>`,
    "ppt/viewProps.xml": `${XML}<p:viewPr ${NS}><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>`,
    "ppt/tableStyles.xml": `${XML}<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`,
    "docProps/core.xml": `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${o.title ? `<dc:title>${esc(clean(o.title))}</dc:title>` : ""}</cp:coreProperties>`,
    "docProps/app.xml": `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Slides>${count}</Slides><Notes>${notesSlides.length}</Notes></Properties>`,
  });
  if (notes) {
    const sldImg = transform({ x: 1143000, y: 685800, w: 4572000, h: 3429000 });
    const bodyBox = transform({ x: 685800, y: 4400550, w: 5486400, h: 3600450 });
    files["ppt/notesMasters/notesMaster1.xml"] = `${XML}<p:notesMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${EMPTY_TREE}${ph(2, "Slide Image Placeholder 1", "sldImg", sldImg, "")}${ph(3, "Notes Placeholder 2", "body", bodyBox, "Click to edit Master text styles")}</p:spTree></p:cSld>${clrMap}<p:notesStyle>${styles(1200)}</p:notesStyle></p:notesMaster>`;
    files["ppt/notesMasters/_rels/notesMaster1.xml.rels"] = rels([`<Relationship Id="rId1" Type="${REL}/theme" Target="../theme/theme2.xml"/>`]);
    files["ppt/theme/theme2.xml"] = theme(o.font);
  }
  const entries: Record<string, Uint8Array> = {};
  // The content types part comes first, as some readers expect.
  for (const name of ["[Content_Types].xml", ...Object.keys(files).filter((n) => n !== "[Content_Types].xml")]) {
    const v = files[name]!;
    entries[name] = typeof v === "string" ? new TextEncoder().encode(v) : v;
  }
  return zipSync(entries, { level: 6 });
}
