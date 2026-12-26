/**
 * Convert HTML to the DOCX document model: headings, paragraphs, line breaks,
 * inline formatting, links, nested lists, tables, block quotes, preformatted
 * code and images given as data: URIs. Nothing is fetched: images from other
 * addresses are counted and left out. Own code on the forgiving XHTML parser.
 */
import { sameFormat, type Block, type Paragraph, type Run, type Table } from "./docx";
import { cssColor, styleColors } from "./text-color";
import { DOCUMENT_FONT, tidyFont } from "./text-font";
import { cssFontSize, FONT_SIZE_STEPS } from "./text-size";
import { parseXml, textOf, type XNode } from "./xml";

export interface HtmlConversion {
  title: string;
  blocks: Block[];
  media: Map<string, Uint8Array>;
  /** Images that point to other addresses or unsupported formats. */
  skippedImages: number;
}

type Format = Omit<Run, "text" | "image">;

const SKIP = new Set(["script", "style", "head", "noscript", "template", "svg", "math", "iframe", "object", "embed", "canvas", "video", "audio", "select", "button", "input", "textarea", "form", "nav"]);
const BLOCK = new Set(["p", "div", "section", "article", "header", "footer", "main", "aside", "address", "figure", "figcaption", "dd", "dt", "dl", "center", "details", "summary", "hgroup", "fieldset", "legend", "caption"]);

function decodeDataUri(src: string): Uint8Array | null {
  const m = /^data:image\/(png|jpe?g|gif);base64,([\s\S]+)$/i.exec(src.trim());
  if (!m) return null;
  try {
    const bin = atob(m[2]!.replace(/\s+/g, ""));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

function alignOf(n: XNode): Paragraph["align"] {
  const a = (/text-align\s*:\s*(\w+)/i.exec(n.attrs.style ?? "")?.[1] ?? n.attrs.align ?? "").toLowerCase();
  return a === "center" ? "center" : a === "right" || a === "end" ? "right" : a === "justify" ? "justify" : undefined;
}

export function htmlToDocxModel(html: string): HtmlConversion {
  const root = parseXml(html, true);
  const media = new Map<string, Uint8Array>();
  let skippedImages = 0;
  let listCounter = 0;
  const titleNode = (function findTitle(n: XNode): XNode | undefined {
    for (const c of n.children) {
      if (typeof c === "string") continue;
      if (c.name === "title") return c;
      const f = findTitle(c);
      if (f) return f;
    }
    return undefined;
  })(root);

  /** Convert the children of a container into blocks. */
  const convert = (container: XNode): Block[] => {
    const blocks: Block[] = [];
    let current: Paragraph | null = null;
    const ctx: { quote: boolean; code: boolean; align?: Paragraph["align"]; list?: Paragraph["list"]; listDepth: number } = { quote: false, code: false, listDepth: 0 };

    const open = (extra: Partial<Paragraph> = {}): Paragraph => {
      current = { type: "p", heading: 0, runs: [], quote: ctx.quote || undefined, code: ctx.code || undefined, align: ctx.align, ...extra };
      return current;
    };
    const flush = () => {
      if (current) {
        const p: Paragraph = current;
        // Trim spaces at the paragraph's edges (not in code).
        if (!p.code) {
          const first = p.runs.find((r) => !r.image);
          if (first) first.text = first.text.replace(/^ +/, "");
          const last = [...p.runs].reverse().find((r) => !r.image);
          if (last) last.text = last.text.replace(/ +$/, "");
        }
        if (p.runs.some((r) => r.image || r.text) || p.list) blocks.push(p);
      }
      current = null;
    };
    const para = () => current ?? open(ctx.list ? { list: ctx.list } : {});
    const addText = (text: string, f: Format, raw = false) => {
      const p = para();
      let t = text;
      if (!ctx.code && !raw) {
        t = t.replace(/\s+/g, " ");
        const prev = p.runs[p.runs.length - 1];
        const prevText = prev && !prev.image ? prev.text : "";
        if ((!p.runs.length || prevText.endsWith(" ") || prevText.endsWith("\n")) && t.startsWith(" ")) t = t.slice(1);
      }
      if (!t) return;
      const last = p.runs[p.runs.length - 1];
      if (last && sameFormat(last, f)) last.text += t;
      else p.runs.push({ text: t, ...f });
    };

    const walk = (n: XNode | string, f: Format) => {
      if (typeof n === "string") {
        addText(n, f);
        return;
      }
      const name = n.name;
      if (SKIP.has(name) || name === "title") return;
      const heading = /^h([1-6])$/.exec(name);
      if (heading) {
        flush();
        open({ heading: Number(heading[1]), align: alignOf(n) ?? ctx.align });
        for (const c of n.children) walk(c, f);
        flush();
        return;
      }
      switch (name) {
        case "br":
          addText("\n", f, true);
          return;
        case "hr":
          flush();
          return;
        case "img": {
          const bytes = decodeDataUri(n.attrs.src ?? "");
          if (!bytes) {
            skippedImages++;
            const alt = (n.attrs.alt ?? "").trim();
            if (alt) addText(`[${alt}]`, f);
            return;
          }
          const path = `img${media.size + 1}`;
          media.set(path, bytes);
          para().runs.push({ text: "", image: { path, alt: n.attrs.alt ?? "" } });
          return;
        }
        case "ul":
        case "ol": {
          flush();
          const saved = ctx.list;
          const depth = ctx.listDepth;
          ctx.listDepth++;
          const list = { ordered: name === "ol", level: depth, numId: `l${++listCounter}` };
          for (const c of n.children) {
            if (typeof c === "string") continue;
            if (c.name === "li") {
              flush();
              ctx.list = list;
              open({ list });
              for (const x of c.children) walk(x, f);
              flush();
            } else walk(c, f);
          }
          ctx.list = saved;
          ctx.listDepth = depth;
          return;
        }
        case "li": {
          // A list item outside a list: an ordinary paragraph.
          flush();
          for (const c of n.children) walk(c, f);
          flush();
          return;
        }
        case "table": {
          flush();
          const table: Table = { type: "table", rows: [] };
          const rows: XNode[] = [];
          const collect = (x: XNode) => {
            for (const c of x.children) {
              if (typeof c === "string") continue;
              if (c.name === "tr") rows.push(c);
              else if (c.name === "thead" || c.name === "tbody" || c.name === "tfoot") collect(c);
            }
          };
          collect(n);
          for (const tr of rows) {
            const cells: Table["rows"][number]["cells"] = [];
            for (const td of tr.children) {
              if (typeof td === "string" || (td.name !== "td" && td.name !== "th")) continue;
              const inner = convert(td);
              if (td.name === "th") for (const b of inner) if (b.type === "p") b.runs.forEach((r) => (r.bold = true));
              cells.push({ blocks: inner, span: Math.max(1, Math.min(63, Number(td.attrs.colspan) || 1)) });
            }
            if (cells.length) table.rows.push({ cells });
          }
          if (table.rows.length) blocks.push(table);
          return;
        }
        case "blockquote":
        case "pre": {
          flush();
          const key = name === "pre" ? "code" : "quote";
          const saved = ctx[key];
          ctx[key] = true;
          for (const c of n.children) walk(c, name === "pre" ? { ...f, mono: undefined } : f);
          flush();
          ctx[key] = saved;
          return;
        }
        default:
      }
      if (BLOCK.has(name)) {
        // Inside a list item, a nested block continues the item on a new line.
        if (ctx.list && current) {
          const cur: Paragraph = current;
          if (cur.runs.length) addText("\n", f, true);
        } else flush();
        const savedAlign = ctx.align;
        ctx.align = alignOf(n) ?? ctx.align;
        for (const c of n.children) walk(c, f);
        if (!ctx.list) flush();
        ctx.align = savedAlign;
        return;
      }
      const g: Format = { ...f };
      if (name === "b" || name === "strong") g.bold = true;
      else if (name === "i" || name === "em" || name === "cite" || name === "var" || name === "dfn") g.italic = true;
      else if (name === "u" || name === "ins") g.underline = true;
      else if (name === "s" || name === "strike" || name === "del") g.strike = true;
      else if (name === "sup") g.sup = true;
      else if (name === "sub") g.sub = true;
      else if (name === "code" || name === "kbd" || name === "samp" || name === "tt") g.mono = !ctx.code || undefined;
      else if (name === "a") {
        const href = (n.attrs.href ?? "").trim();
        if (/^(https?:|mailto:)/i.test(href)) g.href = href;
      }
      const style = n.attrs.style ?? "";
      if (/font-weight\s*:\s*(bold|[6-9]00)/i.test(style)) g.bold = true;
      if (/font-style\s*:\s*italic/i.test(style)) g.italic = true;
      if (/text-decoration[^;]*underline/i.test(style)) g.underline = true;
      if (/text-decoration[^;]*line-through/i.test(style)) g.strike = true;
      // Colours: <font color> (what browsers' editing writes), CSS colour and background, <mark>.
      if (name === "mark") g.highlight = "FFFF00";
      const fontColor = name === "font" ? cssColor(n.attrs.color) : null;
      if (fontColor) g.color = fontColor;
      const colors = styleColors(style);
      if (colors.color) g.color = colors.color;
      if (colors.highlight) g.highlight = colors.highlight;
      if (/background(?:-color)?\s*:\s*(?:transparent|none)\b/i.test(style)) delete g.highlight;
      // Black is the automatic colour, and white behind the text on a white page is no highlight.
      if (g.color === "000000") delete g.color;
      if (g.highlight === "FFFFFF") delete g.highlight;
      // Sizes: <font size> 1 to 7 (what the editor's size menu writes; 3 is the document's own size)
      // and CSS sizes in points (see cssFontSize).
      const step = name === "font" ? /^\s*([1-7])\s*$/.exec(n.attrs.size ?? "") : null;
      if (step) {
        const size = FONT_SIZE_STEPS[Number(step[1]) - 1];
        if (size) g.size = size;
        else delete g.size;
      }
      const size = cssFontSize(style);
      if (size) g.size = size;
      // Fonts: only <font face> (what the editor's font menu writes; "inherit" is the document's own
      // font). Fonts in CSS are left out: on web pages they belong to the site.
      if (name === "font" && n.attrs.face !== undefined) {
        const face = tidyFont(n.attrs.face);
        if (face) g.font = face;
        else if (n.attrs.face.trim().toLowerCase() === DOCUMENT_FONT) delete g.font;
      }
      for (const c of n.children) walk(c, g);
    };

    for (const c of container.children) walk(c, {});
    flush();
    return blocks;
  };

  const body = (function findBody(n: XNode): XNode | undefined {
    for (const c of n.children) {
      if (typeof c === "string") continue;
      if (c.name === "body") return c;
      const f = findBody(c);
      if (f) return f;
    }
    return undefined;
  })(root);
  const blocks = convert(body ?? root);
  // Remove undefined keys so the model compares cleanly in tests.
  const tidy = (list: Block[]) => {
    for (const b of list) {
      if (b.type === "p") {
        for (const k of Object.keys(b) as (keyof Paragraph)[]) if (b[k] === undefined) delete b[k];
        for (const r of b.runs) for (const k of Object.keys(r) as (keyof Run)[]) if (r[k] === undefined) delete r[k];
      } else for (const row of b.rows) for (const cell of row.cells) tidy(cell.blocks);
    }
  };
  tidy(blocks);
  return { title: titleNode ? textOf(titleNode).trim() : "", blocks, media, skippedImages };
}
