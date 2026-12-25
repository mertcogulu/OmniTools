/**
 * Write plain text as a minimal, valid Word document (DOCX, ECMA-376): one
 * paragraph per line or per block, tabs and spaces kept, a chosen font and
 * size. Own code; fflate builds the ZIP package.
 */
import { zipSync } from "fflate";

export interface TxtToDocxOptions {
  font: string;
  /** Size in points. */
  size: number;
  /** "lines": every line is a paragraph. "blocks": blank lines separate paragraphs; single line breaks stay inside them. */
  paragraphs: "lines" | "blocks";
  title?: string;
  /** BCP 47 language of the text, for spelling and hyphenation in Word. */
  lang?: string;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// Characters XML 1.0 forbids (control characters other than tab, LF and CR).
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "");

/** The runs of one line: text with tabs as <w:tab/>. */
function lineRuns(line: string): string {
  return line
    .split("\t")
    .map((part, i) => (i ? "<w:tab/>" : "") + (part ? `<w:t xml:space="preserve">${esc(part)}</w:t>` : ""))
    .join("");
}

function paragraphXml(lines: string[]): string {
  const runs = lines.map((l, i) => (i ? "<w:br/>" : "") + lineRuns(l)).join("");
  return runs ? `<w:p><w:r>${runs}</w:r></w:p>` : "<w:p/>";
}

export function textToDocx(text: string, o: TxtToDocxOptions): Uint8Array {
  const src = clean(text.replace(/\r\n?/g, "\n")).replace(/\n$/, "");
  const paras: string[][] = o.paragraphs === "lines" ? src.split("\n").map((l) => [l]) : src.split(/\n[ \t]*\n/).map((b) => b.split("\n"));
  const body = paras.map(paragraphXml).join("");
  const halfPoints = Math.round(o.size * 2);
  const font = esc(o.font);
  const lang = esc(o.lang ?? "en-US");
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const files: Record<string, string> = {
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    "_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    "word/_rels/document.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    "word/styles.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}" w:cs="${font}"/><w:sz w:val="${halfPoints}"/><w:szCs w:val="${halfPoints}"/><w:lang w:val="${lang}"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="${o.paragraphs === "lines" ? 0 : 160}" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style></w:styles>`,
    "word/document.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${W}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    "docProps/core.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${o.title ? `<dc:title>${esc(clean(o.title))}</dc:title>` : ""}</cp:coreProperties>`,
  };
  const enc = new TextEncoder();
  // [Content_Types].xml first, as Office expects; a fixed date keeps output reproducible.
  const mtime = new Date(2020, 0, 1);
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, [enc.encode(v), { mtime }]])), { level: 6 });
}
