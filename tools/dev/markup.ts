/**
 * HTML formatter and minifier, SQL formatter and a Markdown renderer (own code, unit-tested).
 * The HTML tools only change whitespace and comments; tags, attributes and text stay as written.
 */
import { minifyCss } from "./css";

/* =============================== HTML =============================== */

export type HtmlErrorReason = "unclosed_comment" | "unclosed_tag";

export class HtmlSyntaxError extends Error {
  constructor(
    readonly reason: HtmlErrorReason,
    readonly line: number,
  ) {
    super(`${reason} at line ${line}`);
  }
}

type HtmlToken =
  | { kind: "text"; text: string }
  | { kind: "comment"; text: string }
  | { kind: "doctype"; text: string }
  | { kind: "open"; name: string; attrs: string[]; selfClosing: boolean }
  | { kind: "close"; name: string };

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
/** Elements whose content is kept byte for byte. */
const RAW = new Set(["script", "style", "pre", "textarea"]);
const INLINE = new Set(["a", "abbr", "b", "bdi", "bdo", "br", "button", "cite", "code", "data", "del", "dfn", "em", "i", "img", "input", "ins", "kbd", "label", "mark", "meter", "output", "progress", "q", "s", "samp", "select", "small", "span", "strong", "sub", "sup", "time", "u", "var", "wbr", "svg"]);
/** Opening the key closes an open element of one of these names first (implied end tags). */
const IMPLIED: Record<string, string[]> = {
  li: ["li"],
  dt: ["dt", "dd"],
  dd: ["dt", "dd"],
  tr: ["tr", "td", "th"],
  td: ["td", "th"],
  th: ["td", "th"],
  option: ["option"],
  thead: ["tbody", "tfoot"],
  tbody: ["thead", "tbody", "tfoot"],
  tfoot: ["thead", "tbody"],
};
const P_CLOSERS = new Set(["address", "article", "aside", "blockquote", "details", "div", "dl", "fieldset", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "main", "nav", "ol", "p", "pre", "section", "table", "ul"]);

const lineAt = (src: string, i: number) => src.slice(0, i).split("\n").length;

/** Splits "a=1 b='x y' c" into raw attribute strings, keeping each value's quotes. */
function splitAttrs(s: string): string[] {
  const out: string[] = [];
  const re = /([^\s"'=<>/]+|\/)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m[1] === "/") continue;
    out.push(m[2] !== undefined ? `${m[1]}=${m[2]}` : m[1]!);
  }
  return out;
}

export function tokenizeHtml(src: string): HtmlToken[] {
  const out: HtmlToken[] = [];
  let i = 0;
  let text = "";
  const flush = () => {
    if (text) out.push({ kind: "text", text });
    text = "";
  };
  while (i < src.length) {
    const c = src[i];
    if (c !== "<") {
      const next = src.indexOf("<", i);
      text += src.slice(i, next < 0 ? src.length : next);
      i = next < 0 ? src.length : next;
      continue;
    }
    if (src.startsWith("<!--", i)) {
      const endAt = src.indexOf("-->", i + 4);
      if (endAt < 0) throw new HtmlSyntaxError("unclosed_comment", lineAt(src, i));
      flush();
      out.push({ kind: "comment", text: src.slice(i, endAt + 3) });
      i = endAt + 3;
      continue;
    }
    if (/^<![a-z]/i.test(src.slice(i, i + 3)) || src.startsWith("<?", i)) {
      const endAt = src.indexOf(">", i);
      if (endAt < 0) throw new HtmlSyntaxError("unclosed_tag", lineAt(src, i));
      flush();
      out.push({ kind: "doctype", text: src.slice(i, endAt + 1).replace(/\s+/g, " ") });
      i = endAt + 1;
      continue;
    }
    const tag = /^<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)/.exec(src.slice(i, i + 80));
    if (!tag) {
      text += "<";
      i++;
      continue;
    }
    // Find the closing ">" outside quotes.
    let j = i + tag[0].length;
    let quote = "";
    for (; j < src.length; j++) {
      const ch = src[j];
      if (quote) {
        if (ch === quote) quote = "";
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === ">") break;
    }
    if (j >= src.length) throw new HtmlSyntaxError("unclosed_tag", lineAt(src, i));
    flush();
    const inner = src.slice(i + tag[0].length, j);
    const name = tag[2]!;
    if (tag[1]) out.push({ kind: "close", name });
    else {
      out.push({ kind: "open", name, attrs: splitAttrs(inner), selfClosing: /\/\s*$/.test(inner) });
      const lower = name.toLowerCase();
      if (RAW.has(lower)) {
        // Raw content runs to the matching close tag.
        const re = new RegExp(`</${lower}\\s*>`, "i");
        const rest = src.slice(j + 1);
        const m = re.exec(rest);
        const content = m ? rest.slice(0, m.index) : rest;
        if (content) out.push({ kind: "text", text: content });
        if (m) out.push({ kind: "close", name: rest.slice(m.index + 2, m.index + 2 + lower.length) });
        i = j + 1 + (m ? m.index + m[0].length : rest.length);
        continue;
      }
    }
    i = j + 1;
  }
  flush();
  return out;
}

interface HtmlElement {
  type: "element";
  name: string;
  lower: string;
  attrs: string[];
  children: HtmlNode[];
  /** Whether the source had an end tag (we never add one). */
  closed: boolean;
  selfClosing: boolean;
  closeName: string;
}
type HtmlNode = HtmlElement | { type: "text"; text: string } | { type: "comment"; text: string } | { type: "doctype"; text: string };

export function parseHtml(src: string): HtmlNode[] {
  const root: HtmlElement = { type: "element", name: "", lower: "", attrs: [], children: [], closed: true, selfClosing: false, closeName: "" };
  const stack: HtmlElement[] = [root];
  const top = () => stack[stack.length - 1]!;
  for (const t of tokenizeHtml(src)) {
    if (t.kind === "text") top().children.push({ type: "text", text: t.text });
    else if (t.kind === "comment" || t.kind === "doctype") top().children.push({ type: t.kind, text: t.text });
    else if (t.kind === "open") {
      const lower = t.name.toLowerCase();
      const implied = IMPLIED[lower];
      if (implied && implied.includes(top().lower)) stack.pop();
      else if (P_CLOSERS.has(lower) && top().lower === "p") stack.pop();
      const el: HtmlElement = { type: "element", name: t.name, lower, attrs: t.attrs, children: [], closed: false, selfClosing: t.selfClosing, closeName: t.name };
      top().children.push(el);
      if (!VOID.has(lower) && !t.selfClosing) stack.push(el);
    } else {
      const lower = t.name.toLowerCase();
      const at = stack.map((e) => e.lower).lastIndexOf(lower);
      if (at > 0) {
        stack[at]!.closed = true;
        stack[at]!.closeName = t.name;
        stack.length = at;
      }
    }
  }
  return root.children;
}

const openTag = (e: HtmlElement) => `<${e.name}${e.attrs.length ? " " + e.attrs.join(" ") : ""}${e.selfClosing ? " /" : ""}>`;
const closeTag = (e: HtmlElement) => (e.closed ? `</${e.closeName}>` : "");

function isInline(n: HtmlNode): boolean {
  if (n.type === "text") return true;
  if (n.type !== "element") return false;
  return INLINE.has(n.lower) && n.children.every(isInline);
}

function inlineText(nodes: HtmlNode[]): string {
  return nodes
    .map((n) => (n.type === "text" ? n.text.replace(/\s+/g, " ") : n.type === "element" ? openTag(n) + inlineText(n.children) + closeTag(n) : n.text))
    .join("");
}

export interface HtmlFormatOptions {
  indent: 2 | 4 | "tab";
  /** Longest line for putting a block element and its inline content on one line. */
  lineWidth: number;
}

export function formatHtml(src: string, o: HtmlFormatOptions): string {
  const unit = o.indent === "tab" ? "\t" : " ".repeat(o.indent);
  const lines: string[] = [];
  const put = (depth: number, s: string) => lines.push(unit.repeat(depth) + s);
  function print(nodes: HtmlNode[], depth: number) {
    let run: HtmlNode[] = [];
    const flush = () => {
      const s = inlineText(run).trim();
      if (s) put(depth, s);
      run = [];
    };
    for (const n of nodes) {
      if (isInline(n)) {
        run.push(n);
        continue;
      }
      flush();
      if (n.type !== "element") {
        put(depth, n.text.trim());
        continue;
      }
      if (VOID.has(n.lower) || n.selfClosing) {
        put(depth, openTag(n));
        continue;
      }
      if (RAW.has(n.lower)) {
        const content = n.children.map((c) => (c.type === "text" ? c.text : "")).join("");
        put(depth, openTag(n) + content + closeTag(n));
        continue;
      }
      const inner = n.children.every(isInline) ? inlineText(n.children).trim() : null;
      const one = inner !== null ? openTag(n) + inner + closeTag(n) : "";
      if (inner !== null && unit.length * depth + one.length <= o.lineWidth) {
        put(depth, one);
        continue;
      }
      put(depth, openTag(n));
      print(n.children, depth + 1);
      if (n.closed) put(depth, closeTag(n));
    }
    flush();
  }
  print(parseHtml(src), 0);
  return lines.join("\n") + (lines.length ? "\n" : "");
}

export interface HtmlMinifyOptions {
  removeComments: boolean;
  /** Minify the CSS inside <style> elements. */
  minifyStyles: boolean;
}

export function minifyHtml(src: string, o: HtmlMinifyOptions): string {
  const nodes = parseHtml(src);
  function out(list: HtmlNode[], parentRaw: boolean): string {
    let s = "";
    list.forEach((n, i) => {
      if (n.type === "text") {
        if (parentRaw) {
          s += n.text;
          return;
        }
        let t = n.text.replace(/\s+/g, " ");
        // Whitespace next to a block boundary never renders.
        const prev = list[i - 1];
        const next = list[i + 1];
        const blockBefore = !prev || !isInline(prev);
        const blockAfter = !next || !isInline(next);
        if (blockBefore) t = t.replace(/^ /, "");
        if (blockAfter) t = t.replace(/ $/, "");
        s += t;
      } else if (n.type === "comment") {
        // Conditional comments carry markup for old browsers; licence comments start with <!--!.
        if (!o.removeComments || /^<!--\[if|^<!--!/.test(n.text)) s += n.text;
      } else if (n.type === "doctype") s += n.text;
      else {
        s += openTag(n);
        if (n.lower === "style" && o.minifyStyles) {
          const css = n.children.map((c) => (c.type === "text" ? c.text : "")).join("");
          try {
            s += minifyCss(css, { keepLicense: true, removeEmpty: true });
          } catch {
            s += css;
          }
        } else s += out(n.children, RAW.has(n.lower));
        s += closeTag(n);
      }
    });
    return s;
  }
  return out(nodes, false);
}

export function htmlStats(src: string): { elements: number; comments: number } {
  let elements = 0;
  let comments = 0;
  const walk = (list: HtmlNode[]) =>
    list.forEach((n) => {
      if (n.type === "element") {
        elements++;
        walk(n.children);
      } else if (n.type === "comment") comments++;
    });
  walk(parseHtml(src));
  return { elements, comments };
}

/* =============================== SQL =============================== */

type SqlToken = { kind: "word" | "string" | "ident" | "number" | "op" | "comma" | "open" | "close" | "semi" | "dot" | "line_comment" | "block_comment"; text: string; space?: boolean };

const SQL_KEYWORDS = new Set(
  `add all alter and any as asc between by case cast check column constraint create cross database default delete desc distinct drop else end exists false fetch first foreign from full group having if ilike in index inner insert interval into is join key left like limit natural not null nulls offset on or order outer over partition primary references replace returning right rows select set table then to true truncate union unique update using values view when where window with recursive except intersect lateral only next row filter`.split(
    " ",
  ),
);
const FUNCTION_LIKE = new Set(["count", "sum", "avg", "min", "max", "coalesce", "nullif", "cast", "left", "right", "replace"]);

/** Clauses that start a new line, longest first so "group by" wins over "group". */
const CLAUSES = [
  "insert into",
  "delete from",
  "group by",
  "order by",
  "partition by",
  "union all",
  "with recursive",
  "select distinct",
  "select",
  "from",
  "where",
  "having",
  "limit",
  "offset",
  "fetch",
  "union",
  "except",
  "intersect",
  "values",
  "update",
  "set",
  "returning",
  "with",
  "window",
];
const JOINS = ["left outer join", "right outer join", "full outer join", "left join", "right join", "full join", "inner join", "cross join", "natural join", "join"];

export function tokenizeSql(src: string): SqlToken[] {
  const out: SqlToken[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    const rest = src.slice(i);
    let m: RegExpExecArray | null;
    if (/\s/.test(c)) i++;
    else if (rest.startsWith("--") || c === "#") {
      const e = src.indexOf("\n", i);
      const text = src.slice(i, e < 0 ? src.length : e).trimEnd();
      out.push({ kind: "line_comment", text });
      i = e < 0 ? src.length : e;
    } else if (rest.startsWith("/*")) {
      const e = src.indexOf("*/", i + 2);
      const text = src.slice(i, e < 0 ? src.length : e + 2);
      out.push({ kind: "block_comment", text });
      i += text.length;
    } else if (c === "'" || c === '"' || c === "`") {
      // A doubled quote escapes itself; backslash escapes are kept as written.
      let j = i + 1;
      while (j < src.length) {
        if (src[j] === "\\" && c === "'") j += 2;
        else if (src[j] === c && src[j + 1] === c) j += 2;
        else if (src[j] === c) break;
        else j++;
      }
      out.push({ kind: c === "'" ? "string" : "ident", text: src.slice(i, j + 1) });
      i = j + 1;
    } else if (c === "[") {
      const e = src.indexOf("]", i);
      const text = src.slice(i, e < 0 ? src.length : e + 1);
      out.push({ kind: "ident", text });
      i += text.length;
    } else if ((m = /^(?:\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)/i.exec(rest))) {
      out.push({ kind: "number", text: m[0] });
      i += m[0].length;
    } else if ((m = /^[\p{L}_@$:][\p{L}\p{N}_$]*/u.exec(rest)) && !rest.startsWith("::")) {
      out.push({ kind: "word", text: m[0] });
      i += m[0].length;
    } else if (c === "," || c === "(" || c === ")" || c === ";" || c === ".") {
      const kind = ({ ",": "comma", "(": "open", ")": "close", ";": "semi", ".": "dot" } as const)[c];
      out.push({ kind, text: c, ...(c === "(" ? { space: i > 0 && /\s/.test(src[i - 1]!) } : {}) });
      i++;
    } else if ((m = /^(?:::|<>|!=|<=|>=|\|\||->>|->|=>|[-+*/%=<>!~^&|?])/.exec(rest))) {
      out.push({ kind: "op", text: m[0] });
      i += m[0].length;
    } else {
      out.push({ kind: "op", text: c });
      i++;
    }
  }
  return out;
}

export interface SqlFormatOptions {
  indent: 2 | 4 | "tab";
  keywordCase: "upper" | "lower" | "preserve";
}

export function formatSql(src: string, o: SqlFormatOptions): string {
  const toks = tokenizeSql(src);
  const unit = o.indent === "tab" ? "\t" : " ".repeat(o.indent);
  const lines: string[] = [];
  let cur = "";
  let curDepth = 0;
  const newline = (depth: number) => {
    if (cur.trim()) lines.push(unit.repeat(curDepth) + cur.trim());
    cur = "";
    curDepth = depth;
  };
  const kw = (s: string) => (o.keywordCase === "upper" ? s.toUpperCase() : o.keywordCase === "lower" ? s.toLowerCase() : s);
  // One frame per open parenthesis: subqueries indent, other groups stay inline.
  const frames: { sub: boolean; base: number }[] = [];
  let base = 0;
  let betweenPending = false;
  let prev: SqlToken | null = null;
  const words = (k: number, n: number) =>
    toks
      .slice(k, k + n)
      .map((t) => (t.kind === "word" ? t.text.toLowerCase() : "\0"))
      .join(" ");
  const write = (text: string, t: SqlToken) => {
    const p = prev;
    const noSpace =
      !cur ||
      t.kind === "comma" ||
      t.kind === "close" ||
      t.kind === "semi" ||
      t.kind === "dot" ||
      p?.kind === "dot" ||
      p?.kind === "open" ||
      (t.kind === "op" && t.text === "::") ||
      (p?.kind === "op" && p.text === "::") ||
      // "count(" and "my_func(" stay together; "t (a, b)" keeps the space it was written with.
      (t.kind === "open" && p !== null && (FUNCTION_LIKE.has(p.text.toLowerCase()) || ((p.kind === "ident" || (p.kind === "word" && !SQL_KEYWORDS.has(p.text.toLowerCase()))) && !t.space)));
    cur += (noSpace ? "" : " ") + text;
  };

  for (let k = 0; k < toks.length; k++) {
    const t = toks[k]!;
    if (t.kind === "word") {
      const clause = CLAUSES.find((c) => words(k, c.split(" ").length) === c);
      const join = JOINS.find((c) => words(k, c.split(" ").length) === c);
      if (clause) {
        const n = clause.split(" ").length;
        const text = toks
          .slice(k, k + n)
          .map((x) => kw(x.text))
          .join(" ");
        newline(base);
        write(text, t);
        newline(base + 1);
        k += n - 1;
        prev = toks[k]!;
        continue;
      }
      if (join) {
        const n = join.split(" ").length;
        newline(base + 1);
        write(
          toks
            .slice(k, k + n)
            .map((x) => kw(x.text))
            .join(" "),
          t,
        );
        k += n - 1;
        prev = toks[k]!;
        continue;
      }
      const lower = t.text.toLowerCase();
      if (lower === "between") betweenPending = true;
      if ((lower === "and" || lower === "or") && !frames.some((f) => !f.sub && f.base === base)) {
        if (lower === "and" && betweenPending) betweenPending = false;
        else {
          newline(base + 1);
          write(kw(t.text), t);
          prev = t;
          continue;
        }
      }
      write(SQL_KEYWORDS.has(lower) ? kw(t.text) : t.text, t);
    } else if (t.kind === "open") {
      const next = toks[k + 1];
      const sub = next?.kind === "word" && /^(select|with)$/i.test(next.text);
      write("(", t);
      frames.push({ sub, base });
      if (sub) base = curDepth + 1;
    } else if (t.kind === "close") {
      const f = frames.pop();
      if (f?.sub) {
        base = f.base;
        newline(base + 1);
      }
      write(")", t);
    } else if (t.kind === "comma") {
      write(",", t);
      const inGroup = frames.length > 0 && !frames[frames.length - 1]!.sub;
      if (!inGroup) newline(base + 1);
    } else if (t.kind === "semi") {
      write(";", t);
      newline(0);
      lines.push("");
      base = 0;
      frames.length = 0;
    } else if (t.kind === "line_comment") {
      write(t.text, t);
      newline(curDepth);
    } else write(t.text, t);
    prev = t;
  }
  newline(0);
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  return lines.join("\n") + (lines.length ? "\n" : "");
}

/* ============================= Markdown ============================= */

const escHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Only web, mail, phone, in-page and relative links; javascript: and other schemes are dropped. */
export function safeUrl(url: string, image = false): string | null {
  // Browsers drop tabs, newlines and other control characters from URLs, so "java\tscript:" is javascript:.
  const u = url.trim().replace(/^<|>$/g, "").replace(/[\u0000-\u001f\u007f]/g, "").trim();
  // Raster data: images are allowed for <img> only (not SVG, and never as a link).
  if (image && /^data:image\/(?:png|jpe?g|gif|webp|avif);/i.test(u)) return u;
  if (/^(?:https?:|mailto:|tel:)/i.test(u) || /^[#/?.]/.test(u)) return u;
  // Anything with a colon before the first /, ? or # names a scheme.
  if (/^[^/?#]*:/.test(u)) return null;
  return u;
}

export interface MarkdownOptions {
  /**
   * Remote images are replaced by a link in the preview so that viewing never contacts another
   * server; only data: images are shown. The exported HTML keeps the original <img>.
   */
  remoteImages: "link" | "keep";
  /** Accessible names for task-list checkboxes: done, not done. */
  taskLabels?: [string, string];
}

function findClose(s: string, from: number, open: string, close: string): number {
  let depth = 0;
  for (let i = from; i < s.length; i++) {
    if (s[i] === "\\") {
      i++;
      continue;
    }
    if (s[i] === open) depth++;
    else if (s[i] === close) {
      if (depth === 0) return i;
      depth--;
    }
  }
  return -1;
}

export function renderInline(s: string, o: MarkdownOptions): string {
  let out = "";
  let i = 0;
  while (i < s.length) {
    const c = s[i]!;
    const rest = s.slice(i);
    let m: RegExpExecArray | null;
    if (c === "\\" && i + 1 < s.length && /[!-/:-@[-`{-~]/.test(s[i + 1]!)) {
      out += escHtml(s[i + 1]!);
      i += 2;
    } else if (c === "\\" && s[i + 1] === "\n") {
      out += "<br>\n";
      i += 2;
    } else if (c === "`") {
      const run = /^`+/.exec(rest)![0];
      const end = s.indexOf(run, i + run.length);
      if (end < 0) {
        out += run;
        i += run.length;
        continue;
      }
      let code = s.slice(i + run.length, end).replace(/\n/g, " ");
      if (/^ .*[^ ].* $/.test(code)) code = code.slice(1, -1);
      out += `<code>${escHtml(code)}</code>`;
      i = end + run.length;
    } else if ((c === "!" && s[i + 1] === "[") || c === "[") {
      const img = c === "!";
      const start = i + (img ? 2 : 1);
      const close = findClose(s, start, "[", "]");
      const target = close >= 0 && s[close + 1] === "(" ? /^\(\s*(<[^>]*>|(?:[^\s()]|\([^\s()]*\))*)(?:\s+(?:"([^"]*)"|'([^']*)'))?\s*\)/.exec(s.slice(close + 1)) : null;
      if (!target) {
        out += escHtml(img ? "![" : "[");
        i = start;
        continue;
      }
      const label = s.slice(start, close);
      const url = safeUrl(target[1]!, img);
      const title = target[2] ?? target[3];
      const t = title ? ` title="${escHtml(title)}"` : "";
      if (img) {
        const alt = escHtml(label.replace(/[*_`[\]]/g, ""));
        if (url && (o.remoteImages === "keep" || /^data:image\//i.test(url))) out += `<img src="${escHtml(url)}" alt="${alt}"${t}>`;
        else if (url) out += `<a href="${escHtml(url)}" class="md-image-link">🖼 ${alt || escHtml(url)}</a>`;
        else out += alt;
      } else {
        const inner = renderInline(label, o);
        out += url ? `<a href="${escHtml(url)}"${t}>${inner}</a>` : inner;
      }
      i = close + 1 + target[0].length;
    } else if (c === "<" && (m = /^<((?:https?:\/\/|mailto:)[^\s<>]+|[^\s<>@]+@[^\s<>@]+\.[a-z]{2,})>/i.exec(rest))) {
      const href = m[1]!.includes("@") && !/^mailto:/i.test(m[1]!) && !/^https?:/i.test(m[1]!) ? `mailto:${m[1]}` : m[1]!;
      out += `<a href="${escHtml(href)}">${escHtml(m[1]!)}</a>`;
      i += m[0].length;
    } else if ((c === "h" || c === "w") && /(?:^|[\s(])$/.test(s.slice(0, i)) && (m = /^(?:https?:\/\/|www\.)[^\s<]+/i.exec(rest))) {
      const url = m[0].replace(/[.,:;!?)'"]+$/, "");
      out += `<a href="${escHtml(/^www\./i.test(url) ? `https://${url}` : url)}">${escHtml(url)}</a>`;
      i += url.length;
    } else if ((c === "*" || c === "_" || c === "~") && (m = /^(\*\*|__|~~|\*|_)/.exec(rest))) {
      const d = m[1]!;
      const leftOk = !/\s/.test(s[i + d.length] ?? " ");
      // Intraword underscores (snake_case) are not emphasis.
      const wordBefore = /[\p{L}\p{N}]/u.test(s[i - 1] ?? "");
      let end = -1;
      if (leftOk && !(d[0] === "_" && wordBefore)) {
        for (let j = i + d.length + 1; j <= s.length - d.length; j++) {
          if (s[j - 1] === "\\") continue;
          if (s.startsWith(d, j) && !/\s/.test(s[j - 1]!) && !(d.length === 1 && s[j + 1] === d) && !(d[0] === "_" && /[\p{L}\p{N}]/u.test(s[j + d.length] ?? ""))) {
            // Skip over code spans so `a*b` does not close emphasis.
            const between = s.slice(i + d.length, j);
            if ((between.match(/`/g)?.length ?? 0) % 2 === 0) {
              end = j;
              break;
            }
          }
        }
      }
      if (end < 0) {
        out += escHtml(d);
        i += d.length;
        continue;
      }
      const tag = d === "~~" ? "del" : d.length === 2 ? "strong" : "em";
      out += `<${tag}>${renderInline(s.slice(i + d.length, end), o)}</${tag}>`;
      i = end + d.length;
    } else if (c === " " && (m = /^ {2,}\n/.exec(rest))) {
      out += "<br>\n";
      i += m[0].length;
    } else {
      const next = s.slice(i + 1).search(/[\\`![<*_~ hw]/);
      const chunk = next < 0 ? s.slice(i) : s.slice(i, i + 1 + next);
      out += escHtml(chunk);
      i += chunk.length;
    }
  }
  return out;
}

const RE = {
  fence: /^( {0,3})(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/,
  atx: /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/,
  hr: /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/,
  quote: /^ {0,3}> ?/,
  item: /^( {0,3})([-*+]|\d{1,9}[.)])(?:([ \t]+)(.*)|$)/,
  setext: /^ {0,3}(=+|-+)[ \t]*$/,
  tableDelim: /^ *\|? *:?-+:? *(?:\| *:?-+:? *)*\|? *$/,
  indented: /^(?: {4}|\t)/,
};

function splitRow(line: string): string[] {
  let l = line.trim();
  if (l.startsWith("|")) l = l.slice(1);
  if (l.endsWith("|") && !l.endsWith("\\|")) l = l.slice(0, -1);
  const cells: string[] = [];
  let cell = "";
  for (let i = 0; i < l.length; i++) {
    if (l[i] === "\\" && l[i + 1] === "|") {
      cell += "|";
      i++;
    } else if (l[i] === "|") {
      cells.push(cell.trim());
      cell = "";
    } else cell += l[i];
  }
  cells.push(cell.trim());
  return cells;
}

export interface MarkdownResult {
  html: string;
  headings: { level: number; text: string; id: string }[];
}

/** Renders CommonMark-style Markdown with GitHub tables, task lists, strikethrough and autolinks. Raw HTML is shown as text. */
export function renderMarkdown(src: string, o: MarkdownOptions): MarkdownResult {
  const headings: MarkdownResult["headings"] = [];
  const ids = new Map<string, number>();
  const slugId = (text: string) => {
    const base =
      text
        .toLowerCase()
        .replace(/<[^>]+>/g, "")
        .replace(/&[a-z]+;|&#\d+;/g, "")
        .replace(/[^\p{L}\p{N}\s-]/gu, "")
        .trim()
        .replace(/\s+/g, "-") || "section";
    const n = ids.get(base) ?? 0;
    ids.set(base, n + 1);
    return n ? `${base}-${n}` : base;
  };
  const heading = (level: number, raw: string) => {
    const inner = renderInline(raw.trim(), o);
    const text = inner.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');
    const id = slugId(text);
    headings.push({ level, text, id });
    return `<h${level} id="${escHtml(id)}">${inner}</h${level}>`;
  };
  const startsBlock = (l: string) => RE.fence.test(l) || RE.atx.test(l) || RE.hr.test(l) || RE.quote.test(l) || /^ {0,3}(?:[-*+]|1[.)])[ \t]+\S/.test(l);

  function blocks(lines: string[], tight: boolean): string {
    const out: string[] = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i]!;
      let m: RegExpExecArray | null;
      if (!line.trim()) {
        i++;
        continue;
      }
      if ((m = RE.fence.exec(line))) {
        const indent = m[1]!.length;
        const fence = m[2]!;
        const lang = m[3]!;
        const body: string[] = [];
        i++;
        while (i < lines.length && !new RegExp(`^ {0,3}${fence[0] === "`" ? "`" : "~"}{${fence.length},}\\s*$`).test(lines[i]!)) {
          body.push(lines[i]!.replace(new RegExp(`^ {0,${indent}}`), ""));
          i++;
        }
        i++;
        const cls = lang ? ` class="language-${escHtml(lang)}"` : "";
        out.push(`<pre><code${cls}>${escHtml(body.join("\n"))}${body.length ? "\n" : ""}</code></pre>`);
        continue;
      }
      if ((m = RE.atx.exec(line))) {
        out.push(heading(m[1]!.length, m[2] ?? ""));
        i++;
        continue;
      }
      if (RE.hr.test(line)) {
        out.push("<hr>");
        i++;
        continue;
      }
      if (RE.quote.test(line)) {
        const body: string[] = [];
        while (i < lines.length && lines[i]!.trim() && (RE.quote.test(lines[i]!) || (body.length && !startsBlock(lines[i]!)))) {
          body.push(lines[i]!.replace(RE.quote, ""));
          i++;
        }
        out.push(`<blockquote>\n${blocks(body, false)}\n</blockquote>`);
        continue;
      }
      if ((m = RE.item.exec(line))) {
        const ordered = /\d/.test(m[2]!);
        const marker = m[2]!.slice(-1);
        const items: string[][] = [];
        let loose = false;
        let sawBlank = false;
        const start = ordered ? parseInt(m[2]!, 10) : 1;
        while (i < lines.length) {
          const im = RE.item.exec(lines[i]!);
          if (!im || /\d/.test(im[2]!) !== ordered || im[2]!.slice(-1) !== marker) break;
          if (sawBlank) loose = true;
          const spaces = im[3] ?? " ";
          const width = im[1]!.length + im[2]!.length + (spaces.length > 4 ? 1 : spaces.length);
          const body = [im[4] !== undefined ? (spaces.length > 4 ? " ".repeat(spaces.length - 1) : "") + im[4] : ""];
          i++;
          sawBlank = false;
          while (i < lines.length) {
            const l = lines[i]!;
            if (!l.trim()) {
              body.push("");
              sawBlank = true;
              i++;
              continue;
            }
            const indent = /^ */.exec(l)![0].length;
            if (indent >= width) {
              // A blank line between two blocks of one item makes the list loose.
              if (sawBlank) loose = true;
              body.push(l.slice(width));
              sawBlank = false;
              i++;
            } else if (!sawBlank && !startsBlock(l) && !RE.item.test(l)) {
              body.push(l.trim());
              i++;
            } else break;
          }
          while (body.length && !body[body.length - 1]!.trim()) body.pop();
          items.push(body);
          if (sawBlank && !(i < lines.length && RE.item.test(lines[i]!))) break;
        }
        const tag = ordered ? "ol" : "ul";
        const startAttr = ordered && start !== 1 ? ` start="${start}"` : "";
        const lis = items.map((body) => {
          let first = body[0] ?? "";
          let task = "";
          const tm = /^\[([ xX])\][ \t]+/.exec(first);
          if (tm) {
            const [doneLabel, todoLabel] = o.taskLabels ?? ["Done", "Not done"];
            task = `<input type="checkbox" disabled${tm[1] !== " " ? ` checked aria-label="${escHtml(doneLabel)}"` : ` aria-label="${escHtml(todoLabel)}"`}> `;
            first = first.slice(tm[0].length);
          }
          const inner = blocks([first, ...body.slice(1)], !loose);
          return `<li${task ? ' class="task-list-item"' : ""}>${task}${inner}</li>`;
        });
        out.push(`<${tag}${startAttr}${items.some((b) => /^\[[ xX]\][ \t]/.test(b[0] ?? "")) ? ' class="contains-task-list"' : ""}>\n${lis.join("\n")}\n</${tag}>`);
        continue;
      }
      if (line.includes("|") && i + 1 < lines.length && RE.tableDelim.test(lines[i + 1]!) && lines[i + 1]!.includes("-")) {
        const head = splitRow(line);
        const aligns = splitRow(lines[i + 1]!).map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : c.startsWith(":") ? "left" : ""));
        if (aligns.length === head.length) {
          i += 2;
          const rows: string[][] = [];
          while (i < lines.length && lines[i]!.trim() && lines[i]!.includes("|")) rows.push(splitRow(lines[i++]!));
          const cell = (tag: string, text: string, k: number) => `<${tag}${aligns[k] ? ` style="text-align:${aligns[k]}"` : ""}>${renderInline(text, o)}</${tag}>`;
          const thead = `<thead>\n<tr>${head.map((h, k) => cell("th", h, k)).join("")}</tr>\n</thead>`;
          const tbody = rows.length ? `\n<tbody>\n${rows.map((r) => `<tr>${head.map((_, k) => cell("td", r[k] ?? "", k)).join("")}</tr>`).join("\n")}\n</tbody>` : "";
          out.push(`<table>\n${thead}${tbody}\n</table>`);
          continue;
        }
      }
      if (RE.indented.test(line) && !tight) {
        const body: string[] = [];
        while (i < lines.length && (RE.indented.test(lines[i]!) || !lines[i]!.trim())) body.push(lines[i++]!.replace(RE.indented, ""));
        while (body.length && !body[body.length - 1]!.trim()) body.pop();
        out.push(`<pre><code>${escHtml(body.join("\n"))}\n</code></pre>`);
        continue;
      }
      // Paragraph, possibly a setext heading.
      const para: string[] = [line.replace(/^\s+/, "")];
      i++;
      let setext = 0;
      while (i < lines.length && lines[i]!.trim()) {
        const sm = RE.setext.exec(lines[i]!);
        if (sm) {
          setext = sm[1]![0] === "=" ? 1 : 2;
          i++;
          break;
        }
        if (startsBlock(lines[i]!)) break;
        para.push(lines[i]!.replace(/^\s+/, ""));
        i++;
      }
      const text = para.join("\n").replace(/[ \t]+$/, "");
      if (setext) out.push(heading(setext, text));
      else out.push(tight ? renderInline(text, o) : `<p>${renderInline(text, o)}</p>`);
    }
    return out.join("\n");
  }

  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  const html = blocks(lines, false);
  return { html: html ? html + "\n" : "", headings };
}
