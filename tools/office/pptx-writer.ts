/**
 * Write PowerPoint presentations (PPTX, PresentationML): slides of positioned text boxes and
 * pictures, with an optional picture as each slide's background, on one blank layout and a
 * complete default theme, as PowerPoint, Keynote, LibreOffice and Google Slides expect. Own code.
 */
import { zipSync } from "fflate";

/** English Metric Units per point (914,400 per inch). */
export const EMU_PER_PT = 12_700;
/** PowerPoint's limits for the slide size: 1 to 56 inches. */
export const MIN_SLIDE_EMU = 914_400;
export const MAX_SLIDE_EMU = 51_206_400;

export interface PptxRun {
  text: string;
  /** Points. */
  size: number;
  bold?: boolean;
  italic?: boolean;
  /** Font family; the presentation's font when absent. */
  font?: string;
  /** RRGGBB. */
  color?: string;
}
export interface PptxParagraph {
  runs: PptxRun[];
  align?: "l" | "ctr" | "r";
  /** Left indent in EMU. */
  indent?: number;
}
interface Box {
  /** Position and size in EMU. */
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface PptxTextBox extends Box {
  type: "text";
  paragraphs: PptxParagraph[];
  /** Exact distance between lines in points; single spacing when absent. */
  lineSpacing?: number;
}
export interface PptxPicture extends Box {
  type: "picture";
  /** A key of the media map. */
  media: string;
  name?: string;
}
export interface PptxSlide {
  shapes: (PptxTextBox | PptxPicture)[];
  /** A picture (media key) stretched over the whole slide as its background. */
  background?: string;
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

/** Image format by signature; only PNG and JPEG are written. */
function imageExt(b: Uint8Array): "png" | "jpg" | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b[0] === 0xff && b[1] === 0xd8) return "jpg";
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

function runXml(r: PptxRun, o: WritePptxOptions): string {
  const font = esc(r.font ?? o.font);
  const fill = r.color ? `<a:solidFill><a:srgbClr val="${r.color}"/></a:solidFill>` : "";
  const attrs = `lang="${esc(o.lang ?? "en-US")}" sz="${Math.round(Math.min(4000, Math.max(1, r.size)) * 100)}"${r.bold ? ' b="1"' : ""}${r.italic ? ' i="1"' : ""} dirty="0"`;
  return `<a:r><a:rPr ${attrs}>${fill}<a:latin typeface="${font}"/><a:cs typeface="${font}"/></a:rPr><a:t>${esc(clean(r.text))}</a:t></a:r>`;
}

function textBoxXml(b: PptxTextBox, id: number, o: WritePptxOptions): string {
  const spacing = b.lineSpacing ? `<a:lnSpc><a:spcPts val="${Math.round(Math.min(1584, Math.max(0, b.lineSpacing)) * 100)}"/></a:lnSpc>` : "";
  const paragraphs = b.paragraphs
    .map((p) => {
      const size = p.runs[0]?.size ?? 18;
      const attrs = `${p.indent ? ` marL="${int(p.indent)}"` : ""}${p.align && p.align !== "l" ? ` algn="${p.align}"` : ""}`;
      return `<a:p><a:pPr${attrs}>${spacing}<a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft><a:buNone/></a:pPr>${p.runs.map((r) => runXml(r, o)).join("")}<a:endParaRPr lang="${esc(o.lang ?? "en-US")}" sz="${Math.round(Math.min(4000, Math.max(1, size)) * 100)}" dirty="0"/></a:p>`;
    })
    .join("");
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text ${id - 1}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${int(b.x)}" y="${int(b.y)}"/><a:ext cx="${int(Math.max(1, b.w))}" cy="${int(Math.max(1, b.h))}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" rtlCol="0" anchor="t"><a:noAutofit/></a:bodyPr><a:lstStyle/>${paragraphs}</p:txBody></p:sp>`;
}

function pictureXml(p: PptxPicture, id: number, rel: string): string {
  return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${esc(p.name ?? `Picture ${id - 1}`)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rel}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${int(p.x)}" y="${int(p.y)}"/><a:ext cx="${int(Math.max(1, p.w))}" cy="${int(Math.max(1, p.h))}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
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
  list.forEach((slide, k) => {
    const rels = [`<Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>`];
    const linked = new Set<string>();
    // A picture keeps one id in every slide: some readers mix up pictures of different slides
    // that share an id.
    const relOf = (key: string): string | null => {
      const name = store(key);
      if (!name) return null;
      const id = `rIdImg${name.replace(/\D/g, "")}`;
      if (!linked.has(id)) rels.push(`<Relationship Id="${id}" Type="${REL}/image" Target="../media/${name}"/>`);
      linked.add(id);
      return id;
    };
    const bgRel = slide.background ? relOf(slide.background) : null;
    const bg = bgRel ? `<p:bg><p:bgPr><a:blipFill dpi="0" rotWithShape="1"><a:blip r:embed="${bgRel}"/><a:srcRect/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>` : "";
    let id = 2;
    const shapes = slide.shapes
      .map((s) => {
        if (s.type === "text") return s.paragraphs.some((p) => p.runs.some((r) => r.text)) ? textBoxXml(s, id++, o) : "";
        const rel = relOf(s.media);
        return rel ? pictureXml(s, id++, rel) : "";
      })
      .join("");
    files[`ppt/slides/slide${k + 1}.xml`] = `${XML}<p:sld ${NS}><p:cSld>${bg}<p:spTree>${EMPTY_TREE}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
    files[`ppt/slides/_rels/slide${k + 1}.xml.rels`] = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join("")}</Relationships>`;
  });
  const count = list.length;
  const exts = new Set([...stored.values()].map((n) => n.split(".").pop()!));
  const slideIds = Array.from({ length: count }, (_, k) => `<p:sldId id="${256 + k}" r:id="rId${k + 2}"/>`).join("");
  const presRels = [
    `<Relationship Id="rId1" Type="${REL}/slideMaster" Target="slideMasters/slideMaster1.xml"/>`,
    ...Array.from({ length: count }, (_, k) => `<Relationship Id="rId${k + 2}" Type="${REL}/slide" Target="slides/slide${k + 1}.xml"/>`),
    `<Relationship Id="rId${count + 2}" Type="${REL}/theme" Target="theme/theme1.xml"/>`,
    `<Relationship Id="rId${count + 3}" Type="${REL}/presProps" Target="presProps.xml"/>`,
    `<Relationship Id="rId${count + 4}" Type="${REL}/viewProps" Target="viewProps.xml"/>`,
    `<Relationship Id="rId${count + 5}" Type="${REL}/tableStyles" Target="tableStyles.xml"/>`,
  ];
  const level = (n: number, size: number) => `<a:lvl${n}pPr marL="${(n - 1) * 457200}" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="${size}" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl${n}pPr>`;
  const styles = (size: number) => [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => level(n, size)).join("");

  Object.assign(files, {
    "[Content_Types].xml": `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${exts.has("png") ? '<Default Extension="png" ContentType="image/png"/>' : ""}${exts.has("jpg") ? '<Default Extension="jpg" ContentType="image/jpeg"/>' : ""}<Override PartName="/ppt/presentation.xml" ContentType="${CT}.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${CT}.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${CT}.presentationml.slideLayout+xml"/>${Array.from({ length: count }, (_, k) => `<Override PartName="/ppt/slides/slide${k + 1}.xml" ContentType="${CT}.presentationml.slide+xml"/>`).join("")}<Override PartName="/ppt/theme/theme1.xml" ContentType="${CT}.theme+xml"/><Override PartName="/ppt/presProps.xml" ContentType="${CT}.presentationml.presProps+xml"/><Override PartName="/ppt/viewProps.xml" ContentType="${CT}.presentationml.viewProps+xml"/><Override PartName="/ppt/tableStyles.xml" ContentType="${CT}.presentationml.tableStyles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="${CT}.extended-properties+xml"/></Types>`,
    "_rels/.rels": `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/></Relationships>`,
    "ppt/presentation.xml": `${XML}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slideIds}</p:sldIdLst><p:sldSz cx="${width}" cy="${height}"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle>${styles(1800)}</p:defaultTextStyle></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presRels.join("")}</Relationships>`,
    "ppt/slideMasters/slideMaster1.xml": `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${EMPTY_TREE}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle>${level(1, 4400)}</p:titleStyle><p:bodyStyle>${styles(1800)}</p:bodyStyle><p:otherStyle>${styles(1800)}</p:otherStyle></p:txStyles></p:sldMaster>`,
    "ppt/slideMasters/_rels/slideMaster1.xml.rels": `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="${REL}/theme" Target="../theme/theme1.xml"/></Relationships>`,
    "ppt/slideLayouts/slideLayout1.xml": `${XML}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${EMPTY_TREE}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels": `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`,
    "ppt/theme/theme1.xml": theme(o.font),
    "ppt/presProps.xml": `${XML}<p:presentationPr ${NS}/>`,
    "ppt/viewProps.xml": `${XML}<p:viewPr ${NS}><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>`,
    "ppt/tableStyles.xml": `${XML}<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`,
    "docProps/core.xml": `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${o.title ? `<dc:title>${esc(clean(o.title))}</dc:title>` : ""}</cp:coreProperties>`,
    "docProps/app.xml": `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Slides>${count}</Slides></Properties>`,
  });
  const entries: Record<string, Uint8Array> = {};
  // The content types part comes first, as some readers expect.
  for (const name of ["[Content_Types].xml", ...Object.keys(files).filter((n) => n !== "[Content_Types].xml")]) {
    const v = files[name]!;
    entries[name] = typeof v === "string" ? new TextEncoder().encode(v) : v;
  }
  return zipSync(entries, { level: 6 });
}
