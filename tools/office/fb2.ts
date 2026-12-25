/**
 * Read FictionBook 2 (FB2, plain or zipped) and write it as EPUB 3 with an
 * EPUB 2 table of contents for older readers. Sections become chapters,
 * nested sections become sub-headings, notes bodies become a notes chapter,
 * embedded binaries become images, and the cover page becomes the EPUB cover.
 * Own code; fflate builds and reads the ZIP containers.
 */
import { unzipSync, zipSync } from "fflate";
import { ToolError } from "@/lib/validation/errors";
import { escapeHtml, parseXml, textOf, type XNode } from "./xml";

export interface Fb2Image {
  id: string;
  mime: string;
  bytes: Uint8Array;
}

export interface Fb2Book {
  title: string;
  authors: string[];
  language: string;
  annotation: XNode | null;
  coverId: string | null;
  /** Main bodies (first is the text), then notes bodies. */
  bodies: { name: string; node: XNode }[];
  images: Map<string, Fb2Image>;
  /** Identifier from document-info, if any. */
  id: string;
}

const el = (n: XNode | string): n is XNode => typeof n !== "string";
const kids = (n: XNode | null | undefined) => (n ? n.children.filter(el) : []);
const local = (name: string) => name.slice(name.indexOf(":") + 1);
const child = (n: XNode | null | undefined, name: string) => kids(n).find((c) => local(c.name) === name) ?? null;
const href = (n: XNode) => {
  for (const [k, v] of Object.entries(n.attrs)) if (k === "href" || k.endsWith(":href")) return v;
  return "";
};
/** FB2 ids may contain spaces; HTML ids may not. */
const safeId = (id: string) => id.trim().replace(/\s+/g, "_");
const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const text = (n: XNode | null | undefined) => (n ? clean(textOf(n)) : "");

function decodeXml(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder().decode(bytes.subarray(3));
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  const head = String.fromCharCode(...bytes.subarray(0, 200));
  const enc = /encoding\s*=\s*["']([\w.-]+)["']/i.exec(head)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(enc).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

function base64(s: string): Uint8Array {
  try {
    const bin = atob(s.replace(/[^A-Za-z0-9+/=]/g, ""));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return new Uint8Array(0);
  }
}

export function readFb2(data: Uint8Array): Fb2Book {
  let bytes = data;
  // .fb2.zip: one FB2 file inside a ZIP.
  if (data[0] === 0x50 && data[1] === 0x4b) {
    let files: Record<string, Uint8Array>;
    try {
      files = unzipSync(data, { filter: (f) => /\.fb2$/i.test(f.name) && f.originalSize < 200 * 1024 * 1024 });
    } catch {
      throw new ToolError("wrong_format");
    }
    const first = Object.values(files)[0];
    if (!first) throw new ToolError("wrong_format");
    bytes = first;
  }
  const root = parseXml(decodeXml(bytes));
  const book = kids(root).find((c) => local(c.name) === "FictionBook");
  if (!book) throw new ToolError("wrong_format");
  const desc = child(book, "description");
  const info = child(desc, "title-info");
  const title = text(child(info, "book-title"));
  const authors = kids(info)
    .filter((c) => local(c.name) === "author")
    .map((a) => {
      const part = (n: string) => text(child(a, n));
      return clean([part("first-name"), part("middle-name"), part("last-name")].join(" ")) || part("nickname");
    })
    .filter(Boolean);
  const language = text(child(info, "lang")) || "und";
  const cover = child(child(info, "coverpage"), "image");
  const id = text(child(child(desc, "document-info"), "id"));
  const images = new Map<string, Fb2Image>();
  for (const b of kids(book)) {
    if (local(b.name) !== "binary") continue;
    const bid = b.attrs.id ?? "";
    const mime = (b.attrs["content-type"] ?? "").toLowerCase();
    const raw = base64(textOf(b));
    const real = raw[0] === 0x89 && raw[1] === 0x50 ? "image/png" : raw[0] === 0xff && raw[1] === 0xd8 ? "image/jpeg" : raw[0] === 0x47 && raw[1] === 0x49 ? "image/gif" : /svg/.test(mime) ? "image/svg+xml" : "";
    if (bid && raw.length && real) images.set(bid, { id: bid, mime: real, bytes: raw });
  }
  const bodies = kids(book)
    .filter((c) => local(c.name) === "body")
    .map((node) => ({ name: node.attrs.name ?? "", node }));
  if (!bodies.length) throw new ToolError("wrong_format");
  return { title, authors, language, annotation: child(info, "annotation"), coverId: cover ? href(cover).replace(/^#/, "") : null, bodies, images, id };
}

// ---------------------------------------------------------------- EPUB writer

export interface EpubWriteOptions {
  /** dcterms:modified; defaults to now. */
  modified?: Date;
  /** Labels for generated pages. */
  labels?: { contents: string; notes: string; cover: string; titlePage: string };
}

interface Chapter {
  file: string;
  title: string;
  node: XNode;
  depth: number;
  kind: "body" | "notes" | "intro";
}

/** A stable urn:uuid from the text (FNV-1a), so the same book keeps its identifier. */
function uuidFrom(text: string): string {
  const h = [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b];
  for (let i = 0; i < text.length; i++) for (let k = 0; k < 4; k++) h[k] = Math.imul(h[k]! ^ (text.charCodeAt(i) + k), 16777619) >>> 0;
  const hex = h.map((x) => x.toString(16).padStart(8, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${((parseInt(hex[16]!, 16) & 3) | 8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function sectionTitle(n: XNode) {
  const t = child(n, "title");
  return t ? clean(kids(t).map((p) => textOf(p)).join(" ")) : "";
}

/** Titles of the chapters the EPUB will have (top-level sections of the main bodies). */
export function fb2Contents(book: Fb2Book): string[] {
  const out: string[] = [];
  for (const b of book.bodies) {
    if (b.name === "notes" || b.name === "comments") continue;
    const sections = kids(b.node).filter((c) => local(c.name) === "section");
    if (!sections.length) out.push(sectionTitle(b.node) || book.title);
    for (const sec of sections) out.push(sectionTitle(sec));
  }
  return out;
}

const INLINE = new Set(["emphasis", "strong", "strikethrough", "sub", "sup", "code", "a", "style"]);
/** Text with a space between block elements (textOf runs adjacent paragraphs together). */
function spaced(n: XNode | string): string {
  if (typeof n === "string") return n;
  if (local(n.name) === "binary") return "";
  const inner = n.children.map(spaced).join("");
  return INLINE.has(local(n.name)) ? inner : ` ${inner} `;
}

export function fb2Stats(book: Fb2Book) {
  const main = book.bodies.filter((b) => b.name !== "notes" && b.name !== "comments");
  let chapters = 0;
  for (const b of main) chapters += Math.max(1, kids(b.node).filter((c) => local(c.name) === "section").length);
  const words = main.map((b) => spaced(b.node)).join(" ").match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
  return { chapters, images: book.images.size, words, notes: book.bodies.length - main.length };
}

export function fb2ToEpub(book: Fb2Book, o: EpubWriteOptions = {}): Uint8Array {
  const labels = o.labels ?? { contents: "Contents", notes: "Notes", cover: "Cover", titlePage: "Title page" };
  const lang = /^[a-z]{2,3}(-[A-Za-z0-9]+)*$/.test(book.language) ? book.language : "und";
  const imagePath = new Map<string, string>();
  [...book.images.values()].forEach((img, i) => imagePath.set(img.id, `images/img${i + 1}.${img.mime === "image/jpeg" ? "jpg" : img.mime === "image/svg+xml" ? "svg" : img.mime.split("/")[1]}`));

  // Split into chapters: each top-level section of a body; notes bodies are one chapter each.
  const chapters: Chapter[] = [];
  for (const b of book.bodies) {
    const notes = b.name === "notes" || b.name === "comments";
    const sections = kids(b.node).filter((c) => local(c.name) === "section");
    if (notes || !sections.length) {
      chapters.push({ file: `text/ch${chapters.length + 1}.xhtml`, title: notes ? sectionTitle(b.node) || labels.notes : sectionTitle(b.node) || book.title, node: b.node, depth: 0, kind: notes ? "notes" : "body" });
      continue;
    }
    // Content before the first section (body title, epigraph, image) goes on its own page.
    const intro = kids(b.node).filter((c) => local(c.name) !== "section");
    if (intro.some((c) => local(c.name) !== "title" || textOf(c).trim())) chapters.push({ file: `text/ch${chapters.length + 1}.xhtml`, title: sectionTitle(b.node) || book.title, node: { ...b.node, children: intro }, depth: 0, kind: "intro" });
    for (const s of sections) chapters.push({ file: `text/ch${chapters.length + 1}.xhtml`, title: sectionTitle(s), node: s, depth: 1, kind: "body" });
  }
  // Where each id lives, for links and notes.
  const idFile = new Map<string, string>();
  const collect = (n: XNode, file: string) => {
    if (n.attrs.id?.trim()) idFile.set(safeId(n.attrs.id), file);
    for (const c of kids(n)) collect(c, file);
  };
  for (const ch of chapters) collect(ch.node, ch.file);

  const attrId = (n: XNode) => (n.attrs.id?.trim() ? ` id="${escapeHtml(safeId(n.attrs.id))}"` : "");
  const toc: { file: string; id: string; title: string; level: number }[] = [];
  let tocId = 0;

  const inline = (n: XNode | string): string => {
    if (typeof n === "string") return escapeHtml(n);
    const inner = () => n.children.map(inline).join("");
    switch (local(n.name)) {
      case "emphasis":
        return `<em>${inner()}</em>`;
      case "strong":
        return `<strong>${inner()}</strong>`;
      case "strikethrough":
        return `<del>${inner()}</del>`;
      case "sub":
        return `<sub>${inner()}</sub>`;
      case "sup":
        return `<sup>${inner()}</sup>`;
      case "code":
        return `<code>${inner()}</code>`;
      case "a": {
        const h = href(n);
        if (h.startsWith("#")) {
          const frag = safeId(h.slice(1));
          const target = idFile.get(frag);
          if (!target) return inner();
          const note = n.attrs.type === "note";
          return `<a href="../${target}#${escapeHtml(encodeURI(frag).replace(/#/g, "%23"))}"${note ? ' epub:type="noteref"' : ""}>${note && !/^\s*\[/.test(textOf(n)) ? `<sup>${inner()}</sup>` : inner()}</a>`;
        }
        return /^(https?:|mailto:)/i.test(h) ? `<a href="${escapeHtml(h)}">${inner()}</a>` : inner();
      }
      case "image": {
        const p = imagePath.get(href(n).replace(/^#/, ""));
        return p ? `<img src="../${p}" alt="${escapeHtml(n.attrs.alt ?? "")}"/>` : "";
      }
      default:
        return inner();
    }
  };

  const block = (n: XNode, depth: number, file: string): string => {
    const name = local(n.name);
    const inner = (d = depth) => kids(n).map((c) => block(c, d, file)).join("");
    switch (name) {
      case "p":
        return `<p${attrId(n)}>${n.children.map(inline).join("")}</p>`;
      case "empty-line":
        return '<p class="empty">\u00a0</p>';
      case "subtitle":
        return `<p class="subtitle"${attrId(n)}><strong>${n.children.map(inline).join("")}</strong></p>`;
      case "title": {
        // The body title and top-level section titles are both level 1 in the contents.
        const level = Math.min(6, depth + 1);
        let id = `t${++tocId}`;
        while (idFile.has(id)) id = `t${++tocId}`;
        const text = clean(kids(n).map((p) => textOf(p)).join(" "));
        if (text && depth <= 3) toc.push({ file, id, title: text, level: Math.max(1, depth) });
        return `<h${level} id="${id}">${kids(n)
          .filter((p) => local(p.name) === "p")
          .map((p) => p.children.map(inline).join(""))
          .join("<br/>")}</h${level}>`;
      }
      case "section":
        return `<section${attrId(n)}>${inner(depth + 1)}</section>`;
      case "epigraph":
        return `<blockquote class="epigraph"${attrId(n)}>${inner()}</blockquote>`;
      case "cite":
        return `<blockquote${attrId(n)}>${inner()}</blockquote>`;
      case "poem":
        return `<div class="poem"${attrId(n)}>${inner()}</div>`;
      case "stanza":
        return `<div class="stanza">${inner()}</div>`;
      case "v":
        return `<p class="verse">${n.children.map(inline).join("")}</p>`;
      case "text-author":
        return `<p class="text-author">${n.children.map(inline).join("")}</p>`;
      case "date":
        return `<p class="date">${escapeHtml(textOf(n))}</p>`;
      case "image": {
        const p = imagePath.get(href(n).replace(/^#/, ""));
        return p ? `<div class="image"${attrId(n)}><img src="../${p}" alt="${escapeHtml(n.attrs.alt ?? n.attrs.title ?? "")}"/></div>` : "";
      }
      case "table":
        return `<table${attrId(n)}>${kids(n)
          .filter((r) => local(r.name) === "tr")
          .map(
            (r) =>
              `<tr>${kids(r)
                .filter((c) => local(c.name) === "td" || local(c.name) === "th")
                .map((c) => {
                  const tag = local(c.name);
                  const span = (a: string) => (Number(c.attrs[a]) > 1 ? ` ${a}="${Math.min(100, Number(c.attrs[a]))}"` : "");
                  return `<${tag}${span("colspan")}${span("rowspan")}>${c.children.map(inline).join("")}</${tag}>`;
                })
                .join("")}</tr>`,
          )
          .join("")}</table>`;
      case "annotation":
        return `<div class="annotation">${inner()}</div>`;
      default:
        return inner();
    }
  };

  const page = (title: string, body: string, extraHead = "") => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">
<head><meta charset="UTF-8"/><title>${escapeHtml(title)}</title><link rel="stylesheet" type="text/css" href="../style.css"/>${extraHead}</head>
<body>${body}</body>
</html>`;

  const files: Record<string, Uint8Array> = {};
  const enc = new TextEncoder();
  const manifest: string[] = [];
  const spine: string[] = [];
  const add = (id: string, path: string, mime: string, props = "", linear = true) => {
    manifest.push(`<item id="${id}" href="${path}" media-type="${mime}"${props ? ` properties="${props}"` : ""}/>`);
    if (mime === "application/xhtml+xml" && path !== "nav.xhtml") spine.push(`<itemref idref="${id}"${linear ? "" : ' linear="no"'}/>`);
  };

  const coverPath = book.coverId ? imagePath.get(book.coverId) : undefined;
  if (coverPath) {
    files["OEBPS/text/cover.xhtml"] = enc.encode(page(labels.cover, `<div class="cover"><img src="../${coverPath}" alt="${escapeHtml(labels.cover)}"/></div>`));
    add("cover", "text/cover.xhtml", "application/xhtml+xml");
  }
  const titleBody =
    `<div class="titlepage"><h1>${escapeHtml(book.title)}</h1>${book.authors.map((a) => `<p class="author">${escapeHtml(a)}</p>`).join("")}` +
    (book.annotation ? `<div class="annotation">${kids(book.annotation).map((c) => block(c, 1, "text/title.xhtml")).join("")}</div>` : "") +
    "</div>";
  files["OEBPS/text/title.xhtml"] = enc.encode(page(book.title || labels.titlePage, titleBody));
  add("titlepage", "text/title.xhtml", "application/xhtml+xml");

  chapters.forEach((ch, i) => {
    const tocStart = toc.length;
    const body = ch.kind === "notes" ? `<section epub:type="endnotes">${kids(ch.node).map((c) => notesBlock(c)).join("")}</section>` : kids(ch.node).map((c) => block(c, ch.depth, ch.file)).join("");
    // A chapter without its own heading still gets a contents entry.
    if (toc.length === tocStart || ch.kind === "notes") toc.splice(tocStart, 0, { file: ch.file, id: "", title: ch.title || `${i + 1}`, level: 1 });
    files[`OEBPS/${ch.file}`] = enc.encode(page(ch.title || book.title, ch.kind === "body" && ch.depth === 1 ? `<section${attrId(ch.node)}>${body}</section>` : body));
    add(`ch${i + 1}`, ch.file, "application/xhtml+xml");
  });

  function notesBlock(n: XNode): string {
    if (local(n.name) === "title") return `<h2>${escapeHtml(clean(textOf(n)))}</h2>`;
    if (local(n.name) !== "section") return block(n, 1, "");
    const t = child(n, "title");
    const rest = kids(n).filter((c) => c !== t);
    return `<aside epub:type="endnote"${attrId(n)}>${t ? `<p class="note-mark"><strong>${escapeHtml(clean(textOf(t)))}</strong></p>` : ""}${rest.map((c) => block(c, 2, "")).join("")}</aside>`;
  }

  // Navigation: EPUB 3 nav and EPUB 2 NCX from the same outline (levels 1–3).
  const navItems = (() => {
    let html = "";
    let level = 0;
    for (const e of toc) {
      const lv = Math.max(1, Math.min(level + 1, e.level));
      if (lv > level) html += "<ol>".repeat(lv - level);
      else {
        html += "</li>";
        if (lv < level) html += "</ol></li>".repeat(level - lv);
      }
      html += `<li><a href="${e.file}${e.id ? `#${e.id}` : ""}">${escapeHtml(e.title)}</a>`;
      level = lv;
    }
    if (level) html += "</li>" + "</ol></li>".repeat(level - 1) + "</ol>";
    return html;
  })();
  files["OEBPS/nav.xhtml"] = enc.encode(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">
<head><meta charset="UTF-8"/><title>${escapeHtml(labels.contents)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body><nav epub:type="toc" id="toc"><h1>${escapeHtml(labels.contents)}</h1>${navItems || `<ol><li><a href="text/title.xhtml">${escapeHtml(book.title || labels.titlePage)}</a></li></ol>`}</nav></body>
</html>`);
  manifest.unshift('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>');
  let play = 0;
  const ncxPoints = (() => {
    let xml = "";
    const stack: number[] = [];
    for (const e of toc) {
      const lv = Math.min(stack.length + 1, e.level);
      while (stack.length >= lv) {
        xml += "</navPoint>";
        stack.pop();
      }
      play++;
      xml += `<navPoint id="np${play}" playOrder="${play}"><navLabel><text>${escapeHtml(e.title)}</text></navLabel><content src="${e.file}${e.id ? `#${e.id}` : ""}"/>`;
      stack.push(lv);
    }
    return xml + "</navPoint>".repeat(stack.length);
  })();
  const uid = `urn:uuid:${uuidFrom(book.id || `${book.title}|${book.authors.join(",")}|${book.bodies.map((b) => textOf(b.node).length).join(",")}`)}`;
  files["OEBPS/toc.ncx"] = enc.encode(`<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="${lang}"><head><meta name="dtb:uid" content="${uid}"/><meta name="dtb:depth" content="3"/><meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head><docTitle><text>${escapeHtml(book.title)}</text></docTitle><navMap>${ncxPoints || `<navPoint id="np1" playOrder="1"><navLabel><text>${escapeHtml(book.title || labels.titlePage)}</text></navLabel><content src="text/title.xhtml"/></navPoint>`}</navMap></ncx>`);
  manifest.push('<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>');
  files["OEBPS/style.css"] = enc.encode(
    "body{margin:0 5%;line-height:1.5;font-family:serif}h1,h2,h3{text-align:center;line-height:1.25}p{margin:0;text-indent:1.5em;text-align:justify}h1+p,h2+p,h3+p,.empty+p{text-indent:0}.empty{text-indent:0}.subtitle{text-align:center;text-indent:0;margin:1em 0}.epigraph{margin:1em 0 1em 30%;font-style:italic}blockquote{margin:1em 5%}.poem{margin:1em 10%}.stanza{margin:.5em 0}.verse{text-indent:0;text-align:left}.text-author{text-align:right;font-style:italic}.image,.cover{text-align:center;text-indent:0;margin:1em 0}.image img{max-width:100%}.cover img{max-width:100%;max-height:100vh}.titlepage{text-align:center;margin-top:20%}.titlepage .author{text-align:center;text-indent:0;font-size:1.2em}.annotation{margin-top:2em;text-align:left}table{border-collapse:collapse;margin:1em auto}td,th{border:1px solid #888;padding:.2em .4em}aside{margin:1em 0}.note-mark{text-indent:0}\n",
  );
  manifest.push('<item id="css" href="style.css" media-type="text/css"/>');
  for (const img of book.images.values()) {
    const p = imagePath.get(img.id)!;
    files[`OEBPS/${p}`] = img.bytes;
    manifest.push(`<item id="img_${p.replace(/\W/g, "_")}" href="${p}" media-type="${img.mime}"${img.id === book.coverId ? ' properties="cover-image"' : ""}/>`);
  }
  const modified = (o.modified ?? new Date()).toISOString().replace(/\.\d{3}Z$/, "Z");
  files["OEBPS/content.opf"] = enc.encode(`<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="${lang}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">${uid}</dc:identifier><dc:title>${escapeHtml(book.title || "Untitled")}</dc:title>${book.authors.map((a) => `<dc:creator>${escapeHtml(a)}</dc:creator>`).join("")}<dc:language>${lang}</dc:language><meta property="dcterms:modified">${modified}</meta>${coverPath ? `<meta name="cover" content="img_${coverPath.replace(/\W/g, "_")}"/>` : ""}</metadata>
<manifest>${manifest.join("")}</manifest>
<spine toc="ncx">${spine.join("")}</spine>
</package>`);
  files["META-INF/container.xml"] = enc.encode('<?xml version="1.0" encoding="UTF-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  const mtime = new Date(2020, 0, 1);
  const entries: Record<string, [Uint8Array, { mtime: Date; level?: 0 }]> = { mimetype: [enc.encode("application/epub+zip"), { mtime, level: 0 }] };
  // Images are already compressed: store them.
  for (const [k, v] of Object.entries(files)) entries[k] = [v, k.startsWith("OEBPS/images/") ? { mtime, level: 0 } : { mtime }];
  return zipSync(entries, { level: 6 });
}
