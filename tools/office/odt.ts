/**
 * Read and write OpenDocument text (ODT, ISO/IEC 26300) through the same
 * document model as the DOCX reader and writer: headings, paragraphs with
 * alignment, run formatting, links, nested bulleted and numbered lists,
 * tables with column spans and embedded images. Own code; fflate and the
 * project's ZIP reader handle the package.
 */
import { zipSync } from "fflate";
import { ToolError } from "@/lib/validation/errors";
import { extractEntry, listZip, type ZipEntry } from "@/tools/archive/zip-reader";
import { imageInfo } from "./docx-writer";
import { mimeOf, sameFormat, type Block, type DocxDocument, type DocxMedia, type Paragraph, type Run, type Table } from "./docx";
import { cssColor } from "./text-color";
import { tidyFont } from "./text-font";
import { lengthPt, liftBody, liftBodySize } from "./text-size";
import { elements, find, parseXml, textOf, type XNode } from "./xml";

const utf8 = new TextDecoder();
const ODT_MIME = "application/vnd.oasis.opendocument.text";
type Format = Omit<Run, "text" | "image">;

interface StyleInfo {
  parent?: string;
  fmt: Format;
  align?: Paragraph["align"];
  listStyle?: string;
}

/** A style's text properties; `faces` gives the family of each declared font face. */
function textProps(n: XNode | undefined, faces?: Map<string, string>): Format {
  const f: Format = {};
  if (!n) return f;
  const a = n.attrs;
  if (a["fo:font-weight"] && /^(bold|[6-9]00)$/.test(a["fo:font-weight"])) f.bold = true;
  if (a["fo:font-style"] === "italic" || a["fo:font-style"] === "oblique") f.italic = true;
  if (a["style:text-underline-style"] && a["style:text-underline-style"] !== "none") f.underline = true;
  if (a["style:text-line-through-style"] && a["style:text-line-through-style"] !== "none") f.strike = true;
  const pos = a["style:text-position"] ?? "";
  if (/^super|^\d*\.?\d+%/.test(pos) && !pos.startsWith("0%") && !pos.startsWith("0 ")) f.sup = true;
  else if (/^sub|^-/.test(pos)) f.sub = true;
  const faceName = a["style:font-name"];
  const family = tidyFont(faceName !== undefined ? (faces?.get(faceName) ?? faceName) : a["fo:font-family"]);
  const font = `${faceName ?? a["fo:font-family"] ?? ""} ${family ?? ""}`.toLowerCase();
  if (/courier|mono|consolas|menlo/.test(font)) f.mono = true;
  else if (family) f.font = family;
  // A font colour that follows the background (style:use-window-font-color) is the automatic one.
  const color = a["style:use-window-font-color"] === "true" ? null : cssColor(a["fo:color"]);
  if (color) f.color = color;
  const highlight = cssColor(a["fo:background-color"]);
  if (highlight) f.highlight = highlight;
  // Sizes in points or other absolute lengths; percentages of the parent style's size aren't read.
  const size = lengthPt(a["fo:font-size"]);
  if (size) f.size = size;
  return f;
}

function alignOf(n: XNode | undefined): Paragraph["align"] {
  const a = n?.attrs["fo:text-align"];
  return a === "center" ? "center" : a === "end" || a === "right" ? "right" : a === "justify" ? "justify" : undefined;
}

export function readOdt(data: Uint8Array): DocxDocument {
  let entries: ZipEntry[];
  try {
    entries = listZip(data, { maxEntries: 20_000 }).entries;
  } catch {
    throw new ToolError("wrong_format");
  }
  const byName = new Map(entries.map((e) => [e.path, e]));
  const read = (path: string) => {
    const e = byName.get(path.replace(/^\.\//, ""));
    if (!e || e.dir) return null;
    if (e.encrypted) throw new ToolError("encrypted");
    return extractEntry(data, e);
  };
  const manifest = read("META-INF/manifest.xml");
  if (manifest && /encryption-data/.test(utf8.decode(manifest))) throw new ToolError("encrypted");
  const mime = read("mimetype");
  if (mime && !utf8.decode(mime).trim().startsWith(ODT_MIME)) throw new ToolError("wrong_format");
  const contentBytes = read("content.xml");
  const content = contentBytes ? parseXml(utf8.decode(contentBytes)) : null;
  const officeText = content && find(content, "office:text");
  if (!officeText) throw new ToolError("wrong_format");
  const stylesBytes = read("styles.xml");
  const stylesDoc = stylesBytes ? parseXml(utf8.decode(stylesBytes)) : null;

  // Font faces: the family each declared face stands for.
  const faces = new Map<string, string>();
  for (const root of [stylesDoc, content]) {
    const decls = root && find(root, "office:font-face-decls");
    for (const f of decls ? elements(decls) : []) if (f.name === "style:font-face" && f.attrs["style:name"]) faces.set(f.attrs["style:name"], f.attrs["svg:font-family"] ?? f.attrs["style:name"]);
  }

  // Paragraph/text styles and list styles from styles.xml and content.xml.
  const styles = new Map<string, StyleInfo>();
  const listKinds = new Map<string, Map<number, boolean>>();
  const collect = (root: XNode | null) => {
    if (!root) return;
    for (const group of ["office:styles", "office:automatic-styles"]) {
      const g = find(root, group);
      if (!g) continue;
      for (const s of elements(g)) {
        if (s.name === "style:style") {
          styles.set(s.attrs["style:name"] ?? "", {
            parent: s.attrs["style:parent-style-name"],
            fmt: textProps(find(s, "style:text-properties"), faces),
            align: alignOf(find(s, "style:paragraph-properties")),
            listStyle: s.attrs["style:list-style-name"],
          });
        } else if (s.name === "text:list-style") {
          const levels = new Map<number, boolean>();
          for (const l of elements(s)) levels.set(Number(l.attrs["text:level"] ?? "1"), l.name === "text:list-level-style-number");
          listKinds.set(s.attrs["style:name"] ?? "", levels);
        }
      }
    }
  };
  collect(stylesDoc);
  collect(content);
  // The size of text in paragraphs whose styles give none (12 points when the file says nothing, as in LibreOffice).
  const defaults = stylesDoc && elements(find(stylesDoc, "office:styles") ?? stylesDoc).find((s) => s.name === "style:default-style" && s.attrs["style:family"] === "paragraph");
  const defaultProps = defaults ? find(defaults, "style:text-properties") : undefined;
  const defaultSize = lengthPt(defaultProps?.attrs["fo:font-size"]) ?? 12;
  const defaultFont = textProps(defaultProps, faces).font;
  const resolved = new Map<string, StyleInfo>();
  const style = (name: string | undefined, depth = 0): StyleInfo => {
    if (!name || depth > 20) return { fmt: {} };
    const hit = resolved.get(name);
    if (hit) return hit;
    const s = styles.get(name);
    if (!s) return { fmt: {} };
    const p = style(s.parent, depth + 1);
    const r: StyleInfo = { fmt: { ...p.fmt, ...s.fmt }, align: s.align ?? p.align, listStyle: s.listStyle ?? p.listStyle };
    resolved.set(name, r);
    return r;
  };

  const media = new Map<string, DocxMedia>();
  let listCounter = 0;

  const convert = (container: XNode, listCtx?: { style?: string; level: number; numId: string }): Block[] => {
    const blocks: Block[] = [];
    const paragraph = (n: XNode, heading: number, list?: Paragraph["list"]) => {
      const st = style(n.attrs["text:style-name"]);
      const p: Paragraph = { type: "p", heading, runs: [] };
      if (list) p.list = list;
      if (st.align) p.align = st.align;
      const after: Block[] = [];
      const push = (text: string, f: Format) => {
        if (!text) return;
        const last = p.runs[p.runs.length - 1];
        if (last && sameFormat(last, f)) last.text += text;
        else p.runs.push({ text, ...f });
      };
      const inline = (x: XNode | string, f: Format) => {
        if (typeof x === "string") {
          // ODF collapses white space in paragraphs; text:s, text:tab and text:line-break carry it.
          push(x.replace(/[ \t\r\n]+/g, " "), f);
          return;
        }
        switch (x.name) {
          case "text:s":
            push(" ".repeat(Math.min(1000, Math.max(1, Number(x.attrs["text:c"] ?? "1") || 1))), f);
            return;
          case "text:tab":
            push("\t", f);
            return;
          case "text:line-break":
            push("\n", f);
            return;
          case "text:span": {
            const g = { ...f, ...style(x.attrs["text:style-name"]).fmt };
            for (const c of x.children) inline(c, g);
            return;
          }
          case "text:a": {
            const href = (x.attrs["xlink:href"] ?? "").trim();
            const g: Format = /^(https?:|mailto:)/i.test(href) ? { ...f, href } : f;
            for (const c of x.children) inline(c, g);
            return;
          }
          case "text:note": {
            const cite = find(x, "text:note-citation");
            if (cite) push(textOf(cite), { ...f, sup: true });
            return;
          }
          case "draw:frame": {
            // Only a direct child: a caption frame holds its image inside a nested text box.
            const img = elements(x).find((c) => c.name === "draw:image");
            const href = img?.attrs["xlink:href"] ?? "";
            if (img && href && !/^[a-z]+:/i.test(href)) {
              const path = href.replace(/^\.\//, "");
              const bytes = read(path);
              if (bytes) {
                if (!media.has(path)) media.set(path, { path, name: path.split("/").pop()!, size: bytes.length, mime: mimeOf(path) });
                const title = elements(x).find((c) => c.name === "svg:title") ?? elements(x).find((c) => c.name === "svg:desc");
                const alt = title ? textOf(title).trim() : "";
                p.runs.push({ text: "", image: { path, alt } });
              }
              return;
            }
            const box = elements(x).find((c) => c.name === "draw:text-box");
            if (box) after.push(...convert(box));
            return;
          }
          case "office:annotation":
          case "office:annotation-end":
          case "text:tracked-changes":
          case "text:soft-page-break":
          case "text:bookmark":
          case "text:bookmark-start":
          case "text:bookmark-end":
          case "text:reference-mark":
          case "text:reference-mark-start":
          case "text:reference-mark-end":
          case "text:change":
          case "text:change-start":
          case "text:change-end":
          case "draw:custom-shape":
            return;
          default:
            for (const c of x.children) inline(c, f);
        }
      };
      const base = heading ? {} : st.fmt;
      for (const c of n.children) inline(c, base);
      // Trim the collapsed spaces at the edges (explicit text:s spaces count as content).
      const first = p.runs[0];
      if (first && !first.image && n.children[0] !== undefined && typeof n.children[0] === "string") first.text = first.text.replace(/^ /, "");
      const lastChild = n.children[n.children.length - 1];
      const last = p.runs[p.runs.length - 1];
      if (last && !last.image && typeof lastChild === "string") last.text = last.text.replace(/ $/, "");
      p.runs = p.runs.filter((r) => r.image || r.text);
      if (p.runs.length || list) blocks.push(p);
      blocks.push(...after);
    };

    for (const n of elements(container)) {
      switch (n.name) {
        case "text:h":
          paragraph(n, Math.min(6, Math.max(1, Number(n.attrs["text:outline-level"] ?? "1") || 1)));
          break;
        case "text:p":
          paragraph(n, 0, listCtx ? { ordered: listKinds.get(listCtx.style ?? "")?.get(listCtx.level + 1) ?? false, level: listCtx.level, numId: listCtx.numId } : undefined);
          break;
        case "text:list": {
          const own = n.attrs["text:style-name"];
          const level = listCtx ? listCtx.level + 1 : 0;
          const ctx = { style: own ?? listCtx?.style, level, numId: listCtx && !own ? listCtx.numId : `odt${++listCounter}` };
          for (const item of elements(n)) {
            if (item.name !== "text:list-item" && item.name !== "text:list-header") continue;
            // The first paragraph is the item; later paragraphs continue it without a marker.
            let firstDone = false;
            for (const c of elements(item)) {
              if (c.name === "text:list") blocks.push(...convert({ name: "x", attrs: {}, children: [c] }, ctx));
              else if (c.name === "text:p" || c.name === "text:h") {
                if (!firstDone && item.name === "text:list-item") {
                  // A paragraph style may name the list style instead of the list.
                  const st = ctx.style ?? style(c.attrs["text:style-name"]).listStyle;
                  blocks.push(...convert({ name: "x", attrs: {}, children: [{ ...c, name: "text:p" }] }, { ...ctx, style: st }));
                  firstDone = true;
                } else blocks.push(...convert({ name: "x", attrs: {}, children: [c] }));
              } else blocks.push(...convert({ name: "x", attrs: {}, children: [c] }, ctx));
            }
          }
          break;
        }
        case "table:table": {
          const table: Table = { type: "table", rows: [] };
          const rows: XNode[] = [];
          const gather = (x: XNode) => {
            for (const c of elements(x)) {
              if (c.name === "table:table-row") {
                const rep = Math.min(100, Math.max(1, Number(c.attrs["table:number-rows-repeated"] ?? "1") || 1));
                for (let i = 0; i < rep; i++) rows.push(c);
              } else if (c.name === "table:table-header-rows" || c.name === "table:table-rows" || c.name === "table:table-row-group") gather(c);
            }
          };
          gather(n);
          for (const r of rows) {
            const cells: Table["rows"][number]["cells"] = [];
            for (const c of elements(r)) {
              if (c.name !== "table:table-cell") continue;
              const rep = Math.min(100, Math.max(1, Number(c.attrs["table:number-columns-repeated"] ?? "1") || 1));
              const span = Math.max(1, Math.min(63, Number(c.attrs["table:number-columns-spanned"] ?? "1") || 1));
              for (let i = 0; i < rep; i++) cells.push({ blocks: convert(c), span });
            }
            // Drop trailing empty repeated cells that only fill the sheet width.
            while (cells.length > 1 && cells[cells.length - 1]!.blocks.length === 0) cells.pop();
            if (cells.length) table.rows.push({ cells });
          }
          while (table.rows.length && table.rows[table.rows.length - 1]!.cells.every((c) => c.blocks.length === 0)) table.rows.pop();
          if (table.rows.length) blocks.push(table);
          break;
        }
        case "text:table-of-content-source":
        case "text:alphabetical-index-source":
        case "text:sequence-decls":
        case "text:variable-decls":
        case "text:user-field-decls":
        case "office:forms":
        case "text:tracked-changes":
        case "office:annotation":
          break;
        default:
          // Sections, indexes and other containers.
          blocks.push(...convert(n, listCtx));
      }
    }
    return blocks;
  };

  const blocks = convert(officeText);
  const size = liftBodySize(blocks, defaultSize);
  const font = liftBody(blocks, "font", defaultFont);
  const metaBytes = read("meta.xml");
  const meta = metaBytes ? parseXml(utf8.decode(metaBytes)) : null;
  let title = meta ? textOf(find(meta, "dc:title") ?? { name: "", attrs: {}, children: [] }).trim() : "";
  if (!title) {
    const h = blocks.find((b): b is Paragraph => b.type === "p" && b.heading > 0);
    title = h ? h.runs.map((r) => r.text).join("").trim() : "";
  }
  return { title, blocks, media: [...media.values()], read, ...(size ? { size } : {}), ...(font ? { font } : {}) };
}

// ---------------------------------------------------------------- writer

export interface WriteOdtOptions {
  font: string;
  size: number;
  title?: string;
  /** BCP 47 language, e.g. "tr-TR". */
  lang?: string;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "");
/** Text width of A4 with 2 cm margins. */
const MAX_WIDTH_CM = 17;

/** Encode text for ODF: runs of spaces, tabs and line breaks need elements. */
export function odfText(s: string) {
  let out = "";
  const parts = clean(s).split(/(\t|\n| {2,})/);
  parts.forEach((part, i) => {
    if (part === "\t") out += "<text:tab/>";
    else if (part === "\n") out += "<text:line-break/>";
    else if (/^ {2,}$/.test(part)) out += `<text:s text:c="${part.length}"/>`;
    else if (part) {
      let t = esc(part);
      // A leading space (at the start of a run after a break) would be collapsed.
      if (t.startsWith(" ") && (i === 0 || parts[i - 1] === "\n" || parts[i - 1] === "\t")) t = `<text:s/>${t.slice(1)}`;
      out += t;
    }
  });
  return out;
}

export function writeOdt(blocks: Block[], media: Map<string, Uint8Array>, o: WriteOdtOptions): Uint8Array {
  const textStyles = new Map<string, string>();
  const usedFonts = new Set<string>();
  const paraStyles = new Map<string, string>();
  const pictures = new Map<string, { name: string; w: number; h: number; mime: string } | null>();
  const files: Record<string, Uint8Array> = {};
  let tableN = 0;
  let frameN = 0;

  const textStyle = (r: Format) => {
    const props =
      (r.bold ? ' fo:font-weight="bold" style:font-weight-asian="bold" style:font-weight-complex="bold"' : "") +
      (r.italic ? ' fo:font-style="italic" style:font-style-asian="italic" style:font-style-complex="italic"' : "") +
      (r.underline && !r.href ? ' style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"' : "") +
      (r.strike ? ' style:text-line-through-style="solid"' : "") +
      (r.sup ? ' style:text-position="super 58%"' : r.sub ? ' style:text-position="sub 58%"' : "") +
      (r.mono ? ' style:font-name="Courier New"' : r.font ? ` style:font-name="${esc(r.font)}"` : "") +
      (r.color ? ` fo:color="#${r.color.toLowerCase()}"` : "") +
      (r.highlight ? ` fo:background-color="#${r.highlight.toLowerCase()}"` : "") +
      (r.size ? ` fo:font-size="${r.size}pt" style:font-size-asian="${r.size}pt" style:font-size-complex="${r.size}pt"` : "");
    if (!props) return "";
    if (r.font && !r.mono) usedFonts.add(r.font);
    let name = textStyles.get(props);
    if (!name) {
      name = `T${textStyles.size + 1}`;
      textStyles.set(props, name);
    }
    return name;
  };
  const paraStyle = (parent: string, align: Paragraph["align"]) => {
    if (!align) return parent;
    const key = `${parent}|${align}`;
    let name = paraStyles.get(key);
    if (!name) {
      name = `P${paraStyles.size + 1}`;
      paraStyles.set(key, name);
    }
    return name;
  };
  const picture = (path: string) => {
    if (!pictures.has(path)) {
      const bytes = media.get(path);
      const info = bytes ? imageInfo(bytes) : null;
      if (!bytes || !info) pictures.set(path, null);
      else {
        const name = `Pictures/image${pictures.size + 1}.${info.ext}`;
        files[name] = bytes;
        let w = (info.width * 2.54) / 96;
        let h = (info.height * 2.54) / 96;
        if (w > MAX_WIDTH_CM) {
          h = (h * MAX_WIDTH_CM) / w;
          w = MAX_WIDTH_CM;
        }
        pictures.set(path, { name, w, h, mime: info.mime });
      }
    }
    return pictures.get(path)!;
  };

  const runs = (list: Run[]) => {
    let out = "";
    let i = 0;
    const one = (r: Run) => {
      if (r.image) {
        const pic = picture(r.image.path);
        if (!pic) return "";
        frameN++;
        const alt = clean(r.image.alt).trim();
        return `<draw:frame draw:style-name="fr1" draw:name="Image${frameN}" text:anchor-type="as-char" svg:width="${pic.w.toFixed(3)}cm" svg:height="${pic.h.toFixed(3)}cm" draw:z-index="0"><draw:image xlink:href="${pic.name}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad" draw:mime-type="${pic.mime}"/>${alt ? `<svg:title>${esc(alt)}</svg:title>` : ""}</draw:frame>`;
      }
      const t = odfText(r.text);
      if (!t) return "";
      const s = textStyle(r);
      return s ? `<text:span text:style-name="${s}">${t}</text:span>` : t;
    };
    while (i < list.length) {
      const href = list[i]!.href;
      if (href) {
        let inner = "";
        while (i < list.length && list[i]!.href === href) inner += one(list[i++]!);
        out += `<text:a xlink:type="simple" xlink:href="${esc(href)}" text:style-name="Internet_20_link" text:visited-style-name="Visited_20_Internet_20_Link">${inner}</text:a>`;
      } else out += one(list[i++]!);
    }
    return out;
  };

  const paragraph = (p: Paragraph, inTable = false) => {
    if (p.heading) {
      const lvl = Math.min(6, p.heading);
      return `<text:h text:style-name="${paraStyle(`Heading_20_${lvl}`, p.align)}" text:outline-level="${lvl}">${runs(p.runs)}</text:h>`;
    }
    const parent = p.code ? "Preformatted_20_Text" : p.quote ? "Quotations" : inTable ? "Table_20_Contents" : p.list ? "List_20_Paragraph" : "Standard";
    return `<text:p text:style-name="${paraStyle(parent, p.align)}">${runs(p.runs)}</text:p>`;
  };

  /** Nested lists from a flat run of list paragraphs (level 0 = outermost). */
  const list = (items: Paragraph[], start: number, level: number): [string, number] => {
    const first = items[start]!;
    let out = `<text:list text:style-name="${first.list!.ordered ? "LN" : "LB"}">`;
    let i = start;
    while (i < items.length && items[i]!.list!.level >= level) {
      const cur = items[i]!;
      if (cur.list!.level === level) {
        // A new list with the same level but another numId ends this one.
        if (i > start && cur.list!.numId !== first.list!.numId && level === 0) break;
        out += `<text:list-item>${paragraph(cur)}`;
        i++;
      } else out += "<text:list-item>";
      if (i < items.length && items[i]!.list!.level > level) {
        const [inner, next] = list(items, i, level + 1);
        out += inner;
        i = next;
      }
      out += "</text:list-item>";
    }
    return [`${out}</text:list>`, i];
  };

  const blocksXml = (bs: Block[], inTable = false): string => {
    let out = "";
    let i = 0;
    while (i < bs.length) {
      const b = bs[i]!;
      if (b.type === "p" && b.list && !inTable) {
        const items: Paragraph[] = [];
        while (i < bs.length && bs[i]!.type === "p" && (bs[i] as Paragraph).list) items.push(bs[i++] as Paragraph);
        // Normalise levels so the first item starts at 0.
        const min = Math.min(...items.map((p) => p.list!.level));
        const norm = items.map((p) => ({ ...p, list: { ...p.list!, level: p.list!.level - min } }));
        let k = 0;
        while (k < norm.length) {
          const [xml, next] = list(norm, k, 0);
          out += xml;
          k = next > k ? next : k + 1;
        }
        continue;
      }
      if (b.type === "p") out += paragraph(b, inTable);
      else {
        const cols = b.rows.reduce((w, r) => Math.max(w, r.cells.reduce((s, c) => s + Math.max(1, c.span), 0)), 0);
        if (cols) {
          tableN++;
          out += `<table:table table:name="Table${tableN}" table:style-name="Tbl"><table:table-column table:style-name="TblCol" table:number-columns-repeated="${cols}"/>`;
          for (const r of b.rows) {
            out += "<table:table-row>";
            let used = 0;
            for (const c of r.cells) {
              const span = Math.max(1, Math.min(c.span, cols - used));
              if (span <= 0) break;
              const inner = blocksXml(c.blocks, true);
              out += `<table:table-cell table:style-name="TblCell" office:value-type="string"${span > 1 ? ` table:number-columns-spanned="${span}"` : ""}>${inner || '<text:p text:style-name="Table_20_Contents"/>'}</table:table-cell>`;
              out += "<table:covered-table-cell/>".repeat(span - 1);
              used += span;
            }
            for (; used < cols; used++) out += '<table:table-cell table:style-name="TblCell" office:value-type="string"><text:p text:style-name="Table_20_Contents"/></table:table-cell>';
            out += "</table:table-row>";
          }
          out += "</table:table>";
        }
      }
      i++;
    }
    return out;
  };

  const body = blocksXml(blocks) || '<text:p text:style-name="Standard"/>';
  const [language, country] = (o.lang ?? "en-US").split("-");
  const lang = ` fo:language="${esc(language ?? "en")}"${country ? ` fo:country="${esc(country)}"` : ""}`;
  const font = esc(o.font);
  const NS =
    'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" office:version="1.3"';
  const fonts = `<office:font-face-decls><style:font-face style:name="${font}" svg:font-family="'${font}'"/><style:font-face style:name="Courier New" svg:font-family="'Courier New'" style:font-family-generic="modern" style:font-pitch="fixed"/>${[...usedFonts]
    .filter((f) => f !== o.font && f !== "Courier New")
    .map((f) => `<style:font-face style:name="${esc(f)}" svg:font-family="'${esc(f)}'"/>`)
    .join("")}</office:font-face-decls>`;
  const listLevels = (ordered: boolean) =>
    Array.from({ length: 10 }, (_, l) => {
      const props = `<style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="listtab" text:list-tab-stop-position="${(0.635 * (l + 2)).toFixed(3)}cm" fo:text-indent="-0.635cm" fo:margin-left="${(0.635 * (l + 2)).toFixed(3)}cm"/></style:list-level-properties>`;
      return ordered
        ? `<text:list-level-style-number text:level="${l + 1}" style:num-suffix="." style:num-format="${["1", "a", "i"][l % 3]}">${props}</text:list-level-style-number>`
        : `<text:list-level-style-bullet text:level="${l + 1}" text:bullet-char="${["•", "◦", "▪"][l % 3]}">${props}</text:list-level-style-bullet>`;
    }).join("");
  const automatic =
    [...textStyles].map(([props, name]) => `<style:style style:name="${name}" style:family="text"><style:text-properties${props}/></style:style>`).join("") +
    [...paraStyles].map(([key, name]) => {
      const [parent, align] = key.split("|");
      return `<style:style style:name="${name}" style:family="paragraph" style:parent-style-name="${parent}"><style:paragraph-properties fo:text-align="${align === "right" ? "end" : align}"/></style:style>`;
    }).join("") +
    '<style:style style:name="Tbl" style:family="table"><style:table-properties style:width="17cm" table:align="margins" fo:margin-bottom="0.21cm"/></style:style><style:style style:name="TblCol" style:family="table-column"/><style:style style:name="TblCell" style:family="table-cell"><style:table-cell-properties fo:padding="0.097cm" fo:border="0.5pt solid #a6a6a6"/></style:style>' +
    '<style:style style:name="fr1" style:family="graphic" style:parent-style-name="Graphics"><style:graphic-properties style:vertical-pos="top" style:vertical-rel="baseline"/></style:style>' +
    `<text:list-style style:name="LB">${listLevels(false)}</text:list-style><text:list-style style:name="LN">${listLevels(true)}</text:list-style>`;
  const content = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content ${NS}>${fonts}<office:automatic-styles>${automatic}</office:automatic-styles><office:body><office:text>${body}</office:text></office:body></office:document-content>`;
  const half = (n: number) => `${n}pt`;
  const HEADING_PT = [20, 16, 14, 13, 12, o.size];
  const styles = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-styles ${NS}>${fonts}<office:styles><style:default-style style:family="paragraph"><style:paragraph-properties fo:margin-top="0cm" fo:margin-bottom="0.282cm" fo:line-height="108%"/><style:text-properties style:font-name="${font}" fo:font-size="${half(o.size)}" style:font-name-asian="${font}" style:font-size-asian="${half(o.size)}" style:font-name-complex="${font}" style:font-size-complex="${half(o.size)}"${lang}/></style:default-style><style:style style:name="Standard" style:family="paragraph" style:class="text"/><style:style style:name="Heading" style:family="paragraph" style:parent-style-name="Standard" style:next-style-name="Standard" style:class="text"><style:paragraph-properties fo:margin-top="0.423cm" fo:margin-bottom="0.212cm" fo:keep-with-next="always"/><style:text-properties fo:font-weight="bold" style:font-weight-asian="bold" style:font-weight-complex="bold"/></style:style>${HEADING_PT.map(
    (pt, i) =>
      `<style:style style:name="Heading_20_${i + 1}" style:display-name="Heading ${i + 1}" style:family="paragraph" style:parent-style-name="Heading" style:next-style-name="Standard" style:default-outline-level="${i + 1}" style:class="text"><style:text-properties fo:font-size="${pt}pt" style:font-size-asian="${pt}pt" style:font-size-complex="${pt}pt"${i >= 4 ? ' fo:font-style="italic"' : ""}/></style:style>`,
  ).join(
    "",
  )}<style:style style:name="List_20_Paragraph" style:display-name="List Paragraph" style:family="paragraph" style:parent-style-name="Standard" style:class="list"/><style:style style:name="Quotations" style:family="paragraph" style:parent-style-name="Standard" style:class="html"><style:paragraph-properties fo:margin-left="1cm" fo:margin-right="1cm"/><style:text-properties fo:font-style="italic" fo:color="#404040"/></style:style><style:style style:name="Preformatted_20_Text" style:display-name="Preformatted Text" style:family="paragraph" style:parent-style-name="Standard" style:class="html"><style:paragraph-properties fo:margin-top="0cm" fo:margin-bottom="0cm"/><style:text-properties style:font-name="Courier New" fo:font-size="10pt"/></style:style><style:style style:name="Table_20_Contents" style:display-name="Table Contents" style:family="paragraph" style:parent-style-name="Standard" style:class="extra"><style:paragraph-properties fo:margin-bottom="0cm"/></style:style><style:style style:name="Internet_20_link" style:display-name="Internet link" style:family="text"><style:text-properties fo:color="#0563c1" style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"/></style:style><style:style style:name="Visited_20_Internet_20_Link" style:display-name="Visited Internet Link" style:family="text"><style:text-properties fo:color="#954f72" style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"/></style:style><style:style style:name="Graphics" style:family="graphic"><style:graphic-properties text:anchor-type="as-char" svg:y="0cm" style:wrap="none" style:vertical-pos="top" style:vertical-rel="baseline"/></style:style></office:styles><office:automatic-styles><style:page-layout style:name="pm1"><style:page-layout-properties fo:page-width="21cm" fo:page-height="29.7cm" style:print-orientation="portrait" fo:margin-top="2cm" fo:margin-bottom="2cm" fo:margin-left="2cm" fo:margin-right="2cm"/></style:page-layout></office:automatic-styles><office:master-styles><style:master-page style:name="Standard" style:page-layout-name="pm1"/></office:master-styles></office:document-styles>`;
  const meta = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-meta ${NS}><office:meta><meta:generator>Tulyra</meta:generator>${o.title ? `<dc:title>${esc(clean(o.title))}</dc:title>` : ""}</office:meta></office:document-meta>`;
  const manifest = `<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:version="1.3" manifest:media-type="${ODT_MIME}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/>${[...pictures.values()]
    .filter((p): p is NonNullable<typeof p> => !!p)
    .map((p) => `<manifest:file-entry manifest:full-path="${p.name}" manifest:media-type="${p.mime}"/>`)
    .join("")}</manifest:manifest>`;
  const enc = new TextEncoder();
  const mtime = new Date(2020, 0, 1);
  // The mimetype entry must come first and be stored uncompressed.
  const entries: Record<string, [Uint8Array, { mtime: Date; level?: 0 }]> = { mimetype: [enc.encode(ODT_MIME), { mtime, level: 0 }] };
  entries["META-INF/manifest.xml"] = [enc.encode(manifest), { mtime }];
  entries["content.xml"] = [enc.encode(content), { mtime }];
  entries["styles.xml"] = [enc.encode(styles), { mtime }];
  entries["meta.xml"] = [enc.encode(meta), { mtime }];
  for (const [k, v] of Object.entries(files)) entries[k] = [v, { mtime, level: 0 }];
  return zipSync(entries, { level: 6 });
}

/** Image bytes by path from a read document, for the writers. */
export function mediaMap(doc: DocxDocument): Map<string, Uint8Array> {
  const map = new Map<string, Uint8Array>();
  const walk = (bs: Block[]) => {
    for (const b of bs) {
      if (b.type === "table") for (const r of b.rows) for (const c of r.cells) walk(c.blocks);
      else
        for (const r of b.runs)
          if (r.image && !map.has(r.image.path)) {
            const bytes = doc.read(r.image.path);
            if (bytes) map.set(r.image.path, bytes);
          }
    }
  };
  walk(doc.blocks);
  return map;
}
