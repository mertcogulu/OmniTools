/**
 * Read the content of a Word document (DOCX): paragraphs with headings, lists,
 * bold/italic/underline/strike, links, line breaks, tables and images, from
 * word/document.xml with its styles, numbering and relationships. Converts to
 * plain text or clean semantic HTML, and lists the embedded media. Own code.
 * Headers, footers, footnotes, comments and text boxes are not part of the
 * main text and are left out; deleted tracked changes are dropped and
 * insertions kept, as Word shows them with "No markup".
 */
import { ToolError } from "@/lib/validation/errors";
import { extractEntry, listZip, type ZipEntry } from "@/tools/archive/zip-reader";
import { hexColor, WORD_HIGHLIGHT } from "./text-color";
import { rFontsFamily } from "./text-font";
import { halfPoints, liftBody, liftBodySize } from "./text-size";
import { elements, escapeHtml, find, parseXml, type XNode } from "./xml";

export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  sup?: boolean;
  sub?: boolean;
  href?: string;
  /** Monospace (code) text; set by writers, not read from DOCX. */
  mono?: boolean;
  /** Text colour, six hex digits ("C00000"); none for the automatic colour. */
  color?: string;
  /** Highlight (shading behind the text), six hex digits. */
  highlight?: string;
  /** Size in points, when it isn't the document's own size (DocxDocument.size, or the size chosen when saving). See text-size.ts. */
  size?: number;
  /** Font family, when it isn't the document's own font (DocxDocument.font, or the font chosen when saving). See text-font.ts. */
  font?: string;
  /** Embedded image (path in the package) instead of text. */
  image?: { path: string; alt: string };
}
export interface Paragraph {
  type: "p";
  /** 1–6 for headings, 0 for body text. */
  heading: number;
  list?: { ordered: boolean; level: number; numId: string };
  align?: "center" | "right" | "justify";
  /** Block quote or preformatted code paragraph; set by writers, not read from DOCX. */
  quote?: boolean;
  code?: boolean;
  runs: Run[];
}
export interface Table {
  type: "table";
  rows: { cells: { blocks: Block[]; span: number }[] }[];
}
export type Block = Paragraph | Table;

const FORMAT_KEYS = ["bold", "italic", "underline", "strike", "sup", "sub", "href", "mono", "color", "highlight", "size", "font"] as const;
/** Whether a text run has exactly the given formatting (so new text can join it). */
export function sameFormat(run: Run, f: Omit<Run, "text" | "image">): boolean {
  return !run.image && FORMAT_KEYS.every((k) => (run[k] || undefined) === (f[k] || undefined));
}

/** A DOCX run's colour (w:color) and highlight (w:highlight, or else shading), from its own properties (not tracked changes). */
function runColors(pr: XNode): { color?: string; highlight?: string } {
  const own = (name: string) => elements(pr).find((c) => c.name === name);
  const out: { color?: string; highlight?: string } = {};
  const color = hexColor(own("w:color")?.attrs["w:val"]);
  if (color) out.color = color;
  const named = WORD_HIGHLIGHT[own("w:highlight")?.attrs["w:val"] ?? ""];
  const shd = own("w:shd");
  const shading = shd && shd.attrs["w:val"] !== "nil" ? hexColor(shd.attrs["w:fill"]) : null;
  if (named ?? shading) out.highlight = (named ?? shading)!;
  return out;
}

/** A DOCX run's own size (w:sz, in half points), not a tracked change's. */
function runSize(pr: XNode): { size?: number } {
  const size = halfPoints(elements(pr).find((c) => c.name === "w:sz")?.attrs["w:val"]);
  return size ? { size } : {};
}

/** A DOCX run's own font (w:rFonts, theme fonts resolved), not a tracked change's. */
function runFont(pr: XNode, theme: { major?: string; minor?: string }): { font?: string } {
  const font = rFontsFamily(elements(pr).find((c) => c.name === "w:rFonts")?.attrs, theme);
  return font ? { font } : {};
}

export interface DocxMedia {
  path: string;
  name: string;
  size: number;
  mime: string;
}

export interface DocxDocument {
  title: string;
  blocks: Block[];
  media: DocxMedia[];
  /** Read a package part (e.g. an image) by path. */
  read: (path: string) => Uint8Array | null;
  /** Pictures a reader found but could not include (unsupported formats). */
  skippedImages?: number;
  /** The size most of the text has, in points, when the reader found one; runs in it carry no size. */
  size?: number;
  /** The font most of the text has, when the reader found one; runs in it carry no font. */
  font?: string;
}

const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", bmp: "image/bmp", tif: "image/tiff", tiff: "image/tiff", svg: "image/svg+xml", webp: "image/webp", emf: "image/emf", wmf: "image/wmf", wdp: "image/vnd.ms-photo" };
export const mimeOf = (path: string) => MIME[path.split(".").pop()!.toLowerCase()] ?? "application/octet-stream";

const utf8 = new TextDecoder();
const on = (n: XNode | undefined) => !!n && !["0", "false", "off", "none"].includes(n.attrs["w:val"] ?? "");

/** Resolve a relationship target relative to the part's folder. */
function resolve(base: string, target: string) {
  if (target.startsWith("/")) return target.slice(1);
  const parts = base.split("/").slice(0, -1);
  for (const seg of target.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg && seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}

export function readDocx(data: Uint8Array): DocxDocument {
  let entries: ZipEntry[];
  try {
    entries = listZip(data, { maxEntries: 20_000 }).entries;
  } catch {
    throw new ToolError("wrong_format");
  }
  const byName = new Map(entries.map((e) => [e.path.toLowerCase(), e]));
  const read = (path: string) => {
    const e = byName.get(path.toLowerCase());
    if (!e || e.dir) return null;
    if (e.encrypted) throw new ToolError("encrypted");
    return extractEntry(data, e);
  };
  const xml = (path: string) => {
    const b = read(path);
    return b ? parseXml(utf8.decode(b)) : null;
  };
  // The main part is named in the package relationships; usually word/document.xml.
  const pkgRels = xml("_rels/.rels");
  const mainRel = pkgRels && find(pkgRels, "Relationships") ? elements(find(pkgRels, "Relationships")!).find((r) => (r.attrs.Type ?? "").endsWith("/officeDocument")) : undefined;
  const main = mainRel ? resolve("", mainRel.attrs.Target ?? "") : "word/document.xml";
  const doc = xml(main);
  const body = doc && find(doc, "w:body");
  if (!body) throw new ToolError("wrong_format");

  const relsXml = xml(resolve(main, `_rels/${main.split("/").pop()}.rels`));
  const rels = new Map<string, { target: string; external: boolean }>();
  for (const r of relsXml ? elements(find(relsXml, "Relationships") ?? relsXml) : []) rels.set(r.attrs.Id ?? "", { target: r.attrs.Target ?? "", external: r.attrs.TargetMode === "External" });

  // Styles: which paragraph styles are headings (by name or outline level), following basedOn, and
  // the text size of each paragraph style, of the default one and of the document (10 points when
  // none is given, as in Word).
  const headingOf = new Map<string, number>();
  const sizeOf = new Map<string, number | undefined>();
  const fontOf = new Map<string, string | undefined>();
  let defaultStyle: string | undefined;
  let defaultSize = 10;
  let defaultFont: string | undefined;
  // The theme's fonts, which styles and runs may name instead of a font (Word's own defaults do).
  const themeRel = relsXml ? elements(find(relsXml, "Relationships") ?? relsXml).find((r) => (r.attrs.Type ?? "").endsWith("/theme")) : undefined;
  const themeXml = themeRel ? xml(resolve(main, themeRel.attrs.Target ?? "")) : null;
  const themeFont = (kind: string) => {
    const f = themeXml && find(themeXml, kind);
    return (f && find(f, "a:latin")?.attrs.typeface) || undefined;
  };
  const theme = { major: themeFont("a:majorFont"), minor: themeFont("a:minorFont") };
  const stylesXml = xml(resolve(main, "styles.xml"));
  if (stylesXml) {
    const styles = new Map<string, XNode>();
    const root = find(stylesXml, "w:styles") ?? stylesXml;
    for (const s of elements(root)) {
      if (s.name !== "w:style") continue;
      styles.set(s.attrs["w:styleId"] ?? "", s);
      if (s.attrs["w:type"] === "paragraph" && ["1", "true", "on"].includes(s.attrs["w:default"] ?? "")) defaultStyle ??= s.attrs["w:styleId"];
    }
    const defaults = find(root, "w:rPrDefault");
    defaultSize = halfPoints((defaults && find(defaults, "w:sz"))?.attrs["w:val"]) ?? defaultSize;
    defaultFont = rFontsFamily((defaults && find(defaults, "w:rFonts"))?.attrs, theme);
    const styleFont = (id: string, seen = 0): string | undefined => {
      const s = styles.get(id);
      if (!s || seen > 10) return undefined;
      const rPr = elements(s).find((c) => c.name === "w:rPr");
      const own = rPr && rFontsFamily(elements(rPr).find((c) => c.name === "w:rFonts")?.attrs, theme);
      if (own) return own;
      const based = find(s, "w:basedOn")?.attrs["w:val"];
      return based ? styleFont(based, seen + 1) : undefined;
    };
    const styleSize = (id: string, seen = 0): number | undefined => {
      const s = styles.get(id);
      if (!s || seen > 10) return undefined;
      const rPr = elements(s).find((c) => c.name === "w:rPr");
      const own = rPr && halfPoints(elements(rPr).find((c) => c.name === "w:sz")?.attrs["w:val"]);
      if (own) return own;
      const based = find(s, "w:basedOn")?.attrs["w:val"];
      return based ? styleSize(based, seen + 1) : undefined;
    };
    for (const id of styles.keys()) {
      sizeOf.set(id, styleSize(id));
      fontOf.set(id, styleFont(id));
    }
    const level = (id: string, seen = 0): number => {
      const s = styles.get(id);
      if (!s || seen > 10) return 0;
      const name = (find(s, "w:name")?.attrs["w:val"] ?? "").toLowerCase();
      const m = /^heading\s*([1-9])$/.exec(name);
      if (m) return Math.min(6, Number(m[1]));
      if (name === "title") return 1;
      const ol = find(s, "w:outlineLvl")?.attrs["w:val"];
      if (ol !== undefined && Number(ol) < 9) return Math.min(6, Number(ol) + 1);
      const based = find(s, "w:basedOn")?.attrs["w:val"];
      return based ? level(based, seen + 1) : 0;
    };
    for (const id of styles.keys()) headingOf.set(id, level(id));
  }

  // Numbering: numId → abstract list → format per level.
  const numFormat = new Map<string, string[]>();
  const numXml = xml(resolve(main, "numbering.xml"));
  if (numXml) {
    const root = find(numXml, "w:numbering") ?? numXml;
    const abstract = new Map<string, string[]>();
    for (const a of elements(root)) {
      if (a.name !== "w:abstractNum") continue;
      const fmts: string[] = [];
      for (const l of elements(a)) if (l.name === "w:lvl") fmts[Number(l.attrs["w:ilvl"] ?? 0)] = find(l, "w:numFmt")?.attrs["w:val"] ?? "bullet";
      abstract.set(a.attrs["w:abstractNumId"] ?? "", fmts);
    }
    for (const nm of elements(root)) if (nm.name === "w:num") numFormat.set(nm.attrs["w:numId"] ?? "", abstract.get(find(nm, "w:abstractNumId")?.attrs["w:val"] ?? "") ?? []);
  }

  const runsOf = (node: XNode, out: Run[], href?: string) => {
    for (const c of elements(node)) {
      switch (c.name) {
        case "w:r": {
          const pr = find(c, "w:rPr");
          const fmt = pr
            ? { bold: on(find(pr, "w:b")), italic: on(find(pr, "w:i")), underline: !!find(pr, "w:u") && find(pr, "w:u")!.attrs["w:val"] !== "none", strike: on(find(pr, "w:strike")) || on(find(pr, "w:dstrike")), sup: find(pr, "w:vertAlign")?.attrs["w:val"] === "superscript", sub: find(pr, "w:vertAlign")?.attrs["w:val"] === "subscript", ...runColors(pr), ...runSize(pr), ...runFont(pr, theme) }
            : {};
          for (const r of elements(c)) {
            let text = "";
            if (r.name === "w:t") text = r.children.filter((x) => typeof x === "string").join("");
            else if (r.name === "w:tab" || r.name === "w:ptab") text = "\t";
            else if (r.name === "w:br" || r.name === "w:cr") text = r.attrs["w:type"] === "page" ? "" : "\n";
            else if (r.name === "w:noBreakHyphen") text = "‑";
            else if (r.name === "w:softHyphen") text = "\u00ad";
            else if (r.name === "w:sym") text = String.fromCharCode(parseInt(r.attrs["w:char"] ?? "20", 16) & 0xfff);
            else if (r.name === "w:drawing" || r.name === "w:pict" || r.name === "mc:AlternateContent") {
              const blip = find(r, "a:blip");
              const id = blip?.attrs["r:embed"] ?? find(r, "v:imagedata")?.attrs["r:id"];
              const rel = id ? rels.get(id) : undefined;
              if (rel && !rel.external) out.push({ text: "", image: { path: resolve(main, rel.target), alt: find(r, "wp:docPr")?.attrs.descr ?? find(r, "wp:docPr")?.attrs.title ?? "" } });
              continue;
            }
            if (text) out.push({ text, ...fmt, href });
          }
          break;
        }
        case "w:hyperlink": {
          const rel = c.attrs["r:id"] ? rels.get(c.attrs["r:id"]) : undefined;
          const link = rel?.external && /^(https?:|mailto:)/i.test(rel.target) ? rel.target : undefined;
          runsOf(c, out, link ?? href);
          break;
        }
        case "w:ins":
        case "w:smartTag":
        case "w:fldSimple":
        case "w:customXml":
        case "w:dir":
        case "w:bdo":
          runsOf(c, out, href);
          break;
        case "w:sdt":
          runsOf(find(c, "w:sdtContent") ?? c, out, href);
          break;
        default:
      }
    }
    return out;
  };

  const paragraph = (p: XNode): Paragraph => {
    const pr = find(p, "w:pPr");
    const style = pr && find(pr, "w:pStyle")?.attrs["w:val"];
    let heading = style ? (headingOf.get(style) ?? 0) : 0;
    const ol = pr && find(pr, "w:outlineLvl")?.attrs["w:val"];
    if (!heading && ol !== undefined && Number(ol) < 9) heading = Math.min(6, Number(ol) + 1);
    const numPr = pr && find(pr, "w:numPr");
    const numId = numPr && find(numPr, "w:numId")?.attrs["w:val"];
    let list: Paragraph["list"];
    if (numId && numId !== "0" && !heading) {
      const level = Number(find(numPr!, "w:ilvl")?.attrs["w:val"] ?? 0);
      const fmt = numFormat.get(numId)?.[level] ?? "bullet";
      if (fmt !== "none") list = { ordered: fmt !== "bullet", level: Math.min(8, level), numId };
    }
    const jc = pr && find(pr, "w:jc")?.attrs["w:val"];
    const align = jc === "center" ? "center" : jc === "right" || jc === "end" ? "right" : jc === "both" || jc === "distribute" ? "justify" : undefined;
    const runs = runsOf(p, []);
    // Text without a size or font of its own has its paragraph style's (headings keep their heading style's).
    if (!heading) {
      const size = (style ? sizeOf.get(style) : undefined) ?? (defaultStyle ? sizeOf.get(defaultStyle) : undefined) ?? defaultSize;
      const font = (style ? fontOf.get(style) : undefined) ?? (defaultStyle ? fontOf.get(defaultStyle) : undefined) ?? defaultFont;
      for (const r of runs) {
        if (r.image) continue;
        if (r.size === undefined) r.size = size;
        if (r.font === undefined && font) r.font = font;
      }
    }
    return { type: "p", heading, list, align, runs };
  };

  const blocksOf = (node: XNode, out: Block[] = []): Block[] => {
    for (const c of elements(node)) {
      if (c.name === "w:p") out.push(paragraph(c));
      else if (c.name === "w:tbl") {
        const rows: Table["rows"] = [];
        for (const tr of elements(c)) {
          if (tr.name !== "w:tr") continue;
          const cells: Table["rows"][number]["cells"] = [];
          for (const tc of elements(tr)) {
            if (tc.name !== "w:tc") continue;
            const span = Number(find(tc, "w:gridSpan")?.attrs["w:val"] ?? 1) || 1;
            cells.push({ blocks: blocksOf(tc), span });
          }
          rows.push({ cells });
        }
        out.push({ type: "table", rows });
      } else if (c.name === "w:sdt") blocksOf(find(c, "w:sdtContent") ?? c, out);
      else if (c.name === "w:customXml" || c.name === "w:ins") blocksOf(c, out);
    }
    return out;
  };

  const coreXml = xml("docProps/core.xml");
  const title = coreXml ? (find(coreXml, "dc:title")?.children.join("") ?? "").trim() : "";
  const media = entries
    .filter((e) => !e.dir && /^word\/media\//i.test(e.path))
    .map((e) => ({ path: e.path, name: e.path.split("/").pop()!, size: e.size, mime: mimeOf(e.path) }));
  const blocks = blocksOf(body);
  const size = liftBodySize(blocks);
  const font = liftBody(blocks, "font");
  return { title, blocks, media, read, ...(size ? { size } : {}), ...(font ? { font } : {}) };
}

/* ---------- plain text ---------- */

const runText = (runs: Run[]) => runs.map((r) => r.text).join("");

export interface TextOptions {
  /** "• " and "1. " in front of list items. */
  listMarkers: boolean;
}

export function docxToText(doc: DocxDocument, o: TextOptions = { listMarkers: true }): string {
  const lines: string[] = [];
  const counters = new Map<string, number[]>();
  const walk = (blocks: Block[], inTable = false) => {
    for (const b of blocks) {
      if (b.type === "p") {
        let prefix = "";
        if (b.list && o.listMarkers) {
          const c = counters.get(b.list.numId) ?? [];
          c[b.list.level] = (c[b.list.level] ?? 0) + 1;
          c.length = b.list.level + 1;
          counters.set(b.list.numId, c);
          prefix = "  ".repeat(b.list.level) + (b.list.ordered ? `${c[b.list.level]}. ` : "• ");
        }
        lines.push(prefix + runText(b.runs));
      } else {
        for (const row of b.rows) lines.push(row.cells.map((cell) => cell.blocks.map((x) => (x.type === "p" ? runText(x.runs) : "")).join(" ").replace(/[\t\n]+/g, " ").trim()).join("\t"));
        if (!inTable) lines.push("");
      }
    }
  };
  walk(doc.blocks);
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

/* ---------- HTML ---------- */

export interface HtmlOptions {
  /** Embed images as data URIs (one self-contained file); otherwise they are left out. */
  images: boolean;
  lang?: string;
}

const BROWSER_IMAGES = new Set(["image/png", "image/jpeg", "image/gif", "image/bmp", "image/webp", "image/svg+xml"]);

function base64(b: Uint8Array) {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

export function docxToHtml(doc: DocxDocument, o: HtmlOptions): string {
  const imageCache = new Map<string, string | null>();
  const imageSrc = (path: string) => {
    if (!imageCache.has(path)) {
      const mime = mimeOf(path);
      // SVG could carry scripts; only raster formats browsers display are embedded.
      const bytes = BROWSER_IMAGES.has(mime) && mime !== "image/svg+xml" ? doc.read(path) : null;
      imageCache.set(path, bytes ? `data:${mime};base64,${base64(bytes)}` : null);
    }
    return imageCache.get(path)!;
  };
  const inline = (runs: Run[]) => {
    let html = "";
    for (const r of runs) {
      if (r.image) {
        const src = o.images ? imageSrc(r.image.path) : null;
        if (src) html += `<img src="${src}" alt="${escapeHtml(r.image.alt)}">`;
        continue;
      }
      let t = escapeHtml(r.text).replace(/\n/g, "<br>").replace(/\t/g, "&emsp;");
      if (r.sup) t = `<sup>${t}</sup>`;
      if (r.sub) t = `<sub>${t}</sub>`;
      if (r.strike) t = `<s>${t}</s>`;
      if (r.underline && !r.href) t = `<u>${t}</u>`;
      if (r.italic) t = `<em>${t}</em>`;
      if (r.bold) t = `<strong>${t}</strong>`;
      // Sizes are left out: the page is for the web, to be styled there.
      if (r.color || r.highlight) t = `<span style="${[r.color && `color: #${r.color}`, r.highlight && `background-color: #${r.highlight}`].filter(Boolean).join("; ")}">${t}</span>`;
      if (r.href) t = `<a href="${escapeHtml(r.href)}">${t}</a>`;
      html += t;
    }
    // Merge adjacent identical tags left by run boundaries.
    return html.replace(/<\/(strong|em|u|s|sup|sub)><\1>/g, "");
  };
  const out: string[] = [];
  const render = (blocks: Block[]) => {
    // Open lists, innermost last. A deeper item nests inside the current <li>.
    const open: { ordered: boolean; level: number }[] = [];
    // A whole list (with its nested lists) is built on one line.
    const emit = (html: string) => {
      if (open.length) out[out.length - 1] += html;
      else out.push(html);
    };
    const close = () => {
      const o = open[open.length - 1]!;
      out[out.length - 1] += o.ordered ? "</li></ol>" : "</li></ul>";
      open.pop();
    };
    const closeTo = (level: number) => {
      while (open.length && open[open.length - 1]!.level >= level) close();
    };
    for (const b of blocks) {
      if (b.type === "p" && b.list) {
        const { ordered, level } = b.list;
        while (open.length && open[open.length - 1]!.level > level) close();
        const last = open[open.length - 1];
        if (last && last.level === level && last.ordered === ordered) emit("</li><li>");
        else {
          if (last && last.level === level) close();
          emit(ordered ? "<ol><li>" : "<ul><li>");
          open.push({ ordered, level });
        }
        emit(inline(b.runs));
        continue;
      }
      closeTo(0);
      if (b.type === "p") {
        const content = inline(b.runs);
        const style = b.align ? ` style="text-align:${b.align}"` : "";
        if (b.heading) out.push(`<h${b.heading}${style}>${content}</h${b.heading}>`);
        else out.push(content.trim() ? `<p${style}>${content}</p>` : "");
      } else {
        out.push("<table>");
        for (const row of b.rows) {
          out.push("<tr>");
          for (const cell of row.cells) {
            out.push(`<td${cell.span > 1 ? ` colspan="${cell.span}"` : ""}>`);
            render(cell.blocks);
            out.push("</td>");
          }
          out.push("</tr>");
        }
        out.push("</table>");
      }
    }
    closeTo(0);
  };
  render(doc.blocks);
  const firstHeading = doc.blocks.find((b): b is Paragraph => b.type === "p" && b.heading > 0);
  const title = doc.title || (firstHeading ? runText(firstHeading.runs) : "") || "Document";
  return `<!DOCTYPE html>
<html${o.lang ? ` lang="${escapeHtml(o.lang)}"` : ""}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;line-height:1.6;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#1f2937}
img{max-width:100%;height:auto}table{border-collapse:collapse;margin:1rem 0}td{border:1px solid #d1d5db;padding:.35rem .6rem;vertical-align:top}td p{margin:0}
</style>
</head>
<body>
${out.filter(Boolean).join("\n")}
</body>
</html>
`;
}

/** Statistics for the page: paragraphs, words, tables and images. */
export function docxStats(doc: DocxDocument) {
  let paragraphs = 0;
  let tables = 0;
  let images = 0;
  let text = "";
  const walk = (blocks: Block[]) => {
    for (const b of blocks) {
      if (b.type === "p") {
        if (b.runs.some((r) => r.text.trim())) paragraphs++;
        images += b.runs.filter((r) => r.image).length;
        text += `${runText(b.runs)} `;
      } else {
        tables++;
        for (const row of b.rows) for (const cell of row.cells) walk(cell.blocks);
      }
    }
  };
  walk(doc.blocks);
  return { paragraphs, tables, images, words: (text.match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu) ?? []).length };
}

