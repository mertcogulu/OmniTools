/**
 * Write a Word document (DOCX, ECMA-376) from the document model the DOCX
 * reader uses: headings with real heading styles, paragraphs with alignment,
 * quotes and code, bold/italic/underline/strike/superscript/subscript and
 * monospace runs, hyperlinks, bulleted and numbered lists (nested, each
 * numbered list restarting at 1), tables with column spans and inline PNG,
 * JPEG and GIF images. Own code; fflate builds the ZIP package.
 */
import { zipSync } from "fflate";
import { imageSize } from "@/tools/audio/tags";
import type { Block, Paragraph, Run } from "./docx";
import { WORD_HIGHLIGHT } from "./text-color";

export interface WriteDocxOptions {
  font: string;
  /** Body text size in points. */
  size: number;
  title?: string;
  /** BCP 47 language for spelling and hyphenation. */
  lang?: string;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// Characters XML 1.0 forbids.
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "");

const NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
/** Text width of an A4 page with 2.54 cm margins, in EMU (15.92 cm). */
const MAX_WIDTH_EMU = 5_731_510;
const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpeg: "image/jpeg", gif: "image/gif" };

function imageKind(b: Uint8Array): "png" | "jpeg" | "gif" | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b[0] === 0xff && b[1] === 0xd8) return "jpeg";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "gif";
  return null;
}

/** Format and pixel size of a PNG, JPEG or GIF image; null for other formats or unreadable sizes. */
export function imageInfo(b: Uint8Array): { kind: "png" | "jpeg" | "gif"; ext: string; mime: string; width: number; height: number } | null {
  const kind = imageKind(b);
  if (!kind) return null;
  const px = kind === "gif" ? { width: b[6]! | (b[7]! << 8), height: b[8]! | (b[9]! << 8) } : imageSize(b);
  if (!px.width || !px.height) return null;
  return { kind, ext: kind === "jpeg" ? "jpg" : kind, mime: IMAGE_TYPES[kind]!, ...px };
}

/**
 * @param media Image bytes by the path used in `Run.image.path`.
 */
const HIGHLIGHT_NAME = new Map(Object.entries(WORD_HIGHLIGHT).map(([name, hex]) => [hex, name]));

export function writeDocx(blocks: Block[], media: Map<string, Uint8Array>, o: WriteDocxOptions): Uint8Array {
  const rels: string[] = ['<Relationship Id="rId1" Type="' + REL + '/styles" Target="styles.xml"/>', '<Relationship Id="rId2" Type="' + REL + '/numbering" Target="numbering.xml"/>'];
  let relId = 3;
  const linkIds = new Map<string, string>();
  const imageIds = new Map<string, { id: string; name: string; cx: number; cy: number } | null>();
  const files: Record<string, Uint8Array> = {};
  const usedKinds = new Set<string>();
  let drawingId = 1;

  const link = (href: string) => {
    let id = linkIds.get(href);
    if (!id) {
      id = `rId${relId++}`;
      linkIds.set(href, id);
      rels.push(`<Relationship Id="${id}" Type="${REL}/hyperlink" Target="${esc(href)}" TargetMode="External"/>`);
    }
    return id;
  };
  const image = (path: string) => {
    if (!imageIds.has(path)) {
      const bytes = media.get(path);
      const info = bytes ? imageInfo(bytes) : null;
      if (!bytes || !info) imageIds.set(path, null);
      else {
        const n = imageIds.size + 1;
        const name = `image${n}.${info.ext}`;
        const id = `rId${relId++}`;
        files[`word/media/${name}`] = bytes;
        usedKinds.add(info.kind);
        rels.push(`<Relationship Id="${id}" Type="${REL}/image" Target="media/${name}"/>`);
        // 96 dpi, scaled down to the text width.
        let cx = info.width * 9525;
        let cy = info.height * 9525;
        if (cx > MAX_WIDTH_EMU) {
          cy = Math.round((cy * MAX_WIDTH_EMU) / cx);
          cx = MAX_WIDTH_EMU;
        }
        imageIds.set(path, { id, name, cx, cy });
      }
    }
    return imageIds.get(path)!;
  };

  const textRuns = (text: string) =>
    clean(text)
      .split("\n")
      .map((line, i) =>
        (i ? "<w:br/>" : "") +
        line
          .split("\t")
          .map((part, j) => (j ? "<w:tab/>" : "") + (part ? `<w:t xml:space="preserve">${esc(part)}</w:t>` : ""))
          .join(""),
      )
      .join("");

  const runXml = (r: Run) => {
    if (r.image) {
      const img = image(r.image.path);
      if (!img) return "";
      const id = drawingId++;
      return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${img.cx}" cy="${img.cy}"/><wp:docPr id="${id}" name="Picture ${id}" descr="${esc(clean(r.image.alt))}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${img.name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${img.id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${img.cx}" cy="${img.cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
    }
    const content = textRuns(r.text);
    if (!content) return "";
    const pr =
      (r.href ? '<w:rStyle w:val="Hyperlink"/>' : "") +
      (r.mono ? '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/>' : r.font ? `<w:rFonts w:ascii="${esc(r.font)}" w:hAnsi="${esc(r.font)}" w:eastAsia="${esc(r.font)}" w:cs="${esc(r.font)}"/>` : "") +
      (r.bold ? "<w:b/>" : "") +
      (r.italic ? "<w:i/>" : "") +
      (r.strike ? "<w:strike/>" : "") +
      // The schema's order: color, sz, szCs, highlight, u, shd. One of Word's highlight colours is written as
      // a highlight (so Word's own highlight button clears it); any other colour as shading.
      (r.color ? `<w:color w:val="${r.color}"/>` : "") +
      (r.size ? `<w:sz w:val="${Math.round(r.size * 2)}"/><w:szCs w:val="${Math.round(r.size * 2)}"/>` : "") +
      (r.highlight && HIGHLIGHT_NAME.has(r.highlight) ? `<w:highlight w:val="${HIGHLIGHT_NAME.get(r.highlight)}"/>` : "") +
      (r.underline && !r.href ? '<w:u w:val="single"/>' : "") +
      (r.highlight && !HIGHLIGHT_NAME.has(r.highlight) ? `<w:shd w:val="clear" w:color="auto" w:fill="${r.highlight}"/>` : "") +
      (r.sup ? '<w:vertAlign w:val="superscript"/>' : r.sub ? '<w:vertAlign w:val="subscript"/>' : "");
    return `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ""}${content}</w:r>`;
  };

  // Lists: each list in the model (numId) becomes its own numbering instance.
  const nums: { abstract: 0 | 1 }[] = [];
  const numIds = new Map<string, number>();
  const numFor = (list: NonNullable<Paragraph["list"]>) => {
    const key = `${list.numId}|${list.ordered}`;
    let n = numIds.get(key);
    if (!n) {
      nums.push({ abstract: list.ordered ? 1 : 0 });
      n = nums.length;
      numIds.set(key, n);
    }
    return n;
  };

  const paragraphXml = (p: Paragraph) => {
    const pr =
      (p.heading ? `<w:pStyle w:val="Heading${Math.min(6, p.heading)}"/>` : p.quote ? '<w:pStyle w:val="Quote"/>' : p.code ? '<w:pStyle w:val="Code"/>' : "") +
      (p.list ? `<w:numPr><w:ilvl w:val="${Math.min(8, p.list.level)}"/><w:numId w:val="${numFor(p.list)}"/></w:numPr>` : "") +
      (p.align ? `<w:jc w:val="${p.align === "justify" ? "both" : p.align}"/>` : "");
    // Group consecutive runs of the same link into one hyperlink element.
    let body = "";
    let i = 0;
    while (i < p.runs.length) {
      const href = p.runs[i]!.href;
      if (href) {
        let inner = "";
        while (i < p.runs.length && p.runs[i]!.href === href) inner += runXml(p.runs[i++]!);
        body += inner ? `<w:hyperlink r:id="${link(href)}" w:history="1">${inner}</w:hyperlink>` : "";
      } else body += runXml(p.runs[i++]!);
    }
    return `<w:p>${pr ? `<w:pPr>${pr}</w:pPr>` : ""}${body}</w:p>`;
  };

  const blocksXml = (list: Block[]): string => {
    let out = "";
    list.forEach((b, i) => {
      if (b.type === "p") out += paragraphXml(b);
      else {
        const cols = b.rows.reduce((w, r) => Math.max(w, r.cells.reduce((s, c) => s + Math.max(1, c.span), 0)), 0);
        if (!cols) return;
        const grid = `<w:tblGrid>${`<w:gridCol w:w="${Math.floor(9000 / cols)}"/>`.repeat(cols)}</w:tblGrid>`;
        const border = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="A6A6A6"/>`;
        const rows = b.rows
          .map((r) => {
            const used = r.cells.reduce((s, c) => s + Math.max(1, c.span), 0);
            const cells = r.cells.map((c) => {
              const content = blocksXml(c.blocks);
              return `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/>${c.span > 1 ? `<w:gridSpan w:val="${c.span}"/>` : ""}</w:tcPr>${content.endsWith("</w:p>") ? content : `${content}<w:p/>`}</w:tc>`;
            });
            // Pad short rows so every row fills the grid.
            for (let k = used; k < cols; k++) cells.push('<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr><w:p/></w:tc>');
            return `<w:tr>${cells.join("")}</w:tr>`;
          })
          .join("");
        out += `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(border).join("")}</w:tblBorders><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr>${grid}${rows}</w:tbl>`;
        // A table is followed by a paragraph: Word needs one before the section end, at a cell's end and between tables.
        if (i === list.length - 1 || list[i + 1]!.type === "table") out += "<w:p/>";
      }
    });
    return out;
  };

  const body = blocksXml(blocks) || "<w:p/>";
  const half = Math.round(o.size * 2);
  const font = esc(o.font);
  const lang = esc(o.lang ?? "en-US");
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const HEADING_SIZES = [40, 32, 28, 26, 24, half];
  const headings = HEADING_SIZES.map(
    (sz, i) =>
      `<w:style w:type="paragraph" w:styleId="Heading${i + 1}"><w:name w:val="heading ${i + 1}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${i < 2 ? 360 : 240}" w:after="120"/><w:outlineLvl w:val="${i}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>${i >= 4 ? "<w:i/>" : ""}</w:rPr></w:style>`,
  ).join("");
  const BULLETS = ["•", "◦", "▪"];
  const FORMATS = ["decimal", "lowerLetter", "lowerRoman"];
  const levels = (ordered: boolean) =>
    Array.from({ length: 9 }, (_, l) =>
      ordered
        ? `<w:lvl w:ilvl="${l}"><w:start w:val="1"/><w:numFmt w:val="${FORMATS[l % 3]}"/><w:lvlText w:val="%${l + 1}."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (l + 1)}" w:hanging="360"/></w:pPr></w:lvl>`
        : `<w:lvl w:ilvl="${l}"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="${BULLETS[l % 3]}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (l + 1)}" w:hanging="360"/></w:pPr></w:lvl>`,
    ).join("");
  const numbering = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${levels(false)}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${levels(true)}</w:abstractNum>${nums
    .map((n, i) => `<w:num w:numId="${i + 1}"><w:abstractNumId w:val="${n.abstract}"/>${n.abstract ? '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride>' : ""}</w:num>`)
    .join("")}</w:numbering>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}" w:cs="${font}"/><w:sz w:val="${half}"/><w:szCs w:val="${half}"/><w:lang w:val="${lang}"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${headings}<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:left="720" w:right="720"/></w:pPr><w:rPr><w:i/><w:color w:val="404040"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Code"><w:name w:val="HTML Preformatted"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style><w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style></w:styles>`;
  const enc = new TextEncoder();
  const text: Record<string, string> = {
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${[...usedKinds].map((k) => `<Default Extension="${k === "jpeg" ? "jpg" : k}" ContentType="${IMAGE_TYPES[k]}"/>`).join("")}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    "_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    "word/document.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${NS}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    "word/_rels/document.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join("")}</Relationships>`,
    "word/styles.xml": styles,
    "word/numbering.xml": numbering,
    "docProps/core.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${o.title ? `<dc:title>${esc(clean(o.title))}</dc:title>` : ""}</cp:coreProperties>`,
  };
  const mtime = new Date(2020, 0, 1);
  const entries: Record<string, [Uint8Array, { mtime: Date; level?: 0 }]> = {};
  for (const [k, v] of Object.entries(text)) entries[k] = [enc.encode(v), { mtime }];
  // Images are already compressed: store them.
  for (const [k, v] of Object.entries(files)) entries[k] = [v, { mtime, level: 0 }];
  return zipSync(entries, { level: 6 });
}
