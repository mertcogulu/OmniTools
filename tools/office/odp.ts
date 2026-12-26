/**
 * Read and write OpenDocument presentations (ODP, ISO/IEC 26300) through the slide model the
 * PPTX reader and writer use: text frames and shapes with their text, fills and outlines,
 * pictures, lines, tables, slide backgrounds, hidden slides and speaker notes. Placeholders take
 * their look from the master page's presentation styles, and the master page's own shapes are
 * drawn on each slide. Own code; fflate and the project's ZIP reader handle the package.
 */
import { zipSync } from "fflate";
import { ToolError } from "@/lib/validation/errors";
import { extractEntry, listZip, type ZipEntry } from "@/tools/archive/zip-reader";
import { imageInfo } from "./docx-writer";
import { odfText } from "./odt";
import { pictureFormat, type Presentation, type PresentationSkipped } from "./pptx";
import type { PptxCell, PptxLineStyle, PptxParagraph, PptxRun, PptxShape, PptxSlide, PptxTextBox } from "./pptx-writer";
import { outlineBounds, parseOutline, parseSvgPath, PRESET_OF_ODF_TYPE, PRESET_SHAPES, scaleOutline, serializeOutline } from "./shape-geometry";
import { parseXml, type XNode } from "./xml";

export const ODP_MIME = "application/vnd.oasis.opendocument.presentation";
const EMU_PER_CM = 360_000;
const utf8 = new TextDecoder();

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "");
const cm = (emu: number) => `${(Math.round((emu / EMU_PER_CM) * 10000) / 10000).toString()}cm`;
const pt = (v: number) => `${Math.round(v * 10) / 10}pt`;

/** A length ("2.5cm", "12pt", "0.5in", "10mm") in EMU; undefined when absent or not a length. */
export function odfLength(v: string | undefined): number | undefined {
  const exact = exactLength(v);
  return exact === undefined ? undefined : Math.round(exact);
}
function exactLength(v: string | undefined): number | undefined {
  const m = /^\s*(-?\d*\.?\d+)\s*(cm|mm|in|inch|pt|pc|px)?\s*$/.exec(v ?? "");
  if (!m) return undefined;
  const unit = { cm: EMU_PER_CM, mm: 36_000, in: 914_400, inch: 914_400, pt: 12_700, pc: 152_400, px: 9_525 }[m[2] ?? "cm"]!;
  return Number(m[1]) * unit;
}

// --- Shapes both ways ----------------------------------------------------------------------------


/** Rotation (degrees clockwise) about the centre as ODF's transform: rotate, then move. */
function transformOf(x: number, y: number, w: number, h: number, deg: number): string {
  const a = (deg * Math.PI) / 180;
  const tx = x + w / 2 - ((w / 2) * Math.cos(a) - (h / 2) * Math.sin(a));
  const ty = y + h / 2 - ((w / 2) * Math.sin(a) + (h / 2) * Math.cos(a));
  // ODF turns counter-clockwise for positive angles.
  return `rotate (${(-a).toFixed(6)}) translate (${cm(tx)} ${cm(ty)})`;
}

// --- Writer --------------------------------------------------------------------------------------

export interface WriteOdpOptions {
  /** Slide size in EMU. */
  width: number;
  height: number;
  title?: string;
  /** Text font when a run names none. */
  font: string;
  /** BCP 47 language. */
  lang?: string;
}

const NS = [
  'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"',
  'xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"',
  'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"',
  'xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"',
  'xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"',
  'xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"',
  'xmlns:xlink="http://www.w3.org/1999/xlink"',
  'xmlns:dc="http://purl.org/dc/elements/1.1/"',
  'xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0"',
  'xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0"',
  'xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0"',
  'xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"',
  'xmlns:smil="urn:oasis:names:tc:opendocument:xmlns:smil-compatible:1.0"',
  'xmlns:anim="urn:oasis:names:tc:opendocument:xmlns:animation:1.0"',
  'office:version="1.3"',
].join(" ");

const NUM_FORMAT: Record<string, [string, string, string]> = {
  // DrawingML auto-number scheme → ODF format, prefix, suffix.
  arabicPeriod: ["1", "", "."],
  arabicParenR: ["1", "", ")"],
  arabicParenBoth: ["1", "(", ")"],
  arabicPlain: ["1", "", ""],
  alphaLcPeriod: ["a", "", "."],
  alphaUcPeriod: ["A", "", "."],
  alphaLcParenR: ["a", "", ")"],
  alphaUcParenR: ["A", "", ")"],
  alphaLcParenBoth: ["a", "(", ")"],
  alphaUcParenBoth: ["A", "(", ")"],
  romanLcPeriod: ["i", "", "."],
  romanUcPeriod: ["I", "", "."],
  romanLcParenR: ["i", "", ")"],
  romanUcParenR: ["I", "", ")"],
  romanLcParenBoth: ["i", "(", ")"],
  romanUcParenBoth: ["I", "(", ")"],
};

/** The presentation as an ODP package. Pictures other than PNG, JPEG and GIF are left out. */
export function writeOdp(slides: PptxSlide[], media: Map<string, Uint8Array>, o: WriteOdpOptions): Uint8Array {
  const fonts = new Set<string>([o.font]);
  const styleNames = new Map<string, string>();
  const automatic: string[] = [];
  /** An automatic style for these properties, shared by everything that uses the same ones. */
  const style = (family: string, prefix: string, body: string, extra = "") => {
    const key = `${family}|${extra}|${body}`;
    const known = styleNames.get(key);
    if (known) return known;
    const name = `${prefix}${styleNames.size + 1}`;
    styleNames.set(key, name);
    automatic.push(`<style:style style:name="${name}" style:family="${family}"${extra}>${body}</style:style>`);
    return name;
  };
  const listStyles: string[] = [];
  const listNames = new Map<string, string>();
  const pictures = new Map<string, { name: string; mime: string; bytes: Uint8Array; width: number; height: number }>();
  const picture = (key: string) => {
    const known = pictures.get(key);
    if (known) return known;
    const bytes = media.get(key);
    const info = bytes ? imageInfo(bytes) : null;
    if (!bytes || !info) return null;
    const p = { name: `Pictures/image${pictures.size + 1}.${info.ext}`, mime: info.mime, bytes, width: info.width, height: info.height };
    pictures.set(key, p);
    return p;
  };
  const fillImages: string[] = [];
  let markers = false;
  let dashes = false;

  const textProps = (r: PptxRun) => {
    const font = r.font ?? o.font;
    fonts.add(font);
    return `<style:text-properties style:font-name="${esc(font)}" fo:font-size="${pt(r.size)}"${r.bold ? ' fo:font-weight="bold"' : ' fo:font-weight="normal"'}${r.italic ? ' fo:font-style="italic"' : ' fo:font-style="normal"'}${r.underline ? ' style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"' : ""}${r.strike ? ' style:text-line-through-style="solid"' : ""}${r.baseline ? ` style:text-position="${Math.round(r.baseline)}% 58%"` : ""}${r.color ? ` fo:color="#${r.color.toLowerCase()}"` : ""}/>`;
  };
  const runXml = (r: PptxRun) => {
    const span = `<text:span text:style-name="${style("text", "T", textProps(r))}">${odfText(r.text)}</text:span>`;
    return r.link && /^(https?:|mailto:)/i.test(r.link) ? `<text:a xlink:type="simple" xlink:href="${esc(clean(r.link))}">${span}</text:a>` : span;
  };
  const paraStyle = (p: PptxParagraph, listed: boolean, exact?: number) => {
    const align = { l: "start", ctr: "center", r: "end", just: "justify" }[p.align ?? "l"];
    const lh = exact ?? p.lineSpacingPts;
    const line = lh ? ` fo:line-height="${pt(lh)}"` : p.lineSpacingPct ? ` fo:line-height="${Math.round(p.lineSpacingPct)}%"` : "";
    const indent = listed ? "" : ` fo:margin-left="${cm(Math.max(0, p.indent ?? 0))}" fo:text-indent="${cm(p.firstLine ?? 0)}"`;
    const size = p.runs[0]?.size ?? p.size;
    const empty = size ? `<style:text-properties fo:font-size="${pt(size)}"/>` : "";
    return style("paragraph", "P", `<style:paragraph-properties fo:text-align="${align}"${indent} fo:margin-top="${pt(p.spaceBefore ?? 0)}" fo:margin-bottom="${pt(p.spaceAfter ?? 0)}"${line}/>${empty}`);
  };
  const listStyle = (p: PptxParagraph) => {
    const b = p.bullet!;
    const level = (p.level ?? 0) + 1;
    const before = Math.max(0, (p.indent ?? 0) + Math.min(0, p.firstLine ?? 0));
    const label = Math.max(0, -(p.firstLine ?? 0));
    const props = `<style:list-level-properties text:space-before="${cm(before)}" text:min-label-width="${cm(label)}"/>`;
    let levelXml: string;
    if ("char" in b) {
      if (b.font) fonts.add(b.font);
      levelXml = `<text:list-level-style-bullet text:level="${level}" text:bullet-char="${esc(b.char.slice(0, 1) || "\u2022")}">${props}<style:text-properties${b.font ? ` fo:font-family="${esc(b.font)}"` : ""}${b.color ? ` fo:color="#${b.color.toLowerCase()}"` : ""} fo:font-size="100%"/></text:list-level-style-bullet>`;
    } else {
      const [format, prefix, suffix] = NUM_FORMAT[b.numbered] ?? NUM_FORMAT.arabicPeriod!;
      levelXml = `<text:list-level-style-number text:level="${level}" style:num-format="${format}"${prefix ? ` style:num-prefix="${prefix}"` : ""}${suffix ? ` style:num-suffix="${suffix}"` : ""}${b.start && b.start > 1 ? ` text:start-value="${b.start}"` : ""}>${props}</text:list-level-style-number>`;
    }
    const known = listNames.get(levelXml);
    if (known) return known;
    const name = `L${listNames.size + 1}`;
    listNames.set(levelXml, name);
    listStyles.push(`<text:list-style style:name="${name}">${levelXml}</text:list-style>`);
    return name;
  };
  const paragraphs = (list: PptxParagraph[], exact?: number) => {
    let out = "";
    let lastList = "";
    for (const p of list) {
      const inner = `<text:p text:style-name="${paraStyle(p, !!p.bullet, exact)}">${p.runs.map(runXml).join("")}</text:p>`;
      if (!p.bullet) {
        out += inner;
        lastList = "";
        continue;
      }
      const name = listStyle(p);
      const depth = Math.max(0, Math.min(8, p.level ?? 0));
      // Numbering carries on through the paragraphs that share a list style.
      out += `<text:list text:style-name="${name}"${name === lastList && !("char" in p.bullet) ? ' text:continue-numbering="true"' : ""}><text:list-item>${"<text:list><text:list-item>".repeat(depth)}${inner}${"</text:list-item></text:list>".repeat(depth)}</text:list-item></text:list>`;
      lastList = name;
    }
    return out;
  };
  const stroke = (l: PptxLineStyle | undefined) => {
    if (!l) return ' draw:stroke="none"';
    if (l.dash) dashes = true;
    return ` draw:stroke="${l.dash ? "dash" : "solid"}"${l.dash ? ' draw:stroke-dash="Dash"' : ""} svg:stroke-color="#${l.color.toLowerCase()}" svg:stroke-width="${cm(l.width)}"`;
  };
  const place = (s: { x: number; y: number; w: number; h: number; rotation?: number }) =>
    s.rotation ? `svg:width="${cm(Math.max(1, s.w))}" svg:height="${cm(Math.max(1, s.h))}" draw:transform="${transformOf(s.x, s.y, s.w, s.h, s.rotation)}"` : `svg:x="${cm(s.x)}" svg:y="${cm(s.y)}" svg:width="${cm(Math.max(1, s.w))}" svg:height="${cm(Math.max(1, s.h))}"`;

  const shapeXml = (s: PptxShape): string => {
    if (s.type === "picture") {
      const p = picture(s.media);
      if (!p) return "";
      // Crops are lengths of the picture at 96 pixels per inch, as office suites size pictures.
      const c = s.crop;
      const natW = (p.width / 96) * 914400;
      const natH = (p.height / 96) * 914400;
      // Crops are lengths of the picture at its natural size, which can be a few pixels: kept finer than other lengths.
      const fine = (emu: number) => `${Math.round((emu / EMU_PER_CM) * 1e6) / 1e6}cm`;
      const clip = c && c.some((v) => v) ? ` fo:clip="rect(${fine(c[1] * natH)}, ${fine(c[2] * natW)}, ${fine(c[3] * natH)}, ${fine(c[0] * natW)})"` : "";
      const mirror = s.flipH || s.flipV ? ` style:mirror="${[s.flipH ? "horizontal" : "", s.flipV ? "vertical" : ""].filter(Boolean).join(" ")}"` : "";
      const gr = style("graphic", "gr", `<style:graphic-properties draw:stroke="none" draw:fill="none"${clip}${mirror}/>`);
      return `<draw:frame draw:style-name="${gr}" ${place(s)}><draw:image xlink:href="${p.name}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>${s.descr ? `<svg:desc>${esc(clean(s.descr))}</svg:desc>` : ""}</draw:frame>`;
    }
    if (s.type === "line") {
      if (s.startArrow || s.endArrow) markers = true;
      const ends = `${s.startArrow ? ' draw:marker-start="Arrow" draw:marker-start-width="0.3cm"' : ""}${s.endArrow ? ' draw:marker-end="Arrow" draw:marker-end-width="0.3cm"' : ""}`;
      const gr = style("graphic", "gr", `<style:graphic-properties${stroke({ color: s.color, width: s.width, dash: s.dash })}${ends} draw:fill="none"/>`);
      const [x1, x2] = s.flipH ? [s.x + s.w, s.x] : [s.x, s.x + s.w];
      const [y1, y2] = s.flipV ? [s.y + s.h, s.y] : [s.y, s.y + s.h];
      return `<draw:line draw:style-name="${gr}" svg:x1="${cm(x1)}" svg:y1="${cm(y1)}" svg:x2="${cm(x2)}" svg:y2="${cm(y2)}"><text:p/></draw:line>`;
    }
    if (s.type === "table") {
      const cols = s.columns.map((w) => style("table-column", "co", `<style:table-column-properties style:column-width="${cm(w)}"/>`));
      const border = s.border ? ` fo:border="${cm(s.border.width)} solid #${s.border.color.toLowerCase()}"` : "";
      const rows = s.rows
        .map((row) => {
          const ro = style("table-row", "ro", `<style:table-row-properties style:row-height="${cm(row.height)}"/>`);
          const cells = row.cells
            .map((c) => {
              if (c.merged) return "<table:covered-table-cell/>";
              const valign = { t: "top", ctr: "middle", b: "bottom" }[c.anchor ?? "t"];
              const ce = style("table-cell", "ce", `<style:graphic-properties draw:fill="${c.fill ? "solid" : "none"}"${c.fill ? ` draw:fill-color="#${c.fill.toLowerCase()}"` : ""} draw:textarea-vertical-align="${valign}"/><style:table-cell-properties${c.fill ? ` fo:background-color="#${c.fill.toLowerCase()}"` : ""}${border} fo:padding-left="0.254cm" fo:padding-right="0.254cm" fo:padding-top="0.127cm" fo:padding-bottom="0.127cm" style:vertical-align="${valign}"/>`);
              return `<table:table-cell table:style-name="${ce}"${c.span && c.span > 1 ? ` table:number-columns-spanned="${c.span}"` : ""}${c.rowSpan && c.rowSpan > 1 ? ` table:number-rows-spanned="${c.rowSpan}"` : ""} office:value-type="string">${paragraphs(c.paragraphs) || "<text:p/>"}</table:table-cell>`;
            })
            .join("");
          return `<table:table-row table:style-name="${ro}">${cells}</table:table-row>`;
        })
        .join("");
      return `<draw:frame ${place(s)}><table:table>${cols.map((c) => `<table:table-column table:style-name="${c}"/>`).join("")}${rows}</table:table></draw:frame>`;
    }
    const b: PptxTextBox = s;
    const [l, t, r, bt] = b.insets ?? [0, 0, 0, 0];
    const valign = { t: "top", ctr: "middle", b: "bottom" }[b.anchor ?? "t"];
    const shaped = !!(b.geometry || b.fill || b.line);
    const graphic = `<style:graphic-properties draw:fill="${b.fill ? "solid" : "none"}"${b.fill ? ` draw:fill-color="#${b.fill.toLowerCase()}"` : ""}${stroke(b.line)} fo:padding-left="${cm(l)}" fo:padding-top="${cm(t)}" fo:padding-right="${cm(r)}" fo:padding-bottom="${cm(bt)}" draw:textarea-vertical-align="${valign}" draw:textarea-horizontal-align="justify" draw:auto-grow-height="false" draw:auto-grow-width="false" fo:wrap-option="${b.wrap ? "wrap" : "no-wrap"}" fo:min-height="0cm"${b.vertical ? ' style:writing-mode="tb-rl"' : ""}/>`;
    const text = paragraphs(b.paragraphs, b.lineSpacing);
    if (shaped) {
      const [type, pathD] = b.outline && /^[MLCZFSN\d\s.-]+$/.test(b.outline) ? ["non-primitive", b.outline] : (PRESET_SHAPES[b.geometry ?? "rect"] ?? PRESET_SHAPES.rect!);
      const mirror = `${b.flipH ? ' draw:mirror-horizontal="true"' : ""}${b.flipV ? ' draw:mirror-vertical="true"' : ""}`;
      return `<draw:custom-shape draw:style-name="${style("graphic", "gr", graphic)}" ${place(b)}>${text}<draw:enhanced-geometry svg:viewBox="0 0 21600 21600" draw:type="${type}" draw:enhanced-path="${pathD}"${mirror}/></draw:custom-shape>`;
    }
    if (b.title) {
      const pr = style("presentation", "pr", graphic);
      return `<draw:frame presentation:style-name="${pr}" draw:layer="layout" ${place(b)} presentation:class="title" presentation:user-transformed="true"><draw:text-box>${text}</draw:text-box></draw:frame>`;
    }
    return `<draw:frame draw:style-name="${style("graphic", "gr", graphic)}" draw:layer="layout" ${place(b)}><draw:text-box>${text}</draw:text-box></draw:frame>`;
  };

  const notesWidth = 7560000;
  const notesHeight = 10692000;
  const pages = slides.length ? slides : [{ shapes: [] }];
  const body = pages
    .map((slide, k) => {
      let fill = 'draw:fill="none"';
      if (slide.background && picture(slide.background)) {
        const name = `Background_${k + 1}`;
        fillImages.push(`<draw:fill-image draw:name="${name}" xlink:href="${picture(slide.background)!.name}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>`);
        fill = `draw:fill="bitmap" draw:fill-image-name="${name}" style:repeat="stretch"`;
      } else if (slide.backgroundColor) fill = `draw:fill="solid" draw:fill-color="#${slide.backgroundColor.toLowerCase()}"`;
      const dp = style("drawing-page", "dp", `<style:drawing-page-properties ${fill} draw:background-size="full" presentation:background-visible="true" presentation:background-objects-visible="true"${slide.hidden ? ' presentation:visibility="hidden"' : ""}/>`);
      const shapes = slide.shapes.map(shapeXml).join("");
      let notes = "";
      if (slide.notes?.some((p) => p.runs.some((r) => r.text.trim()))) {
        const scale = Math.min((notesWidth * 0.75) / o.width, (notesHeight * 0.4) / o.height);
        const tw = o.width * scale;
        const th = o.height * scale;
        const thumb = style("graphic", "gr", '<style:graphic-properties draw:fill="none" draw:stroke="solid" svg:stroke-color="#000000"/>');
        const box = style("presentation", "pr", '<style:graphic-properties draw:fill="none" draw:stroke="none" draw:auto-grow-height="false" fo:min-height="0cm"/>');
        notes = `<presentation:notes><draw:page-thumbnail draw:style-name="${thumb}" draw:layer="layout" svg:x="${cm((notesWidth - tw) / 2)}" svg:y="${cm(notesHeight * 0.07)}" svg:width="${cm(tw)}" svg:height="${cm(th)}" draw:page-number="${k + 1}" presentation:class="page"/><draw:frame presentation:style-name="${box}" draw:layer="layout" svg:x="${cm(notesWidth * 0.1)}" svg:y="${cm(notesHeight * 0.5)}" svg:width="${cm(notesWidth * 0.8)}" svg:height="${cm(notesHeight * 0.42)}" presentation:class="notes" presentation:placeholder="false"><draw:text-box>${paragraphs(slide.notes.map((p) => ({ ...p, bullet: undefined })))}</draw:text-box></draw:frame></presentation:notes>`;
      }
      return `<draw:page draw:name="page${k + 1}" draw:style-name="${dp}" draw:master-page-name="Default">${shapes}${notes}</draw:page>`;
    })
    .join("");

  const fontDecls = `<office:font-face-decls>${[...fonts].map((f) => `<style:font-face style:name="${esc(f)}" svg:font-family="${esc(/\s/.test(f) ? `'${f}'` : f)}"/>`).join("")}</office:font-face-decls>`;
  const lang = o.lang ? ` fo:language="${esc(o.lang.split("-")[0]!)}"${o.lang.includes("-") ? ` fo:country="${esc(o.lang.split("-")[1]!)}"` : ""}` : "";
  const content = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content ${NS}>${fontDecls}<office:automatic-styles>${automatic.join("")}${listStyles.join("")}</office:automatic-styles><office:body><office:presentation>${body}<presentation:settings presentation:mouse-visible="false"/></office:presentation></office:body></office:document-content>`;
  const styles = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-styles ${NS}>${fontDecls}<office:styles>${fillImages.join("")}${markers ? '<draw:marker draw:name="Arrow" svg:viewBox="0 0 20 30" svg:d="M10 0l-10 30h20z"/>' : ""}${dashes ? '<draw:stroke-dash draw:name="Dash" draw:style="rect" draw:dots1="1" draw:dots1-length="0.3cm" draw:distance="0.2cm"/>' : ""}<style:default-style style:family="graphic"><style:graphic-properties draw:fill="none" draw:stroke="none"/><style:paragraph-properties fo:text-align="start"/><style:text-properties style:font-name="${esc(o.font)}" fo:font-size="18pt"${lang} fo:color="#000000"/></style:default-style><style:style style:name="Default-background" style:family="presentation"><style:graphic-properties draw:stroke="none" draw:fill="none"/></style:style><style:style style:name="Default-title" style:family="presentation"><style:graphic-properties draw:stroke="none" draw:fill="none" draw:textarea-vertical-align="middle"/><style:text-properties fo:font-size="44pt"/></style:style><style:style style:name="Default-notes" style:family="presentation"><style:graphic-properties draw:stroke="none" draw:fill="none"/><style:text-properties fo:font-size="12pt"/></style:style></office:styles><office:automatic-styles><style:page-layout style:name="PM1"><style:page-layout-properties fo:margin-top="0cm" fo:margin-bottom="0cm" fo:margin-left="0cm" fo:margin-right="0cm" fo:page-width="${cm(o.width)}" fo:page-height="${cm(o.height)}" style:print-orientation="${o.width >= o.height ? "landscape" : "portrait"}"/></style:page-layout><style:page-layout style:name="PM2"><style:page-layout-properties fo:margin-top="0cm" fo:margin-bottom="0cm" fo:margin-left="0cm" fo:margin-right="0cm" fo:page-width="${cm(notesWidth)}" fo:page-height="${cm(notesHeight)}" style:print-orientation="portrait"/></style:page-layout><style:style style:name="Mdp1" style:family="drawing-page"><style:drawing-page-properties draw:fill="solid" draw:fill-color="#ffffff" draw:background-size="full"/></style:style></office:automatic-styles><office:master-styles><style:master-page style:name="Default" style:page-layout-name="PM1" draw:style-name="Mdp1"><presentation:notes style:page-layout-name="PM2"/></style:master-page></office:master-styles></office:document-styles>`;
  const meta = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-meta ${NS}><office:meta><meta:generator>Tulyra</meta:generator>${o.title ? `<dc:title>${esc(clean(o.title))}</dc:title>` : ""}</office:meta></office:document-meta>`;
  const manifest = `<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:version="1.3" manifest:media-type="${ODP_MIME}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/>${[...pictures.values()].map((p) => `<manifest:file-entry manifest:full-path="${p.name}" manifest:media-type="${p.mime}"/>`).join("")}</manifest:manifest>`;
  const enc = new TextEncoder();
  const mtime = new Date(2020, 0, 1);
  // The mimetype entry must come first and be stored uncompressed.
  const entries: Record<string, [Uint8Array, { mtime: Date; level?: 0 }]> = { mimetype: [enc.encode(ODP_MIME), { mtime, level: 0 }] };
  entries["META-INF/manifest.xml"] = [enc.encode(manifest), { mtime }];
  entries["content.xml"] = [enc.encode(content), { mtime }];
  entries["styles.xml"] = [enc.encode(styles), { mtime }];
  entries["meta.xml"] = [enc.encode(meta), { mtime }];
  for (const p of pictures.values()) entries[p.name] = [p.bytes, { mtime, level: 0 }];
  return zipSync(entries, { level: 6 });
}

// --- Reader --------------------------------------------------------------------------------------

const kids = (n: XNode | undefined, name?: string): XNode[] => (n ? (n.children.filter((c) => typeof c !== "string" && (!name || c.name === name)) as XNode[]) : []);
const kid = (n: XNode | undefined, name: string): XNode | undefined => kids(n, name)[0];

interface Style {
  family: string;
  parent?: string;
  node: XNode;
}

/**
 * An outline in the 21600 box from an enhanced path written with plain numbers (`enhanced`) or an
 * SVG path, given in its view box; undefined when it uses formulas or commands not read.
 */
function plainOutline(d: string | undefined, viewBox: string | undefined, enhanced: boolean, open = false): string | undefined {
  if (!d || (enhanced && !/^[MLCQXYUTZFSN\d\s.,-]+$/.test(d))) return undefined;
  const paths = (enhanced ? parseOutline(d.replace(/,/g, " ")) : parseSvgPath(d)).filter((p) => p.commands.length > 1);
  if (!paths.length) return undefined;
  if (open) for (const p of paths) p.fill = false;
  const vb = (viewBox ?? "").trim().split(/[\s,]+/).map(Number);
  const b = vb.length === 4 && vb.every(Number.isFinite) && vb[2]! > 0 && vb[3]! > 0 ? { x: vb[0]!, y: vb[1]!, w: vb[2]!, h: vb[3]! } : outlineBounds(paths);
  return serializeOutline(scaleOutline(paths, b.x, b.y, b.w, b.h));
}

export function readOdp(data: Uint8Array): Presentation {
  let entries: ZipEntry[];
  try {
    entries = listZip(data, { maxEntries: 50_000 }).entries;
  } catch {
    throw new ToolError("wrong_format");
  }
  const byName = new Map(entries.map((e) => [e.path, e]));
  const raw = (p: string): Uint8Array | null => {
    const e = byName.get(p.replace(/^\.\//, ""));
    if (!e || e.dir) return null;
    if (e.encrypted) throw new ToolError("encrypted");
    return extractEntry(data, e);
  };
  const mimetype = raw("mimetype");
  const type = mimetype ? utf8.decode(mimetype).trim() : "";
  const manifest = raw("META-INF/manifest.xml");
  if (manifest && /manifest:encryption-data/.test(utf8.decode(manifest))) throw new ToolError("encrypted");
  if (type && !type.startsWith(ODP_MIME)) throw new ToolError("wrong_format");
  const contentBytes = raw("content.xml");
  if (!contentBytes) throw new ToolError(byName.has("ppt/presentation.xml") ? "wrong_format" : "corrupt");
  const content = parseXml(utf8.decode(contentBytes));
  const docContent = kids(content)[0];
  const presentation = kid(kid(docContent, "office:body"), "office:presentation");
  if (!presentation) throw new ToolError(kid(kid(docContent, "office:body"), "office:text") || kid(kid(docContent, "office:body"), "office:spreadsheet") ? "wrong_format" : "corrupt");
  const stylesBytes = raw("styles.xml");
  const stylesDoc = stylesBytes ? kids(parseXml(utf8.decode(stylesBytes)))[0] : undefined;

  // Styles by name (automatic styles of content.xml win), list styles, font faces, fill images.
  const styles = new Map<string, Style>();
  const lists = new Map<string, XNode>();
  const fontFamilies = new Map<string, string>();
  const fillImages = new Map<string, string>();
  const defaults = new Map<string, XNode>();
  const collect = (container: XNode | undefined) => {
    for (const s of kids(container)) {
      if (s.name === "style:style" && s.attrs["style:name"]) styles.set(s.attrs["style:name"], { family: s.attrs["style:family"] ?? "", ...(s.attrs["style:parent-style-name"] ? { parent: s.attrs["style:parent-style-name"] } : {}), node: s });
      else if (s.name === "text:list-style" && s.attrs["style:name"]) lists.set(s.attrs["style:name"], s);
      else if (s.name === "style:default-style") defaults.set(s.attrs["style:family"] ?? "", s);
      else if (s.name === "draw:fill-image" && s.attrs["draw:name"]) fillImages.set(s.attrs["draw:name"], s.attrs["xlink:href"] ?? "");
    }
  };
  for (const decls of [kid(stylesDoc, "office:font-face-decls"), kid(docContent, "office:font-face-decls")])
    for (const f of kids(decls, "style:font-face")) fontFamilies.set(f.attrs["style:name"] ?? "", (f.attrs["svg:font-family"] ?? f.attrs["style:name"] ?? "").replace(/^['"]|['"]$/g, ""));
  collect(kid(stylesDoc, "office:styles"));
  collect(kid(stylesDoc, "office:automatic-styles"));
  const masterAutomatic = new Map(styles);
  collect(kid(docContent, "office:automatic-styles"));

  /** A property from a style's chain (and the family's default style): first set wins. */
  const prop = (name: string | undefined, props: string, attr: string, family = "graphic", pool = styles): string | undefined => {
    const seen = new Set<string>();
    let s = name ? pool.get(name) : undefined;
    while (s && !seen.has(s.node.attrs["style:name"] ?? "")) {
      seen.add(s.node.attrs["style:name"] ?? "");
      const v = kid(s.node, props)?.attrs[attr];
      if (v !== undefined) return v;
      s = s.parent ? pool.get(s.parent) ?? styles.get(s.parent) : undefined;
    }
    return kid(defaults.get(family), props)?.attrs[attr];
  };
  const colour = (v: string | undefined) => (v && /^#[0-9a-f]{6}$/i.test(v) ? v.slice(1).toUpperCase() : undefined);

  const media = new Map<string, Uint8Array>();
  const skipped: PresentationSkipped = { charts: 0, media: 0, objects: 0, pictures: 0 };
  /** A picture kept, by its part's name; `count` tallies one in another format as left out. */
  const pictureOf = (href: string | undefined, count = true): string | null => {
    if (!href || /^[a-z]+:/i.test(href)) return null;
    const p = href.replace(/^\.\//, "");
    if (media.has(p)) return p;
    const bytes = raw(p);
    if (!bytes) return null;
    if (!pictureFormat(bytes)) {
      if (count) skipped.pictures++;
      return null;
    }
    media.set(p, bytes);
    return p;
  };
  /** Whether an embedded object is a chart: its own content says so. */
  const isChart = (object: XNode | undefined) => {
    const href = (object?.attrs["xlink:href"] ?? "").replace(/^\.\//, "").replace(/\/$/, "");
    const inner = href ? raw(`${href}/content.xml`) : null;
    return !!inner && /<office:chart[\s>/]/.test(utf8.decode(inner));
  };
  /** The first of a frame's pictures in a kept format: LibreOffice saves an SVG with a PNG beside it. */
  const framePicture = (frame: XNode): string | null => {
    const images = kids(frame, "draw:image");
    for (const img of images) {
      const key = pictureOf(img.attrs["xlink:href"], false);
      if (key) return key;
    }
    if (images.some((img) => raw((img.attrs["xlink:href"] ?? "").replace(/^\.\//, "")))) skipped.pictures++;
    return null;
  };

  // Slide size from the first master page's page layout.
  const masters = new Map(kids(kid(stylesDoc, "office:master-styles"), "style:master-page").map((m) => [m.attrs["style:name"] ?? "", m]));
  const firstMaster = [...masters.values()][0];
  const layoutNode = kids(kid(stylesDoc, "office:automatic-styles"), "style:page-layout").find((l) => l.attrs["style:name"] === firstMaster?.attrs["style:page-layout-name"]);
  const layoutProps = kid(layoutNode, "style:page-layout-properties");
  const width = odfLength(layoutProps?.attrs["fo:page-width"]) ?? 10_080_000;
  const height = odfLength(layoutProps?.attrs["fo:page-height"]) ?? 7_560_000;

  /** Text: paragraphs of a container (text box, shape, cell) with styles from the frame's style chain. */
  const readText = (container: XNode, frameStyle: string | undefined, outlinePrefix: string | undefined, pool: Map<string, Style>): PptxParagraph[] => {
    const out: PptxParagraph[] = [];
    const walk = (n: XNode, level: number, listStyle: string | undefined, listed: boolean) => {
      for (const c of kids(n)) {
        if (c.name === "text:p" || c.name === "text:h") out.push(paragraph(c, level, listStyle, listed));
        else if (c.name === "text:list") {
          const ls = c.attrs["text:style-name"] ?? listStyle;
          for (const item of kids(c)) if (item.name === "text:list-item" || item.name === "text:list-header") walk(item, listed || c.attrs["text:style-name"] || outlinePrefix ? level + 1 : level, ls, item.name === "text:list-item");
        }
      }
    };
    const paragraph = (p: XNode, depth: number, listStyle: string | undefined, listed: boolean): PptxParagraph => {
      const level = Math.max(0, depth - 1);
      const pStyle = p.attrs["text:style-name"];
      // Outline placeholders style each level with "<master>-outline<n>".
      const levelStyle = outlinePrefix ? `${outlinePrefix}-outline${level + 1}` : undefined;
      const chain = [pStyle, levelStyle, frameStyle].filter((x): x is string => !!x);
      const pp = (attr: string) => {
        for (const s of chain) {
          const v = prop(s, "style:paragraph-properties", attr, "paragraph", pool);
          if (v !== undefined) return v;
        }
        return kid(defaults.get("graphic"), "style:paragraph-properties")?.attrs[attr];
      };
      const runs: PptxRun[] = [];
      const tp = (styles: string[], attr: string) => {
        for (const s of [...styles, ...chain]) {
          const v = prop(s, "style:text-properties", attr, "text", pool);
          if (v !== undefined) return v;
        }
        return kid(defaults.get("graphic"), "style:text-properties")?.attrs[attr];
      };
      const sizeOf = (styles: string[]) => {
        let factor = 1;
        for (const s of [...styles, ...chain]) {
          const v = prop(s, "style:text-properties", "fo:font-size", "text", pool);
          if (v === undefined) continue;
          if (v.endsWith("%")) {
            factor *= Number(v.slice(0, -1)) / 100 || 1;
            continue;
          }
          const emu = odfLength(v);
          if (emu) return (emu / 12_700) * factor;
        }
        const d = odfLength(kid(defaults.get("graphic"), "style:text-properties")?.attrs["fo:font-size"]);
        return ((d ?? 18 * 12_700) / 12_700) * factor;
      };
      const add = (text: string, styles: string[], link?: string) => {
        if (!text) return;
        const last = runs[runs.length - 1];
        const fontName = tp(styles, "style:font-name");
        const family = tp(styles, "fo:font-family");
        const font = (fontName && fontFamilies.get(fontName)) || fontName || family?.replace(/^['"]|['"]$/g, "") || undefined;
        const weight = tp(styles, "fo:font-weight");
        const u = tp(styles, "style:text-underline-style");
        const strike = tp(styles, "style:text-line-through-style");
        const pos = tp(styles, "style:text-position") ?? "";
        const baseline = pos.startsWith("super") ? 33 : pos.startsWith("sub") ? -33 : parseFloat(pos) || 0;
        const c = colour(tp(styles, "fo:color"));
        const run: PptxRun = {
          text,
          size: Math.round(sizeOf(styles) * 10) / 10,
          ...(weight && /^(bold|[6-9]00)$/.test(weight) ? { bold: true } : {}),
          ...(/italic|oblique/.test(tp(styles, "fo:font-style") ?? "") ? { italic: true } : {}),
          ...(u && u !== "none" ? { underline: true } : {}),
          ...(strike && strike !== "none" ? { strike: true } : {}),
          ...(baseline ? { baseline } : {}),
          ...(font ? { font } : {}),
          ...(c ? { color: c } : {}),
          ...(link ? { link } : {}),
        };
        if (last && JSON.stringify({ ...last, text: "" }) === JSON.stringify({ ...run, text: "" })) last.text += text;
        else runs.push(run);
      };
      const inline = (n: XNode, styles: string[], link?: string) => {
        for (const c of n.children) {
          if (typeof c === "string") {
            add(c.replace(/\s+/g, " "), styles, link);
            continue;
          }
          if (c.name === "text:span") inline(c, c.attrs["text:style-name"] ? [c.attrs["text:style-name"], ...styles] : styles, link);
          else if (c.name === "text:a") {
            const href = c.attrs["xlink:href"];
            inline(c, styles, href && /^(https?:|mailto:)/i.test(href) ? href : link);
          } else if (c.name === "text:s") add(" ".repeat(Math.max(1, Number(c.attrs["text:c"] ?? 1) || 1)), styles, link);
          else if (c.name === "text:tab") add("\t", styles, link);
          else if (c.name === "text:line-break") add("\n", styles, link);
          else if (!["text:note", "office:annotation", "text:bookmark", "text:bookmark-start", "text:bookmark-end"].includes(c.name)) inline(c, styles, link);
        }
      };
      inline(p, []);
      const para: PptxParagraph = { runs };
      const align = pp("fo:text-align");
      if (align === "center") para.align = "ctr";
      else if (align === "end" || align === "right") para.align = "r";
      else if (align === "justify") para.align = "just";
      if (level) para.level = level;
      const before = odfLength(pp("fo:margin-top"));
      const after = odfLength(pp("fo:margin-bottom"));
      if (before) para.spaceBefore = Math.round((before / 12_700) * 10) / 10;
      if (after) para.spaceAfter = Math.round((after / 12_700) * 10) / 10;
      const lh = pp("fo:line-height");
      if (lh?.endsWith("%")) {
        const pct = Number(lh.slice(0, -1));
        if (pct && Math.abs(pct - 100) > 0.5) para.lineSpacingPct = pct;
      } else if (odfLength(lh)) para.lineSpacingPts = odfLength(lh)! / 12_700;
      if (!runs.length) para.size = Math.round(sizeOf([]) * 10) / 10;
      // Bullets: the list's own style, else the one inside the frame's style chain.
      const levelStyleOf = (ls: XNode | undefined) => kids(ls).find((l) => Number(l.attrs["text:level"] ?? 1) === level + 1);
      let levelNode = listed ? levelStyleOf(listStyle ? lists.get(listStyle) : undefined) : undefined;
      if (listed && !levelNode) {
        for (const s of chain) {
          let st: Style | undefined = pool.get(s) ?? styles.get(s);
          while (st && !levelNode) {
            levelNode = levelStyleOf(kid(kid(st.node, "style:graphic-properties"), "text:list-style"));
            st = st.parent ? pool.get(st.parent) ?? styles.get(st.parent) : undefined;
          }
          if (levelNode) break;
        }
      }
      const levelProps = kid(levelNode, "style:list-level-properties");
      if (levelNode && runs.some((r) => r.text.trim())) {
        if (levelNode.name === "text:list-level-style-bullet") {
          const t = kid(levelNode, "style:text-properties");
          const c = colour(t?.attrs["fo:color"]);
          const named = t?.attrs["fo:font-family"]?.replace(/^['"]|['"]$/g, "") ?? (t?.attrs["style:font-name"] ? fontFamilies.get(t.attrs["style:font-name"]) : undefined);
          // LibreOffice's own symbol fonts are rarely installed elsewhere; the text's font has these characters.
          const font = named && !/^(Open|Star)Symbol$/i.test(named) ? named : undefined;
          para.bullet = { char: levelNode.attrs["text:bullet-char"] || "\u2022", ...(font ? { font } : {}), ...(c ? { color: c } : {}) };
        } else if (levelNode.name === "text:list-level-style-number" && levelNode.attrs["style:num-format"]) {
          const format = levelNode.attrs["style:num-format"];
          const prefix = levelNode.attrs["style:num-prefix"] ?? "";
          const suffix = levelNode.attrs["style:num-suffix"] ?? "";
          const scheme = Object.entries(NUM_FORMAT).find(([, v]) => v[0] === format && v[1] === prefix && v[2] === suffix)?.[0] ?? Object.entries(NUM_FORMAT).find(([, v]) => v[0] === format)?.[0] ?? "arabicPeriod";
          const start = Number(levelNode.attrs["text:start-value"] ?? 1);
          para.bullet = { numbered: scheme, ...(start > 1 ? { start } : {}) };
        }
        const before2 = odfLength(levelProps?.attrs["text:space-before"]) ?? 0;
        const label = odfLength(levelProps?.attrs["text:min-label-width"]) ?? 0;
        const alignNode = kid(levelProps, "style:list-level-label-alignment");
        if (alignNode) {
          const margin = odfLength(alignNode.attrs["fo:margin-left"]) ?? 0;
          const indent = odfLength(alignNode.attrs["fo:text-indent"]) ?? 0;
          if (margin) para.indent = margin;
          if (indent) para.firstLine = indent;
        } else {
          if (before2 + label) para.indent = before2 + label;
          if (label) para.firstLine = -label;
        }
      } else {
        const ml = odfLength(pp("fo:margin-left"));
        const ti = odfLength(pp("fo:text-indent"));
        if (ml) para.indent = ml;
        if (ti) para.firstLine = ti;
      }
      return para;
    };
    walk(container, 0, undefined, false);
    return out;
  };

  const boxOf = (n: XNode) => {
    const w = odfLength(n.attrs["svg:width"]) ?? 0;
    const h = odfLength(n.attrs["svg:height"]) ?? 0;
    const tr = n.attrs["draw:transform"];
    let x = odfLength(n.attrs["svg:x"]) ?? 0;
    let y = odfLength(n.attrs["svg:y"]) ?? 0;
    let rotation = 0;
    if (tr) {
      const rot = /rotate\s*\(\s*(-?[\d.eE+-]+)\s*\)/.exec(tr);
      const move = /translate\s*\(\s*(-?[\d.]+\w*)[\s,]+(-?[\d.]+\w*)\s*\)/.exec(tr);
      const a = rot ? -Number(rot[1]) : 0;
      if (move) {
        const tx = odfLength(move[1]) ?? 0;
        const ty = odfLength(move[2]) ?? 0;
        // The translation is where the rotated top left lands; the centre gives the box.
        const cx = tx + (w / 2) * Math.cos(a) - (h / 2) * Math.sin(a);
        const cy = ty + (w / 2) * Math.sin(a) + (h / 2) * Math.cos(a);
        x = Math.round(cx - w / 2);
        y = Math.round(cy - h / 2);
      }
      rotation = Math.round(((((a * 180) / Math.PI) % 360) + 360) % 360 * 100) / 100;
    }
    return { x, y, w, h, ...(rotation ? { rotation } : {}) };
  };
  // A drawn shape with neither set anywhere gets LibreOffice's defaults: a solid fill and a line.
  const strokeOf = (s: string | undefined, pool: Map<string, Style>, shape = false): PptxLineStyle | undefined => {
    const kind = prop(s, "style:graphic-properties", "draw:stroke", "graphic", pool) ?? (shape ? "solid" : undefined);
    if (!kind || kind === "none") return undefined;
    const c = colour(prop(s, "style:graphic-properties", "svg:stroke-color", "graphic", pool)) ?? (shape ? "3465A4" : "000000");
    const w = odfLength(prop(s, "style:graphic-properties", "svg:stroke-width", "graphic", pool)) || 9525;
    return { color: c, width: w, ...(kind === "dash" ? { dash: true } : {}) };
  };
  const fillOf = (s: string | undefined, pool: Map<string, Style>, family = "graphic", shape = false): string | undefined => {
    const kind = prop(s, "style:graphic-properties", "draw:fill", family, pool) ?? (shape ? "solid" : undefined);
    if (kind !== "solid" && kind !== "gradient" && kind !== "hatch") return undefined;
    return colour(prop(s, "style:graphic-properties", "draw:fill-color", family, pool)) ?? (kind === "solid" ? "729FCF" : undefined);
  };

  const readShapes = (container: XNode, out: PptxShape[], pool: Map<string, Style>, master: boolean, outlinePrefix: string) => {
    for (const n of kids(container)) {
      const cls = n.attrs["presentation:class"];
      // A master page's placeholders are prompts; empty placeholders on slides too.
      if (master && cls) continue;
      if (n.attrs["presentation:placeholder"] === "true") continue;
      const styleName = n.attrs["presentation:style-name"] ?? n.attrs["draw:style-name"];
      if (n.name === "draw:g") {
        readShapes(n, out, pool, master, outlinePrefix);
        continue;
      }
      if (n.name === "draw:line" || n.name === "draw:connector") {
        const x1 = odfLength(n.attrs["svg:x1"]) ?? 0;
        const y1 = odfLength(n.attrs["svg:y1"]) ?? 0;
        const x2 = odfLength(n.attrs["svg:x2"]) ?? 0;
        const y2 = odfLength(n.attrs["svg:y2"]) ?? 0;
        const line = strokeOf(styleName, pool) ?? (prop(styleName, "style:graphic-properties", "draw:stroke", "graphic", pool) === "none" ? undefined : { color: "000000", width: 9525 });
        if (!line) continue;
        const start = prop(styleName, "style:graphic-properties", "draw:marker-start", "graphic", pool);
        const end = prop(styleName, "style:graphic-properties", "draw:marker-end", "graphic", pool);
        out.push({ type: "line", x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1), ...(x2 < x1 ? { flipH: true } : {}), ...(y2 < y1 ? { flipV: true } : {}), color: line.color, width: line.width, ...(line.dash ? { dash: true } : {}), ...(start ? { startArrow: true } : {}), ...(end ? { endArrow: true } : {}) });
        continue;
      }
      const box = boxOf(n);
      if (n.name === "draw:frame") {
        const image = kid(n, "draw:image");
        const textBox = kid(n, "draw:text-box");
        const table = kid(n, "table:table");
        if (table) {
          out.push(readTable(table, box, pool));
          continue;
        }
        if (textBox) {
          const prefix = cls === "outline" || cls === "subtitle" || cls === "title" || cls === "notes" ? outlinePrefix : undefined;
          const frameStyle = styleName ?? (cls === "title" ? `${outlinePrefix}-title` : undefined);
          const paragraphs = readText(textBox, frameStyle, cls === "outline" ? prefix : undefined, pool);
          const fill = fillOf(styleName, pool);
          const line = strokeOf(styleName, pool);
          if (!paragraphs.some((p) => p.runs.some((r) => r.text.trim())) && !fill && !line) continue;
          out.push(textShape(box, paragraphs, styleName, pool, fill, line, cls === "title"));
          continue;
        }
        if (image) {
          const href = image.attrs["xlink:href"];
          if (kid(n, "draw:object") || kid(n, "draw:object-ole") || /ObjectReplacements/.test(href ?? "")) {
            // An embedded object or chart: its replacement picture where that is in a kept format.
            const key = kids(n, "draw:image").map((img) => pictureOf(img.attrs["xlink:href"], false)).find((k) => k);
            if (key) out.push({ type: "picture", ...box, media: key });
            else if (isChart(kid(n, "draw:object"))) skipped.charts++;
            else skipped.objects++;
            continue;
          }
          const key = framePicture(n);
          if (!key) continue;
          const desc = kid(n, "svg:desc") ?? kid(n, "svg:title");
          const descr = desc ? desc.children.filter((c): c is string => typeof c === "string").join("").trim() : "";
          // A crop is four lengths of the picture at its natural size (96 pixels per inch).
          const clip = /rect\(\s*([^,\s]+)[\s,]+([^,\s]+)[\s,]+([^,\s]+)[\s,]+([^,\s)]+)\s*\)/.exec(prop(styleName, "style:graphic-properties", "fo:clip", "graphic", pool) ?? "");
          const info = clip ? imageInfo(media.get(key)!) : null;
          let crop: [number, number, number, number] | undefined;
          if (clip && info) {
            const natW = (info.width / 96) * 914400;
            const natH = (info.height / 96) * 914400;
            const [t, r, b, l] = [clip[1], clip[2], clip[3], clip[4]].map((v) => exactLength(v) ?? 0);
            crop = [l! / natW, t! / natH, r! / natW, b! / natH].map((v) => Math.round(v * 10000) / 10000) as [number, number, number, number];
          }
          const mirror = prop(styleName, "style:graphic-properties", "style:mirror", "graphic", pool) ?? "";
          out.push({ type: "picture", ...box, media: key, ...(descr ? { descr } : {}), ...(crop && crop.some((v) => v > 0) ? { crop } : {}), ...(/horizontal/.test(mirror) ? { flipH: true } : {}), ...(/vertical/.test(mirror) ? { flipV: true } : {}) });
          continue;
        }
        if (kid(n, "draw:plugin")) skipped.media++;
        else if (kid(n, "draw:object") || kid(n, "draw:object-ole")) {
          if (isChart(kid(n, "draw:object"))) skipped.charts++;
          else skipped.objects++;
        }
        continue;
      }
      if (n.name === "draw:custom-shape" || n.name === "draw:rect" || n.name === "draw:ellipse" || n.name === "draw:circle") {
        const geo = kid(n, "draw:enhanced-geometry");
        const odfType = geo?.attrs["draw:type"] ?? "";
        let geometry = n.name === "draw:rect" ? (n.attrs["draw:corner-radius"] ? "roundRect" : "rect") : n.name === "draw:custom-shape" ? (odfType.startsWith("ooxml-") ? odfType.slice(6) : PRESET_OF_ODF_TYPE[odfType] ?? "rect") : "ellipse";
        if (!/^[a-zA-Z0-9]+$/.test(geometry)) geometry = "rect";
        // A shape of no known kind drawn with plain numbers (a freeform) keeps its outline.
        const outline = n.name === "draw:custom-shape" && geometry === "rect" && odfType !== "rectangle" && odfType !== "rect" ? plainOutline(geo?.attrs["draw:enhanced-path"], geo?.attrs["svg:viewBox"], true) : undefined;
        const paragraphs = readText(n, styleName, undefined, pool);
        const shape = textShape(box, paragraphs, styleName, pool, fillOf(styleName, pool, "graphic", true), strokeOf(styleName, pool, true), false);
        if (outline) shape.outline = outline;
        else if (geometry !== "rect") shape.geometry = geometry;
        if (geo?.attrs["draw:mirror-horizontal"] === "true") shape.flipH = true;
        if (geo?.attrs["draw:mirror-vertical"] === "true") shape.flipV = true;
        if (!shape.fill && !shape.line && !shape.paragraphs.some((p) => p.runs.some((r) => r.text.trim()))) continue;
        out.push(shape);
        continue;
      }
      if (n.name === "draw:path" || n.name === "draw:polygon" || n.name === "draw:polyline") {
        // Freeforms: their outline over their box.
        const open = n.name === "draw:polyline";
        const points = (n.attrs["draw:points"] ?? "").trim().split(/\s+/).filter(Boolean);
        const d = n.name === "draw:path" ? n.attrs["svg:d"] : points.length > 1 ? `M ${points.join(" L ")}${open ? "" : " Z"}`.replace(/,/g, " ") : undefined;
        const outline = plainOutline(d, n.attrs["svg:viewBox"], false, open);
        if (!outline) {
          skipped.objects++;
          continue;
        }
        const paragraphs = readText(n, styleName, undefined, pool);
        const fill = open ? undefined : fillOf(styleName, pool, "graphic", true);
        const shape = textShape(box, paragraphs, styleName, pool, fill, strokeOf(styleName, pool, true), false);
        shape.outline = outline;
        if (!shape.fill && !shape.line && !shape.paragraphs.length) continue;
        out.push(shape);
        continue;
      }
      if (["draw:regular-polygon", "draw:measure", "draw:caption"].includes(n.name)) skipped.objects++;
    }
  };
  const textShape = (box: ReturnType<typeof boxOf>, paragraphs: PptxParagraph[], s: string | undefined, pool: Map<string, Style>, fill: string | undefined, line: PptxLineStyle | undefined, title: boolean): PptxTextBox => {
    const g = (attr: string) => prop(s, "style:graphic-properties", attr, "graphic", pool);
    const pad = (attr: string) => odfLength(g(attr) ?? g("fo:padding")) ?? (attr.endsWith("left") || attr.endsWith("right") ? 91440 : 45720);
    const valign = g("draw:textarea-vertical-align");
    const wrap = g("fo:wrap-option") !== "no-wrap" && g("draw:auto-grow-width") !== "true";
    return {
      type: "text",
      ...box,
      paragraphs: paragraphs.some((p) => p.runs.some((r) => r.text.trim())) ? paragraphs : [],
      wrap,
      insets: [pad("fo:padding-left"), pad("fo:padding-top"), pad("fo:padding-right"), pad("fo:padding-bottom")],
      ...(valign === "middle" ? { anchor: "ctr" as const } : valign === "bottom" ? { anchor: "b" as const } : {}),
      ...(fill ? { fill } : {}),
      ...(line ? { line } : {}),
      ...(title ? { title: true } : {}),
      ...(/^tb/.test(g("style:writing-mode") ?? "") ? { vertical: true } : {}),
    };
  };
  const readTable = (t: XNode, box: ReturnType<typeof boxOf>, pool: Map<string, Style>): PptxShape => {
    const columns: number[] = [];
    for (const c of kids(t).flatMap((k) => (k.name === "table:table-columns" ? kids(k) : [k])).filter((k) => k.name === "table:table-column")) {
      const w = odfLength(prop(c.attrs["table:style-name"], "style:table-column-properties", "style:column-width", "table-column", pool)) ?? 0;
      for (let k = 0; k < Math.min(1000, Number(c.attrs["table:number-columns-repeated"] ?? 1) || 1); k++) columns.push(w);
    }
    const rowNodes = kids(t).flatMap((k) => (k.name === "table:table-rows" || k.name === "table:table-header-rows" ? kids(k) : [k])).filter((k) => k.name === "table:table-row");
    const rows = rowNodes.map((r) => {
      const height = odfLength(prop(r.attrs["table:style-name"], "style:table-row-properties", "style:row-height", "table-row", pool)) ?? odfLength(prop(r.attrs["table:style-name"], "style:table-row-properties", "style:min-row-height", "table-row", pool)) ?? 370840;
      const cells: PptxCell[] = [];
      for (const c of kids(r)) {
        if (c.name === "table:covered-table-cell") {
          cells.push({ paragraphs: [], merged: true });
          continue;
        }
        if (c.name !== "table:table-cell") continue;
        const st = c.attrs["table:style-name"];
        const fill = fillOf(st, pool, "table-cell") ?? colour(prop(st, "style:table-cell-properties", "fo:background-color", "table-cell", pool));
        const valign = prop(st, "style:graphic-properties", "draw:textarea-vertical-align", "table-cell", pool) ?? prop(st, "style:table-cell-properties", "style:vertical-align", "table-cell", pool);
        const span = Number(c.attrs["table:number-columns-spanned"] ?? 1) || 1;
        const rowSpan = Number(c.attrs["table:number-rows-spanned"] ?? 1) || 1;
        cells.push({
          paragraphs: readText(c, undefined, undefined, pool),
          ...(span > 1 ? { span } : {}),
          ...(rowSpan > 1 ? { rowSpan } : {}),
          ...(fill ? { fill } : {}),
          ...(valign === "middle" ? { anchor: "ctr" as const } : valign === "bottom" ? { anchor: "b" as const } : {}),
        });
      }
      return { height, cells };
    });
    const width = columns.reduce((a, b) => a + b, 0);
    // Column widths may be relative; they're scaled to the frame.
    const scaled = width && box.w ? columns.map((c) => (c * box.w) / width) : columns.map(() => (box.w || 914400) / Math.max(1, columns.length));
    const firstCell = kids(rowNodes[0]).find((c) => c.name === "table:table-cell");
    const borderSpec = prop(firstCell?.attrs["table:style-name"], "style:table-cell-properties", "fo:border", "table-cell", pool);
    const bm = /([\d.]+\w+)\s+\w+\s+(#[0-9a-f]{6})/i.exec(borderSpec ?? "");
    return { type: "table", ...box, columns: scaled, rows, ...(bm ? { border: { width: odfLength(bm[1]) ?? 12700, color: bm[2]!.slice(1).toUpperCase() } } : {}) };
  };

  const slides: PptxSlide[] = [];
  for (const page of kids(presentation, "draw:page")) {
    const slide: PptxSlide = { shapes: [] };
    const masterName = page.attrs["draw:master-page-name"] ?? firstMaster?.attrs["style:name"] ?? "Default";
    const master = masters.get(masterName) ?? firstMaster;
    const prefix = master?.attrs["style:name"] ?? masterName;
    const dp = page.attrs["draw:style-name"];
    const visibility = prop(dp, "style:drawing-page-properties", "presentation:visibility", "drawing-page") ?? page.attrs["presentation:visibility"];
    if (visibility === "hidden") slide.hidden = true;
    // Background: the page's, else its master's.
    for (const [s, pool] of [[dp, styles], [master?.attrs["draw:style-name"], masterAutomatic]] as const) {
      const fill = prop(s, "style:drawing-page-properties", "draw:fill", "drawing-page", pool);
      if (!fill || fill === "none") continue;
      if (fill === "bitmap") {
        const key = pictureOf(fillImages.get(prop(s, "style:drawing-page-properties", "draw:fill-image-name", "drawing-page", pool) ?? ""));
        if (key) slide.background = key;
      } else {
        const c = colour(prop(s, "style:drawing-page-properties", "draw:fill-color", "drawing-page", pool));
        if (c) slide.backgroundColor = c;
      }
      break;
    }
    const showMaster = prop(dp, "style:drawing-page-properties", "presentation:background-objects-visible", "drawing-page") !== "false";
    if (master && showMaster) readShapes(master, slide.shapes, masterAutomatic, true, prefix);
    readShapes(page, slide.shapes, styles, false, prefix);
    const notes = kid(page, "presentation:notes");
    const notesFrame = kids(notes).find((f) => f.attrs["presentation:class"] === "notes");
    const notesBox = kid(notesFrame, "draw:text-box");
    if (notesBox) {
      const paragraphs = readText(notesBox, notesFrame!.attrs["presentation:style-name"], undefined, styles);
      if (paragraphs.some((p) => p.runs.some((r) => r.text.trim()))) slide.notes = paragraphs.map((p) => ({ runs: p.runs.map(({ text, size, bold, italic, underline }) => ({ text, size, ...(bold ? { bold } : {}), ...(italic ? { italic } : {}), ...(underline ? { underline } : {}) })) }));
    }
    slides.push(slide);
  }
  const metaBytes = raw("meta.xml");
  let title = "";
  if (metaBytes) {
    const m = /<dc:title>([\s\S]*?)<\/dc:title>/.exec(utf8.decode(metaBytes));
    if (m) title = m[1]!.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&").trim();
  }
  return { width, height, slides, media, ...(title ? { title } : {}), skipped };
}
