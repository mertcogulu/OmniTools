/**
 * CSS formatter and minifier (unit-tested). A small tokenizer keeps strings,
 * comments and url() untouched; a statement parser builds rules, at-rules and
 * declarations (nested rules and @media/@supports blocks included), which are
 * printed either indented or as compactly as is safe. Values are never
 * rewritten beyond whitespace, so the result means exactly what the input did.
 */

type Tok = { t: "ws" | "comment" | "string" | "url" | "{" | "}" | ";" | "text"; v: string; line: number };

export type CssErrorReason = "unclosed_comment" | "unclosed_string" | "unexpected_brace" | "unclosed_block";
export class CssSyntaxError extends Error {
  constructor(
    public reason: CssErrorReason,
    public line: number,
  ) {
    super(`${reason} at line ${line}`);
  }
}

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  let line = 1;
  const push = (t: Tok["t"], v: string) => {
    out.push({ t, v, line });
    for (const ch of v) if (ch === "\n") line++;
  };
  while (i < src.length) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      if (end < 0) throw new CssSyntaxError("unclosed_comment", line);
      push("comment", src.slice(i, end + 2));
      i = end + 2;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c) {
        if (src[j] === "\\") j++;
        else if (src[j] === "\n") throw new CssSyntaxError("unclosed_string", line);
        j++;
      }
      if (j >= src.length) throw new CssSyntaxError("unclosed_string", line);
      push("string", src.slice(i, j + 1));
      i = j + 1;
    } else if (/\s/.test(c)) {
      let j = i;
      while (j < src.length && /\s/.test(src[j])) j++;
      push("ws", src.slice(i, j));
      i = j;
    } else if (c === "{" || c === "}" || c === ";") {
      push(c, c);
      i++;
    } else if (/^url\(/i.test(src.slice(i, i + 4)) && !/^url\(\s*["']/i.test(src.slice(i, i + 40))) {
      // Unquoted url(...) may contain characters that look like syntax ("//", ";").
      const end = src.indexOf(")", i);
      const v = end < 0 ? src.slice(i) : src.slice(i, end + 1);
      push("url", v);
      i += v.length;
    } else {
      let j = i;
      while (j < src.length && !/[\s{};"'/]/.test(src[j]) && !(j > i && /^url\(/i.test(src.slice(j, j + 4)))) j++;
      if (j === i) j++; // a lone "/" that doesn't start a comment
      push("text", src.slice(i, j));
      i = j;
    }
  }
  return out;
}

export type CssNode =
  | { type: "rule"; prelude: Tok[]; children: CssNode[] }
  | { type: "decl"; tokens: Tok[] }
  | { type: "comment"; text: string };

function parse(tokens: Tok[]): CssNode[] {
  let i = 0;
  function block(top: boolean, openLine: number): CssNode[] {
    const nodes: CssNode[] = [];
    let acc: Tok[] = [];
    const flush = () => {
      if (acc.some((t) => t.t !== "ws")) nodes.push({ type: "decl", tokens: acc });
      acc = [];
    };
    while (i < tokens.length) {
      const tok = tokens[i++];
      if (tok.t === "comment" && !acc.some((t) => t.t !== "ws")) {
        acc = [];
        nodes.push({ type: "comment", text: tok.v });
      } else if (tok.t === "{") {
        const prelude = acc;
        acc = [];
        nodes.push({ type: "rule", prelude, children: block(false, tok.line) });
      } else if (tok.t === ";") flush();
      else if (tok.t === "}") {
        if (top) throw new CssSyntaxError("unexpected_brace", tok.line);
        flush();
        return nodes;
      } else acc.push(tok);
    }
    if (!top) throw new CssSyntaxError("unclosed_block", openLine);
    flush();
    return nodes;
  }
  return block(true, 1);
}

/* -------------------------------- Printing -------------------------------- */

/** Join tokens with single spaces for whitespace (comments dropped when asked). */
function joinTokens(tokens: Tok[], keepComments: boolean): string {
  let s = "";
  for (const t of tokens) {
    if (t.t === "ws" || (t.t === "comment" && !keepComments)) s += " ";
    else s += t.v;
  }
  return s.replace(/\s+/g, " ").trim();
}

/** Apply fn to the parts of s outside strings, url(), comments and (optionally) parentheses. */
function outside(s: string, fn: (part: string) => string, skipParens = false): string {
  let out = "";
  let buf = "";
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"' || c === "'" || (c === "/" && s[i + 1] === "*") || /^url\(/i.test(s.slice(i, i + 4))) {
      out += depth ? buf : fn(buf);
      buf = "";
      let j: number;
      if (c === "/") j = s.indexOf("*/", i + 2) + 2;
      else if (c === "u" || c === "U") j = s.indexOf(")", i) + 1;
      else {
        j = i + 1;
        while (j < s.length && s[j] !== c) j += s[j] === "\\" ? 2 : 1;
        j++;
      }
      if (j <= 0) j = s.length;
      out += s.slice(i, j);
      i = j - 1;
      continue;
    }
    if (skipParens && (c === "(" || c === "[")) {
      if (depth === 0) {
        out += fn(buf);
        buf = "";
      }
      depth++;
    }
    buf += c;
    if (skipParens && (c === ")" || c === "]") && depth > 0) {
      depth--;
      if (depth === 0) {
        out += buf;
        buf = "";
      }
    }
  }
  return out + (depth ? buf : fn(buf));
}

/** Split at top-level commas (outside strings and brackets). */
function splitTop(s: string, sep: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (c === sep && depth === 0) {
      parts.push(s.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(s.slice(start));
  return parts.map((p) => p.trim());
}

function splitDecl(text: string): { prop: string; value: string } | null {
  const colon = splitTop(text, ":");
  if (colon.length < 2 || text.startsWith("@")) return null;
  const prop = colon[0];
  return { prop, value: text.slice(text.indexOf(":") + 1).trim() };
}

export interface CssFormatOptions {
  indent: 2 | 4 | "tab";
  /** Put each selector of a list on its own line. */
  selectorPerLine: boolean;
}

export function formatCss(src: string, o: CssFormatOptions): string {
  const nodes = parse(tokenize(src));
  const unit = o.indent === "tab" ? "\t" : " ".repeat(o.indent);
  const lines: string[] = [];
  const print = (list: CssNode[], depth: number) => {
    const pad = unit.repeat(depth);
    list.forEach((n, idx) => {
      if (n.type === "comment") {
        if (depth === 0 && idx > 0 && lines[lines.length - 1] !== "") lines.push("");
        lines.push(...n.text.split("\n").map((l, k) => (k === 0 ? pad + l : l)));
      } else if (n.type === "decl") {
        const text = joinTokens(n.tokens, true);
        const d = splitDecl(text);
        if (!d || depth === 0) lines.push(`${pad}${text};`);
        else {
          const value = d.prop.startsWith("--") ? d.value : outside(d.value, (p) => p.replace(/\s*,\s*/g, ", ").replace(/\s*!\s*important/gi, " !important"));
          lines.push(`${pad}${d.prop}: ${value};`);
        }
      } else {
        const prelude = joinTokens(n.prelude, true);
        const at = prelude.startsWith("@");
        const head = at ? outside(prelude, (p) => inParens(p.replace(/\s*,\s*/g, ", "), (x) => x.replace(/\s*:\s*/g, ": "))) : splitTop(prelude, ",").join(o.selectorPerLine ? `,\n${pad}` : ", ");
        if (depth === 0 && idx > 0 && list[idx - 1].type !== "comment" && lines[lines.length - 1] !== "") lines.push("");
        if (!n.children.length) lines.push(`${pad}${head} {}`);
        else {
          lines.push(`${pad}${head} {`);
          print(n.children, depth + 1);
          lines.push(`${pad}}`);
        }
      }
    });
  };
  print(nodes, 0);
  return lines.join("\n") + (lines.length ? "\n" : "");
}

export interface CssMinifyOptions {
  /** Keep comments that start with "/*!" (licences). */
  keepLicense: boolean;
  removeEmpty: boolean;
}

/** Apply fn to the text inside parentheses (at-rule conditions such as "(min-width : 600px)"). */
const inParens = (s: string, fn: (x: string) => string) => s.replace(/\(([^()]*)\)/g, (_, x: string) => `(${fn(x)})`);
const tightSelector = (p: string) => p.replace(/\s*([>+~,])\s*/g, "$1").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")");
const tightValue = (p: string) => p.replace(/\s*,\s*/g, ",").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")").replace(/\s*!\s*important/gi, "!important");

export function minifyCss(src: string, o: CssMinifyOptions): string {
  const nodes = parse(tokenize(src));
  const print = (list: CssNode[], top: boolean): string => {
    const parts: string[] = [];
    for (const n of list) {
      if (n.type === "comment") {
        if (o.keepLicense && n.text.startsWith("/*!")) parts.push(n.text + (top ? "\n" : ""));
      } else if (n.type === "decl") {
        const text = joinTokens(n.tokens, false);
        const d = splitDecl(text);
        if (!d || top) parts.push(outside(text, tightValue) + ";");
        else parts.push(`${d.prop}:${d.prop.startsWith("--") ? d.value : outside(d.value, tightValue)};`);
      } else {
        const inner = print(n.children, false);
        if (!inner && o.removeEmpty) continue;
        const prelude = joinTokens(n.prelude, false);
        const head = prelude.startsWith("@") ? outside(prelude, (p) => inParens(p.replace(/\s*,\s*/g, ",").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")"), (x) => x.replace(/\s*:\s*/g, ":"))) : outside(prelude, tightSelector);
        parts.push(`${head}{${inner}}`);
      }
    }
    // The last declaration in a block needs no semicolon.
    const s = parts.join("");
    return top ? s : s.replace(/;$/, "");
  };
  return print(nodes, true).trim();
}

/** Check CSS syntax; returns null when it parses. */
export function checkCss(src: string): CssSyntaxError | null {
  try {
    parse(tokenize(src));
    return null;
  } catch (e) {
    if (e instanceof CssSyntaxError) return e;
    throw e;
  }
}

/** Rules (selectors and at-rule blocks) and declarations, for the summary line. */
export function cssStats(src: string): { rules: number; declarations: number } {
  let rules = 0;
  let declarations = 0;
  const walk = (list: CssNode[]) => {
    for (const n of list) {
      if (n.type === "rule") {
        rules++;
        walk(n.children);
      } else if (n.type === "decl") declarations++;
    }
  };
  walk(parse(tokenize(src)));
  return { rules, declarations };
}
