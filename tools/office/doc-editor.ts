/**
 * The document editor's bridge between the shared document model (paragraphs, runs, lists,
 * tables, images) and the HTML of an editable page: blocks are drawn as plain, predictable HTML,
 * and whatever the page holds (typed, formatted or pasted) is read back through the HTML-to-DOCX
 * converter, so the editor only ever shows what the saved file will contain.
 */
import { ToolError } from "@/lib/validation/errors";
import { renderMarkdown } from "@/tools/dev/markup";
import { decodeText } from "@/tools/text/read-text-file";
import { readDoc } from "./doc";
import { readDocx, type Block, type DocxDocument, type Paragraph, type Run } from "./docx";
import { htmlToDocxModel, type HtmlConversion } from "./html-to-docx";
import { readOdt } from "./odt";
import { readRtf } from "./rtf";
import { ptCss } from "./text-size";
import { escapeHtml } from "./xml";

const BROWSER_IMAGES: Record<string, string> = { png: "image/png", jpeg: "image/jpeg", jpg: "image/jpeg", gif: "image/gif" };

function base64(b: Uint8Array) {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Image type from its first bytes (PNG, JPEG or GIF: what DOCX and ODT files can carry everywhere). */
export function imageMime(b: Uint8Array): string | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return BROWSER_IMAGES.png!;
  if (b[0] === 0xff && b[1] === 0xd8) return BROWSER_IMAGES.jpeg!;
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return BROWSER_IMAGES.gif!;
  return null;
}
export const dataUri = (b: Uint8Array, mime: string) => `data:${mime};base64,${base64(b)}`;

const safeHref = (href: string) => (/^(https?:|mailto:)/i.test(href.trim()) ? href.trim() : null);

function inline(runs: Run[], read: (path: string) => Uint8Array | null): string {
  let html = "";
  for (const r of runs) {
    if (r.image) {
      const bytes = read(r.image.path);
      const mime = bytes && imageMime(bytes);
      if (bytes && mime) html += `<img src="${dataUri(bytes, mime)}" alt="${escapeHtml(r.image.alt)}">`;
      continue;
    }
    let t = escapeHtml(r.text).replace(/\n/g, "<br>");
    if (r.mono) t = `<code>${t}</code>`;
    if (r.sup) t = `<sup>${t}</sup>`;
    if (r.sub) t = `<sub>${t}</sub>`;
    if (r.strike) t = `<s>${t}</s>`;
    if (r.underline) t = `<u>${t}</u>`;
    if (r.italic) t = `<i>${t}</i>`;
    if (r.bold) t = `<b>${t}</b>`;
    if (r.font) t = `<font face="${escapeHtml(r.font)}">${t}</font>`;
    if (r.color || r.highlight || r.size) t = `<span style="${[r.color && `color: #${r.color}`, r.highlight && `background-color: #${r.highlight}`, r.size && `font-size: ${ptCss(r.size)}`].filter(Boolean).join("; ")}">${t}</span>`;
    const href = r.href && safeHref(r.href);
    if (href) t = `<a href="${escapeHtml(href)}">${t}</a>`;
    html += t;
  }
  html = html.replace(/<\/(b|i|u|s|sup|sub|code)><\1>/g, "");
  // An empty paragraph keeps its height while it is edited.
  return html || "<br>";
}

/** HTML for the editable page: headings, paragraphs, quotes, code, nested lists, tables and images. */
export function blocksToEditorHtml(blocks: Block[], read: (path: string) => Uint8Array | null): string {
  const out: string[] = [];
  const render = (list: Block[], into: string[]) => {
    const open: { ordered: boolean; level: number }[] = [];
    let line = "";
    const closeAll = () => {
      while (open.length) line += open.pop()!.ordered ? "</li></ol>" : "</li></ul>";
      if (line) into.push(line);
      line = "";
    };
    for (let i = 0; i < list.length; i++) {
      const b = list[i]!;
      if (b.type === "p" && b.list) {
        const { ordered, level } = b.list;
        while (open.length && open[open.length - 1]!.level > level) line += open.pop()!.ordered ? "</li></ol>" : "</li></ul>";
        const last = open[open.length - 1];
        if (last && last.level === level && last.ordered === ordered) line += "</li><li>";
        else {
          if (last && last.level === level) line += open.pop()!.ordered ? "</li></ol>" : "</li></ul>";
          line += ordered ? "<ol><li>" : "<ul><li>";
          open.push({ ordered, level });
        }
        line += inline(b.runs, read);
        continue;
      }
      closeAll();
      if (b.type === "table") {
        let t = "<table><tbody>";
        for (const row of b.rows) {
          t += "<tr>";
          for (const cell of row.cells) {
            const inner: string[] = [];
            render(cell.blocks, inner);
            t += `<td${cell.span > 1 ? ` colspan="${cell.span}"` : ""}>${inner.join("") || "<br>"}</td>`;
          }
          t += "</tr>";
        }
        into.push(t + "</tbody></table>");
        continue;
      }
      const style = b.align ? ` style="text-align: ${b.align}"` : "";
      if (b.code) {
        // Consecutive code paragraphs are one preformatted block.
        const lines = [b];
        while (list[i + 1]?.type === "p" && (list[i + 1] as Paragraph).code && !(list[i + 1] as Paragraph).list) lines.push(list[++i] as Paragraph);
        into.push(`<pre>${lines.map((p) => escapeHtml(p.runs.map((r) => r.text).join(""))).join("\n")}</pre>`);
      } else if (b.quote) {
        const paras = [b];
        while (list[i + 1]?.type === "p" && (list[i + 1] as Paragraph).quote && !(list[i + 1] as Paragraph).list) paras.push(list[++i] as Paragraph);
        into.push(`<blockquote>${paras.map((p) => `<p${p.align ? ` style="text-align: ${p.align}"` : ""}>${inline(p.runs, read)}</p>`).join("")}</blockquote>`);
      } else if (b.heading) into.push(`<h${b.heading}${style}>${inline(b.runs, read)}</h${b.heading}>`);
      else into.push(`<p${style}>${inline(b.runs, read)}</p>`);
    }
    closeAll();
  };
  render(blocks, out);
  return out.join("") || "<p><br></p>";
}

/** The document an editable page holds, as the DOCX and ODT writers take it. */
export function editorHtmlToModel(html: string): HtmlConversion {
  const doc = htmlToDocxModel(`<!DOCTYPE html><html><body>${html}</body></html>`);
  // Browsers draw nothing for a line break at the end of a block: it is how an empty paragraph
  // keeps its height. Without it, "<p><br></p>" is an empty paragraph, as in Word.
  const tidy = (blocks: Block[], inCell: boolean): Block[] => {
    for (const b of blocks) {
      if (b.type === "table") {
        for (const row of b.rows) for (const cell of row.cells) cell.blocks = tidy(cell.blocks, true);
        continue;
      }
      const last = b.runs[b.runs.length - 1];
      if (last && !last.image && last.text.endsWith("\n")) {
        last.text = last.text.slice(0, -1);
        if (!last.text) b.runs.pop();
      }
    }
    const only = blocks[0];
    return inCell && blocks.length === 1 && only!.type === "p" && !only!.list && !only!.runs.length ? [] : blocks;
  };
  doc.blocks = tidy(doc.blocks, false);
  return doc;
}

/**
 * Pasted HTML (from Word, a web page or another editor) reduced to what the document can hold:
 * styles, scripts, classes and unsupported elements are dropped.
 */
export function cleanHtml(html: string): string {
  const doc = htmlToDocxModel(html);
  return blocksToEditorHtml(doc.blocks, (p) => doc.media.get(p) ?? null);
}

/**
 * A document file as editable HTML, its title and its text size and font when the file gives them: DOCX and
 * ODT (told apart by content when the name is wrong), Word 97–2003 DOC, RTF, HTML, Markdown and
 * plain text, one paragraph a line.
 */
export function loadDocument(bytes: Uint8Array, fileName: string): { html: string; title: string; size?: number; font?: string } {
  const name = fileName.toLowerCase();
  const fromDoc = (doc: DocxDocument) => ({ html: blocksToEditorHtml(doc.blocks, doc.read), title: doc.title, ...(doc.size ? { size: doc.size } : {}), ...(doc.font ? { font: doc.font } : {}) });
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const [first, second] = name.endsWith(".odt") ? [readOdt, readDocx] : [readDocx, readOdt];
    try {
      return fromDoc(first(bytes));
    } catch (e) {
      if (!(e instanceof ToolError && e.code === "wrong_format")) throw e;
      return fromDoc(second(bytes));
    }
  }
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) return fromDoc(readDoc(bytes));
  if (bytes[0] === 0x7b && String.fromCharCode(...bytes.subarray(0, 5)) === "{\\rtf") return fromDoc(readRtf(bytes));
  const decoded = decodeText(bytes);
  if (!decoded.ok) throw new ToolError("wrong_format");
  const text = decoded.text;
  if (/\.(html?|xhtml)$/.test(name)) return { html: cleanHtml(text), title: htmlToDocxModel(text).title };
  if (/\.(md|markdown)$/.test(name)) return { html: cleanHtml(renderMarkdown(text, { remoteImages: "link" }).html), title: "" };
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n?|\n/);
  return { html: lines.map((line) => `<p>${line ? escapeHtml(line) : "<br>"}</p>`).join(""), title: "" };
}

/**
 * Words and characters of the page's text (its innerText): line breaks, and the tabs a browser
 * puts between table cells, are not characters of the document.
 */
export function documentStats(text: string): { words: number; characters: number } {
  const words = text.match(/[\p{L}\p{N}]+(?:['’.-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
  return { words, characters: [...text.replace(/[\n\t]/g, "")].length };
}
