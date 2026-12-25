/**
 * Write an EPUB 3 package, with an EPUB 2 NCX for older readers, from chapters already in XHTML.
 * Own code; fflate builds the ZIP (the mimetype entry first and stored, images stored).
 */
import { zipSync } from "fflate";
import { escapeHtml } from "./xml";

export interface EpubChapterIn {
  /** Path inside OEBPS, e.g. text/ch1.xhtml. */
  file: string;
  title: string;
  /** Inner XHTML of <body>; paths relative to the chapter's folder. */
  body: string;
}
export interface EpubTocEntry {
  file: string;
  /** Fragment id inside the file, or "" for its top. */
  id: string;
  title: string;
  /** 1 to 3. */
  level: number;
}
export interface EpubImageIn {
  /** Path inside OEBPS, e.g. images/img1.jpg. */
  path: string;
  mime: string;
  bytes: Uint8Array;
}
export interface EpubPackage {
  title: string;
  authors: string[];
  /** BCP 47; anything else becomes "und". */
  language: string;
  /** Unique identifier, e.g. urn:uuid:… */
  uid: string;
  publisher?: string;
  description?: string;
  /** YYYY, YYYY-MM or YYYY-MM-DD. */
  date?: string;
  subjects?: string[];
  isbn?: string;
  chapters: EpubChapterIn[];
  toc: EpubTocEntry[];
  images: EpubImageIn[];
  /** Path of the cover image among `images`; a cover page is added first when `coverPage` is set. */
  cover?: string;
  coverPage?: boolean;
  css: string;
  labels: { contents: string; cover: string };
  /** dcterms:modified; defaults to now. */
  modified?: Date;
}

/** A stable UUID from the text (FNV-1a over four lanes), so the same book keeps its identifier. */
export function uuidFrom(text: string): string {
  const h = [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b];
  for (let i = 0; i < text.length; i++) for (let k = 0; k < 4; k++) h[k] = Math.imul(h[k]! ^ (text.charCodeAt(i) + k), 16777619) >>> 0;
  const hex = h.map((x) => x.toString(16).padStart(8, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${((parseInt(hex[16]!, 16) & 3) | 8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const safeLang = (l: string) => (/^[a-z]{2,3}(-[A-Za-z0-9]{1,8})*$/.test(l) ? l : "und");
const itemId = (path: string) => `i_${path.replace(/\W/g, "_")}`;

export function packageEpub(p: EpubPackage): Uint8Array {
  const lang = safeLang(p.language);
  const enc = new TextEncoder();
  const page = (title: string, body: string, depth = "../") => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">
<head><meta charset="UTF-8"/><title>${escapeHtml(title)}</title><link rel="stylesheet" type="text/css" href="${depth}style.css"/></head>
<body>${body}</body>
</html>`;
  const files: Record<string, Uint8Array> = {};
  const manifest: string[] = ['<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'];
  const spine: string[] = [];
  const addPage = (id: string, path: string) => {
    manifest.push(`<item id="${id}" href="${path}" media-type="application/xhtml+xml"/>`);
    spine.push(`<itemref idref="${id}"/>`);
  };

  if (p.cover && p.coverPage) {
    files["OEBPS/text/cover.xhtml"] = enc.encode(page(p.labels.cover, `<div class="cover"><img src="../${p.cover}" alt="${escapeHtml(p.labels.cover)}"/></div>`));
    addPage("cover", "text/cover.xhtml");
  }
  p.chapters.forEach((ch, i) => {
    files[`OEBPS/${ch.file}`] = enc.encode(page(ch.title || p.title, ch.body));
    addPage(`ch${i + 1}`, ch.file);
  });

  const toc = p.toc.length ? p.toc : [{ file: p.chapters[0]?.file ?? "text/cover.xhtml", id: "", title: p.title || "1", level: 1 }];
  const href = (e: EpubTocEntry) => `${e.file}${e.id ? `#${encodeURIComponent(e.id)}` : ""}`;
  let navHtml = "";
  let level = 0;
  for (const e of toc) {
    const lv = Math.max(1, Math.min(level + 1, e.level, 3));
    if (lv > level) navHtml += "<ol>".repeat(lv - level);
    else {
      navHtml += "</li>";
      if (lv < level) navHtml += "</ol></li>".repeat(level - lv);
    }
    navHtml += `<li><a href="${href(e)}">${escapeHtml(e.title)}</a>`;
    level = lv;
  }
  navHtml += "</li>" + "</ol></li>".repeat(level - 1) + "</ol>";
  files["OEBPS/nav.xhtml"] = enc.encode(page(p.labels.contents, `<nav epub:type="toc" id="toc"><h1>${escapeHtml(p.labels.contents)}</h1>${navHtml}</nav>`, ""));

  let ncx = "";
  const stack: number[] = [];
  toc.forEach((e, i) => {
    const lv = Math.max(1, Math.min(stack.length + 1, e.level, 3));
    while (stack.length >= lv) {
      ncx += "</navPoint>";
      stack.pop();
    }
    ncx += `<navPoint id="np${i + 1}" playOrder="${i + 1}"><navLabel><text>${escapeHtml(e.title)}</text></navLabel><content src="${href(e)}"/>`;
    stack.push(lv);
  });
  ncx += "</navPoint>".repeat(stack.length);
  files["OEBPS/toc.ncx"] = enc.encode(
    `<?xml version="1.0" encoding="UTF-8"?>\n<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="${lang}"><head><meta name="dtb:uid" content="${escapeHtml(p.uid)}"/><meta name="dtb:depth" content="3"/><meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head><docTitle><text>${escapeHtml(p.title)}</text></docTitle><navMap>${ncx}</navMap></ncx>`,
  );
  manifest.push('<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>');
  files["OEBPS/style.css"] = enc.encode(p.css);
  manifest.push('<item id="css" href="style.css" media-type="text/css"/>');
  for (const img of p.images) {
    files[`OEBPS/${img.path}`] = img.bytes;
    manifest.push(`<item id="${itemId(img.path)}" href="${img.path}" media-type="${img.mime}"${img.path === p.cover ? ' properties="cover-image"' : ""}/>`);
  }

  const meta = [
    `<dc:identifier id="uid">${escapeHtml(p.uid)}</dc:identifier>`,
    `<dc:title>${escapeHtml(p.title || "Untitled")}</dc:title>`,
    ...p.authors.map((a) => `<dc:creator>${escapeHtml(a)}</dc:creator>`),
    `<dc:language>${lang}</dc:language>`,
    p.publisher ? `<dc:publisher>${escapeHtml(p.publisher)}</dc:publisher>` : "",
    p.description ? `<dc:description>${escapeHtml(p.description)}</dc:description>` : "",
    p.date && /^\d{4}(-\d{2}(-\d{2})?)?$/.test(p.date) ? `<dc:date>${p.date}</dc:date>` : "",
    ...(p.subjects ?? []).map((s) => `<dc:subject>${escapeHtml(s)}</dc:subject>`),
    p.isbn ? `<dc:identifier>urn:isbn:${escapeHtml(p.isbn)}</dc:identifier>` : "",
    `<meta property="dcterms:modified">${(p.modified ?? new Date()).toISOString().replace(/\.\d{3}Z$/, "Z")}</meta>`,
    p.cover ? `<meta name="cover" content="${itemId(p.cover)}"/>` : "",
  ].join("");
  files["OEBPS/content.opf"] = enc.encode(`<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="${lang}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">${meta}</metadata>
<manifest>${manifest.join("")}</manifest>
<spine toc="ncx">${spine.join("")}</spine>
</package>`);
  files["META-INF/container.xml"] = enc.encode('<?xml version="1.0" encoding="UTF-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');

  const mtime = new Date(2020, 0, 1);
  const entries: Record<string, [Uint8Array, { mtime: Date; level?: 0 }]> = { mimetype: [enc.encode("application/epub+zip"), { mtime, level: 0 }] };
  for (const [k, v] of Object.entries(files)) entries[k] = [v, k.startsWith("OEBPS/images/") ? { mtime, level: 0 } : { mtime }];
  return zipSync(entries, { level: 6 });
}
