/**
 * A small, forgiving XML (and XHTML) parser for document formats: elements,
 * attributes, text, CDATA and entities. Comments, processing instructions and
 * DOCTYPEs are skipped. Mismatched end tags close the elements they match, so
 * slightly malformed XHTML from e-books still parses. No DTDs, no external
 * entities: nothing is ever fetched.
 */

export interface XNode {
  name: string;
  attrs: Record<string, string>;
  children: (XNode | string)[];
}

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", ndash: "–", mdash: "—", hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
  laquo: "«", raquo: "»", copy: "©", reg: "®", trade: "™", deg: "°", middot: "·", bull: "•", shy: "\u00ad", thinsp: "\u2009", ensp: "\u2002", emsp: "\u2003",
  times: "×", divide: "÷", euro: "€", pound: "£", yen: "¥", cent: "¢", sect: "§", para: "¶", dagger: "†", Dagger: "‡", prime: "′", Prime: "″", zwnj: "\u200c", zwj: "\u200d",
  iexcl: "¡", iquest: "¿", aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú",
  agrave: "à", egrave: "è", igrave: "ì", ograve: "ò", ugrave: "ù", acirc: "â", ecirc: "ê", icirc: "î", ocirc: "ô", ucirc: "û", auml: "ä", euml: "ë", iuml: "ï", ouml: "ö", uuml: "ü",
  Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß", ccedil: "ç", Ccedil: "Ç", ntilde: "ñ", Ntilde: "Ñ", aring: "å", Aring: "Å", aelig: "æ", AElig: "Æ", oslash: "ø", Oslash: "Ø",
};

export function decodeEntities(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "\ufffd";
    }
    return NAMED[e] ?? m;
  });
}

/** HTML elements that never have content, closed even without "/>". */
const VOID = new Set(["br", "hr", "img", "meta", "link", "input", "col", "area", "base", "wbr", "source", "param", "embed", "track"]);

export function parseXml(src: string, html = false): XNode {
  const root: XNode = { name: "#root", attrs: {}, children: [] };
  const stack: XNode[] = [root];
  let i = 0;
  const n = src.length;
  const top = () => stack[stack.length - 1]!;
  const pushText = (t: string) => {
    if (!t) return;
    const c = top().children;
    if (typeof c[c.length - 1] === "string") c[c.length - 1] += t;
    else c.push(t);
  };
  while (i < n) {
    const lt = src.indexOf("<", i);
    if (lt < 0) {
      pushText(decodeEntities(src.slice(i)));
      break;
    }
    if (lt > i) pushText(decodeEntities(src.slice(i, lt)));
    if (src.startsWith("<!--", lt)) {
      const end = src.indexOf("-->", lt + 4);
      i = end < 0 ? n : end + 3;
    } else if (src.startsWith("<![CDATA[", lt)) {
      const end = src.indexOf("]]>", lt + 9);
      pushText(src.slice(lt + 9, end < 0 ? n : end));
      i = end < 0 ? n : end + 3;
    } else if (src[lt + 1] === "?") {
      const end = src.indexOf("?>", lt + 2);
      i = end < 0 ? n : end + 2;
    } else if (src[lt + 1] === "!") {
      // DOCTYPE, possibly with an internal subset in brackets.
      let j = lt + 2;
      let depth = 0;
      while (j < n && (src[j] !== ">" || depth > 0)) {
        if (src[j] === "[") depth++;
        else if (src[j] === "]") depth--;
        j++;
      }
      i = j + 1;
    } else if (src[lt + 1] === "/") {
      const end = src.indexOf(">", lt);
      const name = src.slice(lt + 2, end < 0 ? n : end).trim();
      i = end < 0 ? n : end + 1;
      const key = html ? name.toLowerCase() : name;
      let k = stack.length - 1;
      while (k > 0 && stack[k]!.name !== key) k--;
      if (k > 0) stack.length = k;
    } else {
      // Start tag: scan to the closing ">" outside quotes.
      let j = lt + 1;
      let quote = "";
      while (j < n) {
        const ch = src[j]!;
        if (quote) {
          if (ch === quote) quote = "";
        } else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === ">") break;
        j++;
      }
      let body = src.slice(lt + 1, j);
      i = j + 1;
      const selfClosing = body.endsWith("/");
      if (selfClosing) body = body.slice(0, -1);
      const m = /^([^\s/>]+)/.exec(body);
      if (!m) {
        pushText("<");
        i = lt + 1;
        continue;
      }
      const name = html ? m[1]!.toLowerCase() : m[1]!;
      const attrs: Record<string, string> = {};
      const re = /([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
      re.lastIndex = m[0].length;
      let a: RegExpExecArray | null;
      while ((a = re.exec(body))) attrs[html ? a[1]!.toLowerCase() : a[1]!] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? "");
      const node: XNode = { name, attrs, children: [] };
      top().children.push(node);
      if (!selfClosing && !(html && VOID.has(name))) {
        stack.push(node);
        // Raw text in script and style: skip to their end tag.
        if (html && (name === "script" || name === "style")) {
          const close = src.toLowerCase().indexOf(`</${name}`, i);
          node.children.push(src.slice(i, close < 0 ? n : close));
          i = close < 0 ? n : close;
        }
      }
    }
  }
  return root;
}

/** Local name without its namespace prefix. */
export const localName = (name: string) => name.slice(name.indexOf(":") + 1);

export const elements = (node: XNode) => node.children.filter((c): c is XNode => typeof c !== "string");

/** First descendant element (depth-first) with the given name. */
export function find(node: XNode, name: string): XNode | undefined {
  for (const c of node.children) {
    if (typeof c === "string") continue;
    if (c.name === name) return c;
    const f = find(c, name);
    if (f) return f;
  }
  return undefined;
}

/** All descendant elements with the given name, in document order. */
export function findAll(node: XNode, name: string, out: XNode[] = []): XNode[] {
  for (const c of node.children) {
    if (typeof c === "string") continue;
    if (c.name === name) out.push(c);
    findAll(c, name, out);
  }
  return out;
}

/** Concatenated text of a node. */
export function textOf(node: XNode | string): string {
  return typeof node === "string" ? node : node.children.map(textOf).join("");
}

export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
