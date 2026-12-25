/**
 * JavaScript tokenizer, minifier and formatter (own code, unit-tested). The minifier removes
 * comments and whitespace only: it never renames, reorders or rewrites, and it keeps a line break
 * wherever automatic semicolon insertion could depend on it. The formatter re-indents the same
 * tokens. Both keep every token as written, so strings, regular expressions and template
 * literals are untouched.
 */

export type JsTokenType = "word" | "private" | "number" | "string" | "template" | "regex" | "punct" | "comment" | "hashbang";

export interface JsToken {
  type: JsTokenType;
  text: string;
  /** A line break comes before this token (in whitespace or comments). */
  nl: boolean;
  /** An empty line comes before this token. */
  blank: boolean;
  line: number;
}

export type JsErrorReason = "unclosed_comment" | "unclosed_string" | "unclosed_template" | "unclosed_regex" | "unexpected_char";

export class JsSyntaxError extends Error {
  constructor(
    readonly reason: JsErrorReason,
    readonly line: number,
  ) {
    super(`${reason} at line ${line}`);
  }
}

const PUNCTUATORS = [">>>=", "...", "===", "!==", "**=", "<<=", ">>=", ">>>", "&&=", "||=", "??=", "=>", "==", "!=", "<=", ">=", "&&", "||", "??", "?.", "++", "--", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<", ">>", "**", "{", "}", "(", ")", "[", "]", ";", ",", "<", ">", "+", "-", "*", "/", "%", "&", "|", "^", "!", "~", "?", ":", "=", ".", "@"];
/** After these words an expression starts, so "/" begins a regular expression. */
const BEFORE_EXPRESSION = new Set(["return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await", "extends"]);
/** Keywords whose parenthesised part is followed by a statement, so "/" after ")" begins a regex. */
const PAREN_STATEMENT = new Set(["if", "while", "for", "with"]);

const isLineBreak = (c: string) => c === "\n" || c === "\r" || c === "\u2028" || c === "\u2029";
const isSpace = (c: string) => c === " " || c === "\t" || c === "\v" || c === "\f" || c === "\u00a0" || c === "\ufeff" || (c >= "\u1680" && /\s/.test(c));
const isIdentStart = (c: string) => (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "$" || c === "_" || c === "\\" || (c >= "\u0080" && !isSpace(c) && !isLineBreak(c));
const isIdentPart = (c: string) => isIdentStart(c) || (c >= "0" && c <= "9") || c === "\u200c" || c === "\u200d";
const NUMBER = /^(?:0[xX][0-9a-fA-F_]+n?|0[oO][0-7_]+n?|0[bB][01_]+n?|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?n?)/;

export function tokenize(src: string): JsToken[] {
  const out: JsToken[] = [];
  let i = 0;
  let line = 1;
  let nl = false;
  let breaks = 0;
  /** Brace depth at each open template "${". */
  const templates: number[] = [];
  let braces = 0;
  /** For each open "(": whether it follows if/while/for/with. */
  const parens: boolean[] = [];
  /** Whether the last ")" closed such a parenthesis. */
  let lastParenStatement = false;

  const push = (type: JsTokenType, text: string, startLine: number) => {
    out.push({ type, text, nl, blank: breaks >= 2, line: startLine });
    nl = false;
    breaks = 0;
  };
  const prevSignificant = () => {
    for (let k = out.length - 1; k >= 0; k--) if (out[k]!.type !== "comment") return out[k]!;
    return null;
  };
  const regexAllowed = () => {
    const p = prevSignificant();
    if (!p) return true;
    switch (p.type) {
      case "number":
      case "string":
      case "regex":
      case "private":
        return false;
      case "template":
        return p.text.endsWith("${");
      case "word":
        return BEFORE_EXPRESSION.has(p.text);
      case "punct":
        if (p.text === ")") return lastParenStatement;
        return !["]", "}", "++", "--"].includes(p.text);
      default:
        return true;
    }
  };
  /** Reads template characters from i (just after "`" or "}") to "`" or "${". */
  const readTemplate = (start: number, startLine: number) => {
    while (i < src.length) {
      const c = src[i]!;
      if (c === "\\") {
        if (isLineBreak(src[i + 1] ?? "")) line++;
        i += 2;
        continue;
      }
      if (c === "`") {
        i++;
        push("template", src.slice(start, i), startLine);
        return;
      }
      if (c === "$" && src[i + 1] === "{") {
        i += 2;
        templates.push(braces);
        push("template", src.slice(start, i), startLine);
        return;
      }
      if (c === "\r" && src[i + 1] === "\n") i++;
      if (isLineBreak(c)) line++;
      i++;
    }
    throw new JsSyntaxError("unclosed_template", startLine);
  };

  if (src.startsWith("#!")) {
    let e = 0;
    while (e < src.length && !isLineBreak(src[e]!)) e++;
    push("hashbang", src.slice(0, e), 1);
    i = e;
  }

  while (i < src.length) {
    const c = src[i]!;
    if (isLineBreak(c)) {
      if (!(c === "\n" && src[i - 1] === "\r")) {
        line++;
        breaks++;
      }
      nl = true;
      i++;
      continue;
    }
    if (isSpace(c)) {
      i++;
      continue;
    }
    const start = i;
    const startLine = line;
    if (c === "/" && src[i + 1] === "/") {
      while (i < src.length && !isLineBreak(src[i]!)) i++;
      const keep = nl;
      push("comment", src.slice(start, i), startLine);
      out[out.length - 1]!.nl = keep;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      if (end < 0) throw new JsSyntaxError("unclosed_comment", startLine);
      const text = src.slice(start, end + 2);
      const lines = text.split(/\r\n|[\r\n\u2028\u2029]/).length - 1;
      push("comment", text, startLine);
      i = end + 2;
      if (lines) {
        line += lines;
        nl = true;
      }
      continue;
    }
    if (c === '"' || c === "'") {
      i++;
      while (i < src.length && src[i] !== c) {
        if (src[i] === "\\") {
          if (src[i + 1] === "\r" && src[i + 2] === "\n") i++;
          if (isLineBreak(src[i + 1] ?? "")) line++;
          i += 2;
          continue;
        }
        if (src[i] === "\n" || src[i] === "\r") throw new JsSyntaxError("unclosed_string", startLine);
        i++;
      }
      if (i >= src.length) throw new JsSyntaxError("unclosed_string", startLine);
      i++;
      push("string", src.slice(start, i), startLine);
      continue;
    }
    if (c === "`") {
      i++;
      readTemplate(start, startLine);
      continue;
    }
    if (c === "}" && templates.length && templates[templates.length - 1] === braces) {
      templates.pop();
      i++;
      readTemplate(start, startLine);
      continue;
    }
    if ((c >= "0" && c <= "9") || (c === "." && src[i + 1]! >= "0" && src[i + 1]! <= "9")) {
      const m = NUMBER.exec(src.slice(i, i + 400))!;
      i += m[0].length;
      push("number", m[0], startLine);
      continue;
    }
    if (isIdentStart(c) || (c === "#" && isIdentStart(src[i + 1] ?? ""))) {
      i++;
      while (i < src.length && isIdentPart(src[i]!)) i += src[i] === "\\" ? 2 : 1;
      const text = src.slice(start, i);
      push(c === "#" ? "private" : "word", text, startLine);
      continue;
    }
    if (c === "/" && regexAllowed()) {
      i++;
      let inClass = false;
      while (i < src.length) {
        const d = src[i]!;
        if (isLineBreak(d)) throw new JsSyntaxError("unclosed_regex", startLine);
        if (d === "\\") i += 2;
        else {
          if (d === "[") inClass = true;
          else if (d === "]") inClass = false;
          else if (d === "/" && !inClass) break;
          i++;
        }
      }
      if (i >= src.length) throw new JsSyntaxError("unclosed_regex", startLine);
      i++;
      while (i < src.length && isIdentPart(src[i]!)) i++;
      push("regex", src.slice(start, i), startLine);
      continue;
    }
    const p = PUNCTUATORS.find((x) => src.startsWith(x, i) && !(x === "?." && src[i + 2]! >= "0" && src[i + 2]! <= "9"));
    if (!p) throw new JsSyntaxError("unexpected_char", startLine);
    i += p.length;
    if (p === "{") braces++;
    else if (p === "}") braces--;
    else if (p === "(") {
      const prev = prevSignificant();
      parens.push(!!prev && prev.type === "word" && PAREN_STATEMENT.has(prev.text));
    } else if (p === ")") lastParenStatement = parens.pop() ?? false;
    push("punct", p, startLine);
  }
  if (templates.length) throw new JsSyntaxError("unclosed_template", line);
  return out;
}

/* ---------- shared rules ---------- */

const identEnd = (s: string) => isIdentPart(s[s.length - 1] ?? "");
const identStart = (s: string) => isIdentPart(s[0] ?? "");

/** Could a statement end with this token? */
function canEnd(t: JsToken): boolean {
  if (t.type === "punct") return [")", "]", "}", "++", "--"].includes(t.text);
  if (t.type === "template") return t.text.endsWith("`");
  return t.type !== "comment" && t.type !== "hashbang";
}

/** Could a statement start with this token? */
function canStart(t: JsToken): boolean {
  if (t.type === "punct") return ["(", "[", "{", "+", "-", "++", "--", "!", "~", "@", "..."].includes(t.text);
  if (t.type === "template") return t.text.startsWith("`");
  return t.type !== "comment" && t.type !== "hashbang";
}

/** Whether a line break between these tokens may matter (automatic semicolon insertion). */
const breakMatters = (a: JsToken, b: JsToken) => canEnd(a) && canStart(b);

/** Whether the two tokens would run together without a space. */
function needsSpace(a: JsToken, b: JsToken): boolean {
  if (identEnd(a.text) && identStart(b.text)) return true;
  if (a.type === "number" && b.text.startsWith(".")) return true;
  const last = a.text[a.text.length - 1];
  const first = b.text[0];
  if ((last === "+" && first === "+") || (last === "-" && first === "-")) return true;
  if (last === "/" && (first === "/" || first === "*")) return true;
  if (last === "<" && first === "!") return true;
  if (a.text === "--" && first === ">") return true;
  return false;
}

const isLicense = (c: string) => c.startsWith("/*!") || /@license|@preserve/.test(c);

/* ---------- minify ---------- */

export interface JsMinifyOptions {
  /** Keep /*! … *\/, @license and @preserve comments. */
  keepLicense: boolean;
}

export function minifyJs(src: string, o: JsMinifyOptions): string {
  const tokens = tokenize(src);
  let out = "";
  let prev: JsToken | null = null;
  let pendingBreak = false;
  for (const t of tokens) {
    if (t.type === "comment") {
      pendingBreak ||= t.nl || t.text.startsWith("//");
      if (o.keepLicense && isLicense(t.text)) {
        if (out && !out.endsWith("\n")) out += "\n";
        out += t.text + "\n";
        prev = null;
        pendingBreak = false;
      }
      continue;
    }
    if (t.type === "hashbang") {
      out += t.text + "\n";
      continue;
    }
    const brk = t.nl || pendingBreak;
    pendingBreak = false;
    if (prev) {
      if (brk && breakMatters(prev, t)) out += "\n";
      else if (needsSpace(prev, t)) out += " ";
    }
    out += t.text;
    prev = t;
  }
  return out;
}

/* ---------- format ---------- */

export interface JsFormatOptions {
  indent: 2 | 4 | "tab";
}

const SPACE_AFTER_KEYWORD = new Set(["if", "for", "while", "switch", "catch", "with", "return", "typeof", "new", "delete", "void", "throw", "case", "do", "else", "try", "finally", "in", "of", "instanceof", "var", "let", "const", "yield", "await", "async", "export", "import", "from", "as", "extends", "class", "static", "function"]);
const BINARY = new Set(["=", "+=", "-=", "*=", "/=", "%=", "**=", "<<=", ">>=", ">>>=", "&=", "|=", "^=", "&&=", "||=", "??=", "==", "!=", "===", "!==", "<", ">", "<=", ">=", "&&", "||", "??", "+", "-", "*", "/", "%", "**", "&", "|", "^", "<<", ">>", ">>>", "=>", "?", ":"]);

interface Frame {
  kind: "{" | "(" | "[";
  /** A "(" after for: its semicolons stay on the line. */
  isFor?: boolean;
  /** Indented "case" body inside a switch block. */
  isSwitch?: boolean;
  inCase?: boolean;
  /** A ternary "?" is waiting for its ":". */
  ternary: number;
  /** A "(" right after switch. */
  afterSwitch?: boolean;
  /** A "(" right after if, for, while or with: a statement follows. */
  afterControl?: boolean;
  /** A "{" right after do: "while" goes on its closing line. */
  isDo?: boolean;
}

export function formatJs(src: string, o: JsFormatOptions): string {
  const tokens = tokenize(src);
  const unit = o.indent === "tab" ? "\t" : " ".repeat(o.indent);
  const lines: string[] = [];
  let cur = "";
  let depth = 0;
  const stack: Frame[] = [{ kind: "{", ternary: 0 }];
  let prev: JsToken | null = null;
  let prevPrev: JsToken | null = null;
  /** The last ")" closed "switch (…)": the next "{" is a switch body. */
  let switchHead = false;
  /** The last ")" closed "if (…)" and the like. */
  let controlHead = false;
  /** One more indent for the body of an if, for, while or else without braces. */
  let hang = 0;

  const top = () => stack[stack.length - 1]!;
  const newline = (blank = false) => {
    if (cur.trim()) lines.push(cur.replace(/\s+$/, ""));
    if (blank && lines.length && lines[lines.length - 1] !== "") lines.push("");
    cur = "";
  };
  const write = (s: string) => {
    if (!cur) cur = unit.repeat(Math.max(0, depth + hang));
    cur += s;
  };
  const space = () => {
    if (cur && !cur.endsWith(" ") && cur.trim()) cur += " ";
  };
  const inParens = () => top().kind !== "{";
  const isUnary = (t: JsToken, p: JsToken | null) =>
    ["!", "~", "...", "++", "--"].includes(t.text) || ((t.text === "+" || t.text === "-") && (!p || (p.type === "punct" && !canEnd(p)) || (p.type === "word" && BEFORE_EXPRESSION.has(p.text)) || (p.type === "template" && p.text.endsWith("${"))));

  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k]!;
    const next = tokens[k + 1];
    if (t.type === "hashbang") {
      write(t.text);
      newline();
      continue;
    }
    if (t.type === "comment") {
      if (t.nl || !cur.trim()) newline(t.blank);
      else space();
      write(t.text);
      if (t.text.startsWith("//") || (next && next.nl)) newline();
      continue;
    }
    // A line break the program may rely on starts a new statement line; else, catch and finally stay after "}".
    const afterBlock = prev && prev.type === "punct" && prev.text === "}" && t.type === "word" && ["else", "catch", "finally"].includes(t.text);
    if (prev && t.nl && !inParens() && breakMatters(prev, t) && cur.trim() && !afterBlock) {
      const bodyFollows = (prev.type === "punct" && prev.text === ")" && controlHead) || (prev.type === "word" && (prev.text === "else" || prev.text === "do"));
      newline(t.blank);
      hang = bodyFollows && !(t.type === "punct" && t.text === "{") ? 1 : 0;
    } else if (t.blank && !cur.trim() && lines.length) newline(true);

    const text = t.text;
    if (t.type === "punct") {
      switch (text) {
        case "{": {
          if (prev && !(prev.type === "punct" && ["(", "[", "!", "..."].includes(prev.text)) && !(prev.type === "template" && prev.text.endsWith("${"))) space();
          if (next && next.type === "punct" && next.text === "}") {
            write("{}");
            k++;
            prev = { ...next, text: "}" };
            prevPrev = t;
            continue;
          }
          write("{");
          hang = 0;
          const isSwitch = switchHead && !!prev && prev.text === ")";
          stack.push({ kind: "{", isSwitch, isDo: !!prev && prev.type === "word" && prev.text === "do", ternary: 0 });
          depth++;
          newline();
          break;
        }
        case "}": {
          const f = stack.length > 1 ? stack.pop()! : top();
          depth -= f.inCase ? 2 : 1;
          newline();
          write("}");
          const n = next;
          const glue = n && ((n.type === "word" && (["else", "catch", "finally"].includes(n.text) || (n.text === "while" && f.isDo))) || (n.type === "punct" && [")", ",", ";", ".", "?.", "]", "(", ":"].includes(n.text)) || n.type === "template");
          if (!glue) newline();
          else if (n.type === "word") space();
          break;
        }
        case "(":
        case "[": {
          const callLike = prev && (prev.type === "word" ? !SPACE_AFTER_KEYWORD.has(prev.text) || prev.text === "function" : canEnd(prev) || (prev.type === "punct" && prev.text === "?."));
          if (prev && !callLike && !(prev.type === "punct" && ["(", "[", "!", "~", "...", "{"].includes(prev.text)) && !isUnary(prev, prevPrev)) space();
          write(text);
          const head = text === "(" && prev && prev.type === "word" ? prev.text : "";
          stack.push({ kind: text, isFor: head === "for", afterSwitch: head === "switch", afterControl: PAREN_STATEMENT.has(head), ternary: 0 });
          break;
        }
        case ")":
        case "]": {
          const f = stack.length > 1 ? stack.pop()! : null;
          write(text);
          switchHead = !!f?.afterSwitch;
          controlHead = !!f?.afterControl;
          prevPrev = prev;
          prev = t;
          continue;
        }
        case ";":
          write(";");
          if (top().kind === "(" && top().isFor) space();
          else if (!inParens()) {
            newline();
            hang = 0;
          }
          break;
        case ",":
          write(",");
          if (top().kind === "{" && stack.length > 1 && !top().isSwitch) newline();
          else space();
          break;
        case ".":
        case "?.":
          write(text);
          break;
        case ":": {
          const f = top();
          if (f.ternary > 0) {
            f.ternary--;
            space();
            write(": ");
          } else if (f.isSwitch && !inParens()) {
            write(":");
            if (!f.inCase) {
              f.inCase = true;
              depth++;
            }
            newline();
          } else write(": ");
          break;
        }
        default:
          if (text === "?") top().ternary++;
          if (isUnary(t, prev)) {
            const postfix = (text === "++" || text === "--") && prev && canEnd(prev) && !t.nl;
            if (!postfix && prev && !(prev.type === "punct" && ["(", "[", "!", "~", "{"].includes(prev.text))) space();
            write(text);
          } else if (BINARY.has(text)) {
            space();
            write(text + " ");
          } else write(text);
      }
    } else {
      // case and default leave the previous case body.
      const f = top();
      if (f.isSwitch && f.inCase && t.type === "word" && (text === "case" || text === "default") && !inParens() && !cur.trim()) {
        f.inCase = false;
        depth--;
      }
      if (prev && cur.trim()) {
        const afterOpen = prev.type === "punct" && ["(", "[", ".", "?.", "!", "~", "...", "{", "@"].includes(prev.text);
        const afterUnary = prev.type === "punct" && (prev.text === "++" || prev.text === "--" || prev.text === "+" || prev.text === "-") && isUnary(prev, prevPrev);
        const templateOpen = prev.type === "template" && prev.text.endsWith("${");
        const templateClose = t.type === "template" && t.text.startsWith("}");
        if ((needsSpace(prev, t) || (!afterOpen && !afterUnary && !templateOpen && !templateClose && (prev.type !== "punct" || prev.text === ")" || prev.text === "]")))) {
          if (!(prev.type === "punct" && (prev.text === ")" || prev.text === "]") && t.type === "template" && t.text.startsWith("}"))) space();
        }
      }
      write(text);
      // A "case x" header ends at its colon, handled above.
    }
    switchHead = false;
    controlHead = false;
    prevPrev = prev;
    prev = t;
  }
  newline();
  return lines.join("\n") + "\n";
}

export interface JsStats {
  tokens: number;
  comments: number;
  lines: number;
}

export function jsStats(src: string): JsStats {
  const t = tokenize(src);
  return { tokens: t.filter((x) => x.type !== "comment").length, comments: t.filter((x) => x.type === "comment").length, lines: src.split(/\r\n|[\r\n\u2028\u2029]/).length };
}
