/**
 * Read an EPUB (2 or 3) e-book: container.xml → package (OPF) → spine of
 * XHTML chapters. Converts the book to plain text, or to one clean HTML file
 * built from a whitelist of semantic elements (no scripts, styles, forms or
 * event attributes), with images embedded and links between chapters kept.
 * Own code. DRM-protected books (encrypted content) are refused.
 */
import { ToolError } from "@/lib/validation/errors";
import { extractEntry, listZip, type ZipEntry } from "@/tools/archive/zip-reader";
import { elements, escapeHtml, find, localName, parseXml, textOf, type XNode } from "./xml";

export interface EpubChapter {
  /** Path of the XHTML file in the package. */
  path: string;
  body: XNode;
}
export interface EpubBook {
  title: string;
  authors: string[];
  language: string;
  chapters: EpubChapter[];
  /** Read a package file by path. */
  read: (path: string) => Uint8Array | null;
  mediaType: (path: string) => string;
}

const utf8 = new TextDecoder();

function resolve(base: string, href: string) {
  const clean = decodeURIComponent(href.split("#")[0]!.split("?")[0]!);
  if (clean.startsWith("/")) return clean.slice(1);
  const parts = base.split("/").slice(0, -1);
  for (const seg of clean.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg && seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}

/** First child element by local name (namespace prefixes vary between books). */
const child = (n: XNode | undefined, name: string) => (n ? elements(n).find((c) => localName(c.name) === name) : undefined);
const all = (n: XNode, name: string): XNode[] => {
  const out: XNode[] = [];
  const walk = (x: XNode) => {
    for (const c of elements(x)) {
      if (localName(c.name) === name) out.push(c);
      walk(c);
    }
  };
  walk(n);
  return out;
};

export function readEpub(data: Uint8Array): EpubBook {
  let entries: ZipEntry[];
  try {
    entries = listZip(data, { maxEntries: 20_000 }).entries;
  } catch {
    throw new ToolError("wrong_format");
  }
  const byName = new Map(entries.map((e) => [e.path, e]));
  const lower = new Map(entries.map((e) => [e.path.toLowerCase(), e]));
  const read = (path: string) => {
    const e = byName.get(path) ?? lower.get(path.toLowerCase());
    if (!e || e.dir) return null;
    if (e.encrypted) throw new ToolError("encrypted");
    return extractEntry(data, e);
  };
  const container = read("META-INF/container.xml");
  if (!container) throw new ToolError("wrong_format");
  const rootfile = all(parseXml(utf8.decode(container)), "rootfile")[0];
  const opfPath = rootfile?.attrs["full-path"];
  const opfBytes = opfPath ? read(opfPath) : null;
  if (!opfPath || !opfBytes) throw new ToolError("wrong_format");

  // Font obfuscation (IDPF/Adobe) only scrambles fonts; anything else listed is DRM.
  const enc = read("META-INF/encryption.xml");
  if (enc) {
    const xml = parseXml(utf8.decode(enc));
    const methods = all(xml, "EncryptionMethod").map((m) => m.attrs.Algorithm ?? "");
    if (methods.some((m) => !/obfuscation|font/i.test(m) && !m.endsWith("/obfuscation"))) {
      const refs = all(xml, "CipherReference").map((c) => c.attrs.URI ?? "");
      if (refs.some((r) => !/\.(otf|ttf|woff2?)$/i.test(r))) throw new ToolError("encrypted");
    }
  }

  const opf = parseXml(utf8.decode(opfBytes));
  const pkg = all(opf, "package")[0] ?? opf;
  const meta = child(pkg, "metadata");
  const manifest = new Map<string, { path: string; type: string }>();
  const types = new Map<string, string>();
  for (const item of child(pkg, "manifest") ? elements(child(pkg, "manifest")!) : []) {
    if (localName(item.name) !== "item") continue;
    const path = resolve(opfPath, item.attrs.href ?? "");
    manifest.set(item.attrs.id ?? "", { path, type: item.attrs["media-type"] ?? "" });
    types.set(path, item.attrs["media-type"] ?? "");
  }
  const spine = child(pkg, "spine");
  const chapters: EpubChapter[] = [];
  for (const ref of spine ? elements(spine) : []) {
    if (localName(ref.name) !== "itemref") continue;
    const item = manifest.get(ref.attrs.idref ?? "");
    if (!item || !/html|xml/i.test(item.type)) continue;
    const bytes = read(item.path);
    if (!bytes) continue;
    const doc = parseXml(utf8.decode(bytes), true);
    const body = find(doc, "body") ?? doc;
    chapters.push({ path: item.path, body });
  }
  if (!chapters.length) throw new ToolError("wrong_format");
  const metaText = (name: string) => (meta ? all(meta, name).map((n) => textOf(n).trim()).filter(Boolean) : []);
  return {
    title: metaText("title")[0] ?? "",
    authors: metaText("creator"),
    language: metaText("language")[0] ?? "",
    chapters,
    read,
    mediaType: (path) => types.get(path) ?? "",
  };
}

/* ---------- plain text ---------- */

const BLOCK = new Set(["p", "div", "section", "article", "aside", "header", "footer", "nav", "main", "figure", "figcaption", "blockquote", "pre", "h1", "h2", "h3", "h4", "h5", "h6", "li", "dt", "dd", "tr", "table", "ul", "ol", "dl", "hr", "address", "center"]);
const SKIP = new Set(["script", "style", "head", "title", "svg", "math", "noscript", "template", "button", "input", "select", "textarea", "iframe", "object", "embed"]);

export function epubToText(book: EpubBook): string {
  const chapters: string[] = [];
  for (const ch of book.chapters) {
    let out = "";
    const nl = () => {
      if (out && !out.endsWith("\n")) out += "\n";
    };
    const walk = (n: XNode | string, pre: boolean, listDepth: number) => {
      if (typeof n === "string") {
        if (pre) out += n;
        else {
          // Collapse whitespace; no space at a line start or after a space.
          const t = n.replace(/\s+/g, " ");
          out += !out || out.endsWith("\n") || out.endsWith(" ") || out.endsWith("\t") ? t.replace(/^ /, "") : t;
        }
        return;
      }
      const name = n.name;
      if (SKIP.has(name)) return;
      if (name === "br") {
        out += "\n";
        return;
      }
      if (name === "img") {
        const alt = (n.attrs.alt ?? "").trim();
        if (alt) out += `[${alt}]`;
        return;
      }
      const block = BLOCK.has(name);
      if (block) nl();
      if (name === "li") out += `${"  ".repeat(Math.max(0, listDepth - 1))}• `;
      if (name === "td" || name === "th") {
        if (!out.endsWith("\n") && out) out += "\t";
      }
      const depth = name === "ul" || name === "ol" ? listDepth + 1 : listDepth;
      for (const c of n.children) walk(c, pre || name === "pre", depth);
      if (block) {
        // Trim spaces left at line ends by inline whitespace.
        out = out.replace(/[ \t]+$/, "");
        nl();
        if (/^(p|h[1-6]|blockquote|pre|table|ul|ol|dl|figure|hr)$/.test(name)) out += "\n";
      }
    };
    walk(ch.body, false, 0);
    const text = out
      .split("\n")
      .map((l) => l.replace(/[ \t]+$/, ""))
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (text) chapters.push(text);
  }
  const head = [book.title, book.authors.join(", ")].filter(Boolean).join("\n");
  return `${[head, ...chapters].filter(Boolean).join("\n\n\n")}\n`;
}

/* ---------- HTML ---------- */

/** Elements copied as they are (without attributes, except the ones listed in ATTRS). */
const KEEP = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "pre", "code", "em", "strong", "i", "b", "u", "s", "sub", "sup", "small", "mark", "q", "cite", "abbr", "br", "hr", "table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption", "figure", "figcaption", "dl", "dt", "dd", "a", "img", "section", "aside", "kbd", "var", "samp", "del", "ins", "ruby", "rt", "rp", "bdi", "bdo"]);
/** Containers dropped but whose content is kept. */
const UNWRAP = new Set(["div", "span", "article", "header", "footer", "main", "nav", "center", "font", "body", "address", "big", "tt", "strike", "label", "picture", "hgroup"]);
const VOID = new Set(["br", "hr", "img"]);
const RASTER = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp"]);

export interface EpubHtmlOptions {
  images: boolean;
}

function base64(b: Uint8Array) {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

export function epubToHtml(book: EpubBook, o: EpubHtmlOptions): string {
  const chapterIndex = new Map(book.chapters.map((c, i) => [c.path, i + 1]));
  const images = new Map<string, string | null>();
  const imageSrc = (path: string) => {
    if (!images.has(path)) {
      const type = book.mediaType(path) || (/\.png$/i.test(path) ? "image/png" : /\.jpe?g$/i.test(path) ? "image/jpeg" : /\.gif$/i.test(path) ? "image/gif" : "");
      const bytes = RASTER.has(type) ? book.read(path) : null;
      images.set(path, bytes ? `data:${type};base64,${base64(bytes)}` : null);
    }
    return images.get(path)!;
  };
  const anchor = (chapter: number, id: string) => `c${chapter}-${id.replace(/[^\w-]/g, "_")}`;
  const sections: string[] = [];
  book.chapters.forEach((ch, idx) => {
    const n = idx + 1;
    const render = (x: XNode | string): string => {
      if (typeof x === "string") return escapeHtml(x);
      const name = x.name;
      if (SKIP.has(name)) return "";
      const id = x.attrs.id ? ` id="${anchor(n, x.attrs.id)}"` : "";
      if (name === "img" || name === "image") {
        if (!o.images) return "";
        const href = x.attrs.src ?? x.attrs["xlink:href"] ?? x.attrs.href;
        const src = href && !/^[a-z]+:/i.test(href) ? imageSrc(resolve(ch.path, href)) : null;
        return src ? `<img src="${src}" alt="${escapeHtml(x.attrs.alt ?? "")}"${id}>` : "";
      }
      const inner = x.children.map(render).join("");
      if (name === "a") {
        const href = x.attrs.href ?? "";
        let target = "";
        if (/^(https?:|mailto:)/i.test(href)) target = href;
        else if (href) {
          const [file, frag] = href.split("#");
          const chapter = file ? chapterIndex.get(resolve(ch.path, file)) : n;
          if (chapter) target = frag ? `#${anchor(chapter, frag)}` : `#c${chapter}`;
        }
        return target ? `<a href="${escapeHtml(target)}"${id}>${inner}</a>` : id ? `<span${id}>${inner}</span>` : inner;
      }
      if (KEEP.has(name)) {
        const span = (name === "td" || name === "th") && Number(x.attrs.colspan) > 1 ? ` colspan="${Number(x.attrs.colspan)}"` : "";
        return VOID.has(name) ? `<${name}${id}>` : `<${name}${id}${span}>${inner}</${name}>`;
      }
      if (UNWRAP.has(name) || name === "#root") return id && inner ? `<span${id}></span>${inner}` : inner;
      // Unknown elements (including SVG wrappers handled above): keep only their text.
      return inner;
    };
    const html = render(ch.body).replace(/\n{2,}/g, "\n").trim();
    if (html) sections.push(`<section id="c${n}">\n${html}\n</section>`);
  });
  const title = book.title || "E-book";
  const lang = /^[a-z]{2,3}(-[a-z0-9]+)*$/i.test(book.language) ? ` lang="${book.language}"` : "";
  const byline = book.authors.length ? `<p class="byline">${escapeHtml(book.authors.join(", "))}</p>\n` : "";
  return `<!DOCTYPE html>
<html${lang}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
body{font-family:Georgia,"Times New Roman",serif;line-height:1.65;max-width:40rem;margin:2rem auto;padding:0 1rem;color:#1f2937}
img{max-width:100%;height:auto}section{margin-bottom:3rem}.byline{font-style:italic;color:#4b5563}blockquote{margin-left:1.5rem;color:#374151}table{border-collapse:collapse}td,th{border:1px solid #d1d5db;padding:.3rem .5rem}
</style>
</head>
<body>
<h1>${escapeHtml(title)}</h1>
${byline}${sections.join("\n")}
</body>
</html>
`;
}

/** Word count over the whole book, for the page. */
export function epubWords(text: string) {
  return (text.match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu) ?? []).length;
}

