/**
 * Writes a reconstructed PDF layout as Word (DOCX), one self-contained HTML file or an EPUB 3
 * book, with the project's own DOCX writer, HTML renderer and EPUB packager. Unit-tested.
 */
import { docxToHtml, type Block, type DocxMedia, type Paragraph, type Run } from "@/tools/office/docx";
import { writeDocx } from "@/tools/office/docx-writer";
import { packageEpub, uuidFrom, type EpubChapterIn, type EpubTocEntry } from "@/tools/office/epub-package";
import { escapeHtml } from "@/tools/office/xml";
import type { LayoutResult } from "./layout";

export interface DocMeta {
  title: string;
  author?: string;
  /** BCP 47 language of the text, if known. */
  lang?: string;
}

const mimeOf = (path: string) => (/\.jpe?g$/i.test(path) ? "image/jpeg" : "image/png");

export function layoutToDocx(r: LayoutResult, media: Map<string, Uint8Array>, meta: DocMeta): Uint8Array {
  return writeDocx(r.blocks, media, { font: "Calibri", size: 11, title: meta.title, lang: meta.lang });
}

export function layoutToHtml(r: LayoutResult, media: Map<string, Uint8Array>, meta: DocMeta): string {
  const list: DocxMedia[] = [...media.entries()].map(([path, bytes]) => ({ path, name: path.split("/").pop()!, size: bytes.length, mime: mimeOf(path) }));
  return docxToHtml({ title: meta.title, blocks: r.blocks, media: list, read: (p) => media.get(p) ?? null }, { images: true, lang: meta.lang });
}

/** XHTML for a run of blocks (EPUB chapter bodies). */
export function blocksToXhtml(blocks: Block[], src: (path: string) => string | null, ids: Map<Block, string> = new Map()): string {
  const inline = (runs: Run[]) =>
    runs
      .map((r) => {
        if (r.image) {
          const s = src(r.image.path);
          return s ? `<img src="${escapeHtml(s)}" alt="${escapeHtml(r.image.alt)}"/>` : "";
        }
        let t = escapeHtml(r.text);
        if (r.mono) t = `<code>${t}</code>`;
        if (r.sup) t = `<sup>${t}</sup>`;
        if (r.sub) t = `<sub>${t}</sub>`;
        if (r.italic) t = `<em>${t}</em>`;
        if (r.bold) t = `<strong>${t}</strong>`;
        if (r.href) t = `<a href="${escapeHtml(r.href)}">${t}</a>`;
        return t;
      })
      .join("")
      .replace(/<\/(strong|em|code|sup|sub)><\1>/g, "");
  const out: string[] = [];
  const open: { ordered: boolean; level: number }[] = [];
  const closeTo = (level: number) => {
    while (open.length && open[open.length - 1]!.level >= level) out.push(open.pop()!.ordered ? "</li></ol>" : "</li></ul>");
  };
  for (const b of blocks) {
    if (b.type === "p" && b.list) {
      const { ordered, level } = b.list;
      while (open.length && open[open.length - 1]!.level > level) out.push(open.pop()!.ordered ? "</li></ol>" : "</li></ul>");
      const last = open[open.length - 1];
      if (last && last.level === level && last.ordered === ordered) out.push("</li><li>");
      else {
        if (last && last.level === level) out.push(open.pop()!.ordered ? "</li></ol>" : "</li></ul>");
        out.push(ordered ? "<ol><li>" : "<ul><li>");
        open.push({ ordered, level });
      }
      out.push(inline(b.runs));
      continue;
    }
    closeTo(0);
    if (b.type === "p") {
      const id = ids.get(b);
      const attrs = `${id ? ` id="${id}"` : ""}${b.align ? ` class="${b.align}"` : ""}`;
      const content = inline(b.runs);
      if (!content.trim()) continue;
      out.push(b.heading ? `<h${b.heading}${attrs}>${content}</h${b.heading}>` : b.runs.some((r) => r.image) ? `<p class="figure">${content}</p>` : `<p${attrs}>${content}</p>`);
    } else {
      out.push("<table>");
      for (const row of b.rows) out.push(`<tr>${row.cells.map((c) => `<td${c.span > 1 ? ` colspan="${c.span}"` : ""}>${blocksToXhtml(c.blocks, src)}</td>`).join("")}</tr>`);
      out.push("</table>");
    }
  }
  closeTo(0);
  return out.join("\n");
}

const EPUB_CSS =
  "body{margin:0 5%;line-height:1.45;font-family:serif}p{margin:0 0 .6em;text-align:justify}h1,h2,h3,h4,h5,h6{line-height:1.25;text-align:left}.center{text-align:center}.right{text-align:right}p.figure{text-align:center;text-indent:0}img{max-width:100%;height:auto}table{border-collapse:collapse;margin:1em 0}td{padding:.2em .5em;vertical-align:top;border-bottom:1px solid #ccc}code{font-family:monospace}\n";

export function layoutToEpub(r: LayoutResult, media: Map<string, Uint8Array>, meta: DocMeta & { labels: { contents: string; cover: string }; modified?: Date }): Uint8Array {
  // Chapters start at the top heading level used more than once; long stretches are split too.
  const headings = r.blocks.filter((b): b is Paragraph => b.type === "p" && b.heading > 0);
  const levels = [...new Set(headings.map((h) => h.heading))].sort((a, b) => a - b);
  const top = levels.find((l) => headings.filter((h) => h.heading === l).length >= 2) ?? levels[0] ?? 0;
  const groups: Block[][] = [];
  let cur: Block[] = [];
  for (const b of r.blocks) {
    const breaks = (b.type === "p" && top && b.heading === top && cur.some((x) => x.type !== "p" || !x.heading)) || cur.length >= 400;
    if (breaks && cur.length) {
      groups.push(cur);
      cur = [];
    }
    cur.push(b);
  }
  if (cur.length || !groups.length) groups.push(cur);

  const images = [...media.entries()].map(([path, bytes]) => ({ path: `images/${path.split("/").pop()}`, mime: mimeOf(path), bytes }));
  const imagePath = new Map([...media.keys()].map((p) => [p, `../images/${p.split("/").pop()}`]));
  const chapters: EpubChapterIn[] = [];
  const toc: EpubTocEntry[] = [];
  let hid = 0;
  groups.forEach((blocks, i) => {
    const file = `text/ch${String(i + 1).padStart(3, "0")}.xhtml`;
    const ids = new Map<Block, string>();
    let first = "";
    for (const b of blocks) {
      if (b.type !== "p" || !b.heading || b.heading > (top || 1) + 2) continue;
      const id = `h${++hid}`;
      ids.set(b, id);
      const title = b.runs.map((x) => x.text).join("").trim();
      first ||= title;
      if (title) toc.push({ file, id, title, level: Math.min(3, Math.max(1, b.heading - (top || 1) + 1)) });
    }
    chapters.push({ file, title: first || `${meta.title} ${i + 1}`, body: blocksToXhtml(blocks, (p) => imagePath.get(p) ?? null, ids) });
  });
  if (!toc.length) chapters.forEach((c) => toc.push({ file: c.file, id: "", title: c.title, level: 1 }));
  return packageEpub({
    title: meta.title,
    authors: meta.author ? [meta.author] : [],
    language: meta.lang ?? "und",
    uid: `urn:uuid:${uuidFrom(`${meta.title}|${r.blocks.length}|${r.stats.pages}`)}`,
    chapters,
    toc,
    images,
    css: EPUB_CSS,
    labels: meta.labels,
    modified: meta.modified,
  });
}
