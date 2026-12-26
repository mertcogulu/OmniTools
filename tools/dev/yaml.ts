/**
 * YAML 1.2 parser and emitter (own code, unit-tested against libyaml through Ruby when present).
 *
 * The parser builds a small syntax tree that keeps comments, anchors, aliases, tags and scalar
 * styles, so the formatter can re-indent a file without losing them. `yamlToJson` resolves the
 * tree with the YAML 1.2 core schema (plus `<<` merge keys) into the JSON tree of
 * `./json-format`, keeping big integers exact. `jsonToYaml` writes JSON as block-style YAML,
 * quoting every string that another YAML reader (1.1 or 1.2) could read as something else.
 */
import type { JsonNode } from "./json-format";

export type YamlErrorReason =
  | "tab_indent"
  | "bad_indent"
  | "unclosed_quote"
  | "unclosed_flow"
  | "bad_escape"
  | "duplicate_key"
  | "undefined_alias"
  | "unexpected"
  | "expected_colon"
  | "colon_not_allowed"
  | "multiline_key"
  | "bad_block_scalar"
  | "alias_limit"
  | "too_deep"
  | "bad_merge";

export class YamlError extends Error {
  constructor(
    readonly reason: YamlErrorReason,
    readonly line: number,
    readonly column: number,
    readonly detail = "",
  ) {
    super(`${reason} at ${line}:${column}${detail ? ` (${detail})` : ""}`);
  }
}

interface Base {
  tag?: string;
  anchor?: string;
  line: number;
  col: number;
  /** Full-line comments shown before this node (sequence items, document roots, hoisted flow comments). */
  before?: string[];
  /** A comment at the end of the node's (last) line. */
  trailing?: string;
}
export interface YScalar extends Base {
  kind: "scalar";
  value: string;
  style: "plain" | "single" | "double" | "literal" | "folded";
  /** Block scalars: content lines without their indentation, and the chomping indicator. */
  lines?: string[];
  chomp?: "clip" | "strip" | "keep";
}
export interface YSeq extends Base {
  kind: "seq";
  items: YNode[];
  flow: boolean;
}
export interface YPair {
  key: YNode;
  value: YNode;
  line: number;
  before?: string[];
  trailing?: string;
  explicit?: boolean;
}
export interface YMap extends Base {
  kind: "map";
  pairs: YPair[];
  flow: boolean;
}
export interface YAlias extends Base {
  kind: "alias";
  name: string;
}
export type YNode = YScalar | YSeq | YMap | YAlias;

export interface YDoc {
  contents: YNode | null;
  directives: string[];
  /** Started with "---". */
  start: boolean;
  /** Ended with "...". */
  end: boolean;
  /** Comments after the last node. */
  after: string[];
  /** %TAG handles declared for this document. */
  tagHandles: Record<string, string>;
}

const MAX_DEPTH = 400;
const FLOW_INDICATORS = ",[]{}";

interface Opts {
  /** A "- " or "? " may start a nested collection here even though the line has text before it. */
  compact: boolean;
  /** A mapping value: a sequence may sit at the same indentation as the key. */
  seqAtIndent: boolean;
}

class Parser {
  pos = 0;
  line = 1;
  ls = 0;
  pending: string[] = [];
  flowComments: string[] = [];
  last: { trailing?: string } | null = null;
  flow = 0;
  depth = 0;

  constructor(readonly s: string) {
    if (s.charCodeAt(0) === 0xfeff) this.pos = this.ls = 1;
  }

  get col() {
    return this.pos - this.ls;
  }

  fail(reason: YamlErrorReason, at = this.pos, detail = ""): never {
    let line = 1;
    let start = 0;
    for (let i = 0; i < at && i < this.s.length; i++) {
      if (this.s[i] === "\n") {
        line++;
        start = i + 1;
      }
    }
    throw new YamlError(reason, line, at - start + 1, detail);
  }

  ch(o = 0) {
    return this.s[this.pos + o] ?? "";
  }

  eolAt(i: number) {
    const c = this.s[i];
    return c === undefined || c === "\n" || c === "\r";
  }

  eol() {
    return this.eolAt(this.pos);
  }

  blank(o = 0) {
    const c = this.s[this.pos + o];
    return c === undefined || c === " " || c === "\t" || c === "\n" || c === "\r";
  }

  take(): string[] | undefined {
    if (!this.pending.length) return undefined;
    const p = this.pending;
    this.pending = [];
    return p;
  }

  lineEnd(i: number) {
    while (!this.eolAt(i)) i++;
    return i;
  }

  /** Move past one line break. */
  newline() {
    if (this.s[this.pos] === "\r") this.pos++;
    if (this.s[this.pos] === "\n") this.pos++;
    this.line++;
    this.ls = this.pos;
    this.last = null;
  }

  /** Skip spaces and a comment on this line. True when the line has nothing else. */
  inlineSpace(): boolean {
    while (this.ch() === " " || this.ch() === "\t") this.pos++;
    if (this.ch() === "#" && (this.pos === this.ls || this.s[this.pos - 1] === " " || this.s[this.pos - 1] === "\t")) {
      const end = this.lineEnd(this.pos);
      const text = this.s.slice(this.pos, end).trimEnd();
      this.pos = end;
      if (this.flow) this.flowComments.push(text);
      else if (this.last) this.last.trailing = text;
      else this.pending.push(text);
    }
    return this.eol();
  }

  /** The line must end here (after spaces and a comment). */
  endLine() {
    if (!this.inlineSpace()) this.fail(this.ch() === ":" ? "colon_not_allowed" : "unexpected");
  }

  isMarker(i: number) {
    const t = this.s.slice(i, i + 3);
    return (t === "---" || t === "...") && i === this.ls && (this.eolAt(i + 3) || this.s[i + 3] === " " || this.s[i + 3] === "\t");
  }

  /**
   * From the end of a line, move to the first content of the next line that has any, collecting
   * comment lines. Returns that line's indentation, or -1 at the end of input or a document marker.
   */
  nextLine(): number {
    for (;;) {
      if (!this.eol()) this.pos = this.lineEnd(this.pos);
      if (this.pos >= this.s.length) return -1;
      this.newline();
      const r = this.here();
      if (r !== -2) return r;
    }
  }

  /** At the start of a line: its indentation (-1 for a marker or end), or -2 for a blank or comment line (consumed to its end). */
  here(): number {
    let i = this.pos;
    while (this.s[i] === " ") i++;
    let j = i;
    while (this.s[j] === " " || this.s[j] === "\t") j++;
    if (this.eolAt(j)) {
      this.pos = j;
      return j >= this.s.length ? -1 : -2;
    }
    if (this.s[j] === "#") {
      this.pending.push(this.s.slice(j, this.lineEnd(j)).trimEnd());
      this.pos = this.lineEnd(j);
      return this.pos >= this.s.length ? -1 : -2;
    }
    if (j > i && !this.flow) this.fail("tab_indent", i);
    this.pos = i;
    if (this.isMarker(i)) return -1;
    return i - this.ls;
  }

  /** Indentation of the current position when it is the first content of its line; -1 at end or a marker. */
  indentHere(): number {
    if (this.pos >= this.s.length) return -1;
    if (this.isMarker(this.pos)) return -1;
    return this.col;
  }

  atLineStart() {
    for (let i = this.ls; i < this.pos; i++) if (this.s[i] !== " ") return false;
    return true;
  }

  isDash() {
    return this.ch() === "-" && this.blank(1);
  }

  empty(line = this.line, col = this.col): YScalar {
    return { kind: "scalar", value: "", style: "plain", line, col };
  }

  /* ------------------------------------------------------------------ documents */

  documents(): YDoc[] {
    const docs: YDoc[] = [];
    let r = this.here();
    while (r === -2) r = this.nextLine();
    for (;;) {
      const directives: string[] = [];
      const tagHandles: Record<string, string> = {};
      while (this.pos < this.s.length && this.col === 0 && this.ch() === "%") {
        const text = this.s.slice(this.pos, this.lineEnd(this.pos)).trim();
        directives.push(text);
        const m = /^%TAG\s+(!\S*)\s+(\S+)/.exec(text);
        if (m) tagHandles[m[1]!] = m[2]!;
        this.pos = this.lineEnd(this.pos);
        this.nextLine();
      }
      let start = false;
      let contents: YNode | null = null;
      const head = this.pending.length;
      if (this.s.startsWith("---", this.pos) && this.isMarker(this.pos)) {
        start = true;
        this.pos += 3;
        if (this.inlineSpace()) {
          if (this.nextLine() >= 0) contents = this.block(-1, { compact: false, seqAtIndent: false });
        } else contents = this.block(-1, { compact: true, seqAtIndent: false });
      } else if (this.indentHere() >= 0) {
        contents = this.block(-1, { compact: false, seqAtIndent: false });
      } else if (directives.length) this.fail("unexpected");
      if (contents && ((contents.kind !== "map" && contents.kind !== "seq") || contents.flow)) {
        const c = this.pending.splice(0, head);
        if (c.length) contents.before = [...c, ...(contents.before ?? [])];
      }
      if (this.indentHere() >= 0) this.fail(this.ch() === "-" ? "bad_indent" : "unexpected");
      let end = false;
      if (this.s.startsWith("...", this.pos) && this.isMarker(this.pos)) {
        end = true;
        this.pos += 3;
        this.endLine();
        this.nextLine();
      }
      if (contents || start || directives.length || end) docs.push({ contents, directives, start, end, after: this.take() ?? [], tagHandles });
      if (this.pos >= this.s.length) break;
      if (!this.isMarker(this.pos)) this.fail("unexpected");
    }
    if (this.pending.length) {
      if (docs.length) docs[docs.length - 1]!.after.push(...this.pending);
      else docs.push({ contents: null, directives: [], start: false, end: false, after: this.pending, tagHandles: {} });
    }
    return docs;
  }

  /* ------------------------------------------------------------------ block context */

  properties(): { anchor?: string; tag?: string } | null {
    let anchor: string | undefined;
    let tag: string | undefined;
    for (;;) {
      const c = this.ch();
      if (c === "&" && anchor === undefined) {
        const start = ++this.pos;
        while (!this.blank() && !(this.flow && FLOW_INDICATORS.includes(this.ch()))) this.pos++;
        if (this.pos === start) this.fail("unexpected");
        anchor = this.s.slice(start, this.pos);
      } else if (c === "!" && tag === undefined) {
        const start = this.pos;
        if (this.ch(1) === "<") {
          const end = this.s.indexOf(">", this.pos);
          if (end < 0 || end > this.lineEnd(this.pos)) this.fail("unexpected");
          this.pos = end + 1;
        } else while (!this.blank() && !(this.flow && FLOW_INDICATORS.includes(this.ch()))) this.pos++;
        tag = this.s.slice(start, this.pos);
      } else break;
      if (!this.blank() && !(this.flow && FLOW_INDICATORS.includes(this.ch()))) this.fail("unexpected");
      while (this.ch() === " " || this.ch() === "\t") this.pos++;
    }
    return anchor === undefined && tag === undefined ? null : { anchor, tag };
  }

  /** A node whose first character is at the current position. `indent`: the parent collection's indentation. */
  block(indent: number, opts: Opts): YNode {
    if (++this.depth > MAX_DEPTH) this.fail("too_deep");
    try {
      const lineStart = this.atLineStart();
      const line = this.line;
      const col = this.col;
      const props = this.properties();
      if (props && this.inlineSpace()) {
        const n = this.nextLine();
        let node: YNode;
        if (n > indent) node = this.block(indent, { compact: false, seqAtIndent: false });
        else if (n === indent && opts.seqAtIndent && this.isDash()) node = this.blockSeq(indent);
        else node = this.empty(line, col);
        return withProps(node, props);
      }
      const c = this.ch();
      const nested = lineStart || opts.compact;
      if (c === "-" && this.blank(1)) {
        if (!nested) this.fail("unexpected");
        return withProps(this.blockSeq(this.col), props);
      }
      if (c === "?" && this.blank(1)) {
        if (!nested) this.fail("unexpected");
        return withProps(this.blockMap(this.col, null), props);
      }
      if (c === "|" || c === ">") return withProps(this.blockScalar(indent), props);
      const keyCol = this.col;
      const node = this.simple();
      const save = this.pos;
      while (this.ch() === " " || this.ch() === "\t") this.pos++;
      if (this.ch() === ":" && this.blank(1)) {
        if (!nested) this.fail("colon_not_allowed");
        if (node.line !== this.line) this.fail("multiline_key", this.pos);
        // Properties written on the key's line belong to the key.
        this.pos = save;
        return this.blockMap(props ? col : keyCol, withProps(node, props));
      }
      this.pos = save;
      if (node.kind === "scalar" && node.style === "plain") this.continuePlain(node, indent);
      this.last = node;
      this.endLine();
      this.nextLine();
      return withProps(node, props);
    } finally {
      this.depth--;
    }
  }

  blockSeq(n: number): YSeq {
    const seq: YSeq = { kind: "seq", items: [], flow: false, line: this.line, col: n };
    for (;;) {
      const before = this.take();
      const line = this.line;
      const col = this.col;
      this.pos++;
      this.last = null;
      let item: YNode;
      if (this.inlineSpace()) {
        const ind = this.nextLine();
        item = ind > n ? this.block(n, { compact: false, seqAtIndent: false }) : this.empty(line, col + 1);
      } else item = this.block(n, { compact: true, seqAtIndent: false });
      if (before) item.before = [...before, ...(item.before ?? [])];
      seq.items.push(item);
      const ind = this.indentHere();
      if (ind < n) break;
      if (ind > n) this.fail("bad_indent");
      if (!this.isDash()) break;
    }
    return seq;
  }

  blockMap(n: number, first: YNode | null): YMap {
    const map: YMap = { kind: "map", pairs: [], flow: false, line: first?.line ?? this.line, col: n };
    let key = first;
    for (;;) {
      const before = this.take();
      let explicit = false;
      if (!key) {
        if (this.ch() === "?" && this.blank(1)) {
          explicit = true;
          const line = this.line;
          this.pos++;
          this.last = null;
          if (this.inlineSpace()) {
            const ind = this.nextLine();
            key = ind > n ? this.block(n, { compact: false, seqAtIndent: false }) : this.empty(line);
          } else key = this.block(n, { compact: true, seqAtIndent: false });
        } else {
          const props = this.properties();
          key = withProps(this.simple(), props);
          if (key.line !== this.line) this.fail("multiline_key");
          while (this.ch() === " " || this.ch() === "\t") this.pos++;
        }
      }
      const pair: YPair = { key, value: this.empty(), line: key.line };
      if (before) pair.before = before;
      if (explicit) {
        pair.explicit = true;
        if (this.indentHere() === n && this.ch() === ":" && this.blank(1)) {
          this.pos++;
          this.last = pair;
          if (this.inlineSpace()) {
            const ind = this.nextLine();
            pair.value = ind > n ? this.block(n, { compact: false, seqAtIndent: false }) : this.empty();
          } else pair.value = this.block(n, { compact: true, seqAtIndent: false });
        }
      } else {
        if (this.ch() !== ":" || !this.blank(1)) this.fail("expected_colon");
        this.pos++;
        this.last = pair;
        const valueLine = this.line;
        if (this.inlineSpace()) {
          const ind = this.nextLine();
          if (ind > n) pair.value = this.block(n, { compact: false, seqAtIndent: false });
          else if (ind === n && this.isDash()) pair.value = this.blockSeq(n);
          else pair.value = this.empty(valueLine);
        } else pair.value = this.block(n, { compact: false, seqAtIndent: true });
      }
      map.pairs.push(pair);
      const ind = this.indentHere();
      if (ind < n) break;
      if (ind > n) this.fail("bad_indent");
      key = null;
    }
    return map;
  }

  blockScalar(indent: number): YScalar {
    const style = this.ch() === "|" ? "literal" : "folded";
    const node: YScalar = { kind: "scalar", value: "", style, line: this.line, col: this.col };
    this.pos++;
    let chomp: "clip" | "strip" | "keep" = "clip";
    let explicit = 0;
    for (let k = 0; k < 2; k++) {
      const c = this.ch();
      if (c === "+" && chomp === "clip") chomp = "keep";
      else if (c === "-" && chomp === "clip") chomp = "strip";
      else if (c >= "1" && c <= "9" && !explicit) explicit = c.charCodeAt(0) - 48;
      else break;
      this.pos++;
    }
    if (!this.blank()) this.fail("bad_block_scalar");
    this.last = node;
    this.endLine();
    let contentIndent = explicit ? (indent >= 0 ? indent + explicit : explicit) : -1;
    const lines: string[] = [];
    let maxEmpty = 0;
    let endPos = this.pos;
    let endLine = this.line;
    let endLs = this.ls;
    let finalBreak = false;
    let p = this.pos;
    let lineNo = this.line;
    for (;;) {
      if (p >= this.s.length) break;
      // Past the break at p.
      let q = p;
      if (this.s[q] === "\r") q++;
      if (this.s[q] === "\n") q++;
      if (q >= this.s.length) break;
      let i = q;
      while (this.s[i] === " ") i++;
      const sp = i - q;
      const lineEnd = this.lineEnd(i);
      const onlySpaces = i === lineEnd;
      if (onlySpaces) {
        if (contentIndent < 0) maxEmpty = Math.max(maxEmpty, sp);
        lines.push(contentIndent >= 0 && sp > contentIndent ? this.s.slice(q + contentIndent, lineEnd) : "");
      } else {
        if (q + 3 <= this.s.length && sp === 0 && (this.s.startsWith("---", q) || this.s.startsWith("...", q)) && (this.eolAt(q + 3) || this.s[q + 3] === " " || this.s[q + 3] === "\t")) break;
        if (contentIndent < 0) {
          if (sp <= indent) break;
          if (maxEmpty > sp) this.fail("bad_block_scalar", q);
          contentIndent = sp;
        }
        if (sp < contentIndent) break;
        lines.push(this.s.slice(q + contentIndent, lineEnd));
      }
      lineNo++;
      endPos = lineEnd;
      endLine = lineNo;
      endLs = q;
      finalBreak = lineEnd < this.s.length;
      p = lineEnd;
    }
    // Lines after the last content line that were only spaces belong to trailing breaks.
    let last = lines.length;
    while (last > 0 && lines[last - 1] === "") last--;
    const body = lines.slice(0, last);
    const trailing = lines.length - last;
    let text: string;
    if (style === "literal") text = body.join("\n");
    else {
      text = "";
      let lead = 0;
      while (lead < body.length && body[lead] === "") lead++;
      text = "\n".repeat(lead);
      let prevMore = false;
      let empties = 0;
      for (let k = lead; k < body.length; k++) {
        const ln = body[k]!;
        if (ln === "") {
          empties++;
          continue;
        }
        const more = ln[0] === " " || ln[0] === "\t";
        if (k === lead) text += ln;
        else if (!more && !prevMore) text += (empties ? "\n".repeat(empties) : " ") + ln;
        else text += "\n".repeat(empties + 1) + ln;
        empties = 0;
        prevMore = more;
      }
    }
    if (!body.length) text = chomp === "keep" ? "\n".repeat(trailing) : "";
    else if (chomp === "clip") text += body.length === lines.length && !finalBreak ? "" : "\n";
    else if (chomp === "keep") text += (body.length === lines.length && !finalBreak ? "" : "\n") + "\n".repeat(trailing);
    node.value = text;
    node.lines = lines;
    node.chomp = chomp;
    this.pos = endPos;
    this.line = endLine;
    this.ls = endLs;
    this.nextLine();
    return node;
  }

  /** Further lines of a plain scalar in block context. */
  continuePlain(node: YScalar, indent: number) {
    for (;;) {
      if (!this.eol() || this.pos >= this.s.length) return;
      let p = this.pos;
      let blanks = 0;
      let lineNo = this.line;
      let q = 0;
      let j = 0;
      for (;;) {
        if (p >= this.s.length) return;
        q = p;
        if (this.s[q] === "\r") q++;
        if (this.s[q] === "\n") q++;
        lineNo++;
        j = q;
        while (this.s[j] === " " || this.s[j] === "\t") j++;
        if (this.eolAt(j)) {
          if (j >= this.s.length) return;
          blanks++;
          p = j;
          continue;
        }
        break;
      }
      let sp = q;
      while (this.s[sp] === " ") sp++;
      if (this.s[j] === "#" || sp - q <= indent) return;
      if (sp === q && (this.s.startsWith("---", q) || this.s.startsWith("...", q)) && (this.eolAt(q + 3) || this.s[q + 3] === " " || this.s[q + 3] === "\t")) return;
      this.pos = j;
      this.line = lineNo;
      this.ls = q;
      const seg = this.plainSegment();
      node.value += (blanks ? "\n".repeat(blanks) : " ") + seg;
      if (this.ch() === ":" && this.blank(1)) this.fail("colon_not_allowed");
      this.last = node;
      if (!this.eol()) return;
    }
  }

  /** Plain text up to ": ", " #", a line end, or in flow context a flow indicator. Trailing spaces are dropped. */
  plainSegment(): string {
    const start = this.pos;
    let end = this.pos;
    for (;;) {
      const c = this.ch();
      if (this.eol()) break;
      if (c === ":" && (this.blank(1) || (this.flow && FLOW_INDICATORS.includes(this.ch(1))))) break;
      if (c === "#" && (this.s[this.pos - 1] === " " || this.s[this.pos - 1] === "\t")) break;
      if (this.flow && FLOW_INDICATORS.includes(c)) break;
      this.pos++;
      if (c !== " " && c !== "\t") end = this.pos;
    }
    const text = this.s.slice(start, end);
    this.pos = end;
    return text;
  }

  /* ------------------------------------------------------------------ nodes in both contexts */

  simple(): YNode {
    const c = this.ch();
    if (c === "[" || c === "{") return this.flowCollection();
    if (c === '"' || c === "'") return this.quoted();
    if (c === "*") {
      const line = this.line;
      const col = this.col;
      const start = ++this.pos;
      while (!this.blank() && !(this.flow && FLOW_INDICATORS.includes(this.ch()))) this.pos++;
      if (this.pos === start) this.fail("unexpected");
      const node: YAlias = { kind: "alias", name: this.s.slice(start, this.pos), line, col };
      this.last = node;
      return node;
    }
    if (this.eol()) return this.empty();
    if ("@`".includes(c) || (c === "%" && !this.flow) || (!this.flow && ",]}".includes(c)) || ((c === "|" || c === ">") && this.flow) || c === "#") this.fail("unexpected");
    if ((c === "-" || c === "?" || c === ":") && (this.blank(1) || (this.flow && FLOW_INDICATORS.includes(this.ch(1))))) {
      if (c !== ":" || !this.flow) this.fail("unexpected");
    }
    const node: YScalar = { kind: "scalar", value: "", style: "plain", line: this.line, col: this.col };
    node.value = this.plainSegment();
    if (this.flow) {
      // Plain scalars may span lines in flow context.
      for (;;) {
        if (!this.eol() || this.pos >= this.s.length) break;
        const save = { pos: this.pos, line: this.line, ls: this.ls };
        let blanks = 0;
        this.newline();
        for (;;) {
          while (this.ch() === " " || this.ch() === "\t") this.pos++;
          if (this.eol() && this.pos < this.s.length) {
            blanks++;
            this.newline();
            continue;
          }
          break;
        }
        const n = this.ch();
        if (n === "" || n === "#" || FLOW_INDICATORS.includes(n) || (n === ":" && (this.blank(1) || FLOW_INDICATORS.includes(this.ch(1))))) {
          Object.assign(this, save);
          break;
        }
        node.value += (blanks ? "\n".repeat(blanks) : " ") + this.plainSegment();
      }
    }
    this.last = node;
    return node;
  }

  quoted(): YScalar {
    const q = this.ch();
    const node: YScalar = { kind: "scalar", value: "", style: q === "'" ? "single" : "double", line: this.line, col: this.col };
    const open = this.pos;
    this.pos++;
    let out = "";
    let keep = 0;
    for (;;) {
      if (this.pos >= this.s.length) this.fail("unclosed_quote", open);
      const c = this.s[this.pos]!;
      if (q === "'" && c === "'") {
        if (this.ch(1) === "'") {
          out += "'";
          this.pos += 2;
          keep = out.length;
          continue;
        }
        this.pos++;
        break;
      }
      if (q === '"' && c === '"') {
        this.pos++;
        break;
      }
      if (q === '"' && c === "\\") {
        const e = this.ch(1);
        if (e === "\n" || e === "\r") {
          this.pos++;
          this.newline();
          while (this.ch() === " " || this.ch() === "\t") this.pos++;
          keep = out.length;
          continue;
        }
        const simple: Record<string, string> = { "0": "\0", a: "\x07", b: "\b", t: "\t", "\t": "\t", n: "\n", v: "\v", f: "\f", r: "\r", e: "\x1b", " ": " ", '"': '"', "/": "/", "\\": "\\", N: "\u0085", _: "\u00a0", L: "\u2028", P: "\u2029" };
        if (e in simple) {
          out += simple[e];
          this.pos += 2;
        } else if (e === "x" || e === "u" || e === "U") {
          const len = e === "x" ? 2 : e === "u" ? 4 : 8;
          const hex = this.s.slice(this.pos + 2, this.pos + 2 + len);
          if (!new RegExp(`^[0-9a-fA-F]{${len}}$`).test(hex)) this.fail("bad_escape");
          const cp = parseInt(hex, 16);
          if (cp > 0x10ffff) this.fail("bad_escape");
          out += String.fromCodePoint(cp);
          this.pos += 2 + len;
        } else this.fail("bad_escape");
        keep = out.length;
        continue;
      }
      if (c === "\n" || c === "\r") {
        let t = out.length;
        while (t > keep && (out[t - 1] === " " || out[t - 1] === "\t")) t--;
        out = out.slice(0, t);
        let breaks = 0;
        for (;;) {
          this.newline();
          breaks++;
          while (this.ch() === " " || this.ch() === "\t") this.pos++;
          if (!(this.eol() && this.pos < this.s.length)) break;
        }
        if (this.pos >= this.s.length) this.fail("unclosed_quote", open);
        out += breaks === 1 ? " " : "\n".repeat(breaks - 1);
        continue;
      }
      out += c;
      this.pos++;
    }
    node.value = out;
    this.last = node;
    return node;
  }

  flowSpace() {
    for (;;) {
      const c = this.ch();
      if (c === " " || c === "\t") this.pos++;
      else if (c === "\n" || c === "\r") this.newline();
      else if (c === "#" && (this.pos === this.ls || this.s[this.pos - 1] === " " || this.s[this.pos - 1] === "\t")) {
        const end = this.lineEnd(this.pos);
        this.flowComments.push(this.s.slice(this.pos, end).trimEnd());
        this.pos = end;
      } else break;
    }
  }

  flowNode(): YNode {
    const props = this.properties();
    const c = this.ch();
    if (props && (c === "," || c === "]" || c === "}" || (c === ":" && (this.blank(1) || FLOW_INDICATORS.includes(this.ch(1)))))) return withProps(this.empty(), props);
    if (props) this.flowSpace();
    return withProps(this.simple(), props);
  }

  flowCollection(): YSeq | YMap {
    if (++this.depth > MAX_DEPTH) this.fail("too_deep");
    const open = this.pos;
    const isSeq = this.ch() === "[";
    const close = isSeq ? "]" : "}";
    const outer = this.flow === 0;
    const line = this.line;
    const col = this.col;
    this.pos++;
    this.flow++;
    const node: YSeq | YMap = isSeq ? { kind: "seq", items: [], flow: true, line, col } : { kind: "map", pairs: [], flow: true, line, col };
    for (;;) {
      this.flowSpace();
      if (this.pos >= this.s.length) this.fail("unclosed_flow", open);
      if (this.ch() === close) {
        this.pos++;
        break;
      }
      if (this.ch() === ",") this.fail("unexpected");
      let explicit = false;
      if (this.ch() === "?" && this.blank(1)) {
        this.pos++;
        explicit = true;
        this.flowSpace();
      }
      const keyLine = this.line;
      const k: YNode = this.ch() === ":" && (this.blank(1) || FLOW_INDICATORS.includes(this.ch(1))) ? this.empty() : this.ch() === "," || this.ch() === close ? this.empty() : this.flowNode();
      const jsonLike = k.kind !== "scalar" || k.style === "single" || k.style === "double";
      this.flowSpace();
      if (this.ch() === ":" && (this.blank(1) || FLOW_INDICATORS.includes(this.ch(1)) || jsonLike)) {
        this.pos++;
        this.flowSpace();
        const v = this.ch() === "," || this.ch() === close ? this.empty() : this.flowNode();
        const pair: YPair = { key: k, value: v, line: keyLine, explicit };
        if (node.kind === "seq") node.items.push({ kind: "map", pairs: [pair], flow: true, line: k.line, col: k.col });
        else node.pairs.push(pair);
      } else if (node.kind === "map") node.pairs.push({ key: k, value: this.empty(), line: keyLine, explicit });
      else node.items.push(k);
      this.flowSpace();
      if (this.ch() === ",") {
        this.pos++;
        continue;
      }
      if (this.ch() === close) {
        this.pos++;
        break;
      }
      if (this.pos >= this.s.length) this.fail("unclosed_flow", open);
      this.fail("unexpected");
    }
    this.flow--;
    this.depth--;
    if (outer && this.flowComments.length) {
      node.before = this.flowComments;
      this.flowComments = [];
    }
    this.last = node;
    return node;
  }
}

function withProps<T extends YNode>(node: T, props: { anchor?: string; tag?: string } | null): T {
  if (props?.anchor !== undefined) node.anchor = props.anchor;
  if (props?.tag !== undefined) node.tag = props.tag;
  return node;
}

export function parseYaml(src: string): YDoc[] {
  return new Parser(src).documents();
}

/* ======================================================================= resolving */

export type YamlWarningKind = "yaml11_bool" | "yaml11_number" | "special_float" | "complex_key" | "custom_tag" | "duplicate_json_key";

export interface YamlWarning {
  kind: YamlWarningKind;
  line: number;
  text: string;
}

const NULL_RE = /^(?:~|null|Null|NULL)?$/;
const BOOL_RE = /^(?:true|True|TRUE|false|False|FALSE)$/;
const INT_RE = /^[-+]?[0-9]+$/;
const OCT_RE = /^0o[0-7]+$/;
const HEX_RE = /^0x[0-9a-fA-F]+$/;
const FLOAT_RE = /^[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?$/;
const INF_RE = /^[-+]?\.(?:inf|Inf|INF)$/;
const NAN_RE = /^\.(?:nan|NaN|NAN)$/;
const YAML11_BOOL = /^(?:y|Y|yes|Yes|YES|n|N|no|No|NO|on|On|ON|off|Off|OFF)$/;
const YAML11_NUMBER = /^[-+]?(?:0[0-7_]+|0b[01_]+|0x[0-9a-fA-F_]*_[0-9a-fA-F_]*|[0-9][0-9_]*(?::[0-5]?[0-9])+(?:\.[0-9_]*)?|[0-9][0-9_]*_[0-9_]*(?:\.[0-9_]*)?|[0-9]+\.[0-9]*_[0-9_]*)$/;
const JSON_NUMBER = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][-+]?[0-9]+)?$/;

/** How a plain scalar resolves under the YAML 1.2 core schema. */
export function plainType(v: string): "null" | "bool" | "int" | "float" | "str" {
  if (NULL_RE.test(v)) return "null";
  if (BOOL_RE.test(v)) return "bool";
  if (INT_RE.test(v) || OCT_RE.test(v) || HEX_RE.test(v)) return "int";
  if (FLOAT_RE.test(v) || INF_RE.test(v) || NAN_RE.test(v)) return "float";
  return "str";
}

const MAX_NODES = 1_000_000;

interface Ctx {
  anchors: Map<string, JsonNode>;
  sizes: WeakMap<JsonNode, number>;
  total: number;
  warnings: YamlWarning[];
  handles: Record<string, string>;
}

function resolveTag(tag: string, handles: Record<string, string>): string {
  if (tag.startsWith("!<")) return tag.slice(2, -1);
  if (tag.startsWith("!!")) return (handles["!!"] ?? "tag:yaml.org,2002:") + tag.slice(2);
  const m = /^(![\w-]*!)(.*)$/.exec(tag);
  if (m && handles[m[1]!]) return handles[m[1]!] + m[2];
  return tag;
}

function size(node: JsonNode, ctx: Ctx): number {
  const known = ctx.sizes.get(node);
  if (known !== undefined) return known;
  let n = 1;
  if (node.kind === "object") for (const m of node.members) n += size(m.value, ctx);
  else if (node.kind === "array") for (const i of node.items) n += size(i, ctx);
  ctx.sizes.set(node, n);
  return n;
}

function intRaw(v: string): string {
  const neg = v.startsWith("-");
  const body = v.replace(/^[-+]/, "");
  const digits = body.startsWith("0o") ? BigInt(`0o${body.slice(2)}`).toString() : body.startsWith("0x") ? BigInt(body).toString() : body.replace(/^0+(?=\d)/, "");
  return (neg && digits !== "0" ? "-" : neg ? "-" : "") + digits;
}

function floatRaw(v: string, line: number, ctx: Ctx): string {
  if (INF_RE.test(v) || NAN_RE.test(v)) {
    ctx.warnings.push({ kind: "special_float", line, text: v });
    return "null";
  }
  const t = v.replace(/^\+/, "");
  if (JSON_NUMBER.test(t)) return t;
  const n = Number(t);
  return Number.isFinite(n) ? String(n) : "null";
}

function scalarJson(node: YScalar, ctx: Ctx): JsonNode {
  const v = node.value;
  const str = (): JsonNode => ({ kind: "scalar", raw: JSON.stringify(v) });
  if (node.tag !== undefined) {
    const tag = resolveTag(node.tag, ctx.handles);
    const core = "tag:yaml.org,2002:";
    if (tag === "!" || tag === `${core}str` || tag === `${core}binary` || tag === `${core}timestamp`) return str();
    if (tag === `${core}null`) return { kind: "scalar", raw: "null" };
    if (tag === `${core}bool`) return BOOL_RE.test(v) ? { kind: "scalar", raw: v.toLowerCase() } : str();
    if (tag === `${core}int`) return plainType(v) === "int" ? { kind: "scalar", raw: intRaw(v) } : str();
    if (tag === `${core}float`) return plainType(v) === "int" || plainType(v) === "float" ? { kind: "scalar", raw: floatRaw(v, node.line, ctx) } : str();
    if (!tag.startsWith(core)) ctx.warnings.push({ kind: "custom_tag", line: node.line, text: node.tag });
    if (node.style !== "plain") return str();
  } else if (node.style !== "plain") return str();
  switch (plainType(v)) {
    case "null":
      return { kind: "scalar", raw: "null" };
    case "bool":
      return { kind: "scalar", raw: v.toLowerCase() };
    case "int":
      if (/^[-+]?0[0-9]+$/.test(v)) ctx.warnings.push({ kind: "yaml11_number", line: node.line, text: v });
      return { kind: "scalar", raw: intRaw(v) };
    case "float":
      return { kind: "scalar", raw: floatRaw(v, node.line, ctx) };
    default:
      if (YAML11_BOOL.test(v)) ctx.warnings.push({ kind: "yaml11_bool", line: node.line, text: v });
      else if (YAML11_NUMBER.test(v)) ctx.warnings.push({ kind: "yaml11_number", line: node.line, text: v });
      return str();
  }
}

function keyText(key: JsonNode, line: number, ctx: Ctx): string {
  if (key.kind === "scalar") return key.raw.startsWith('"') ? (JSON.parse(key.raw) as string) : key.raw;
  const text = serialize(key);
  ctx.warnings.push({ kind: "complex_key", line, text: text.length > 60 ? `${text.slice(0, 57)}…` : text });
  return text;
}

function serialize(node: JsonNode): string {
  if (node.kind === "scalar") return node.raw;
  if (node.kind === "array") return `[${node.items.map(serialize).join(",")}]`;
  return `{${node.members.map((m) => `${m.key}:${serialize(m.value)}`).join(",")}}`;
}

function toJson(node: YNode, ctx: Ctx, depth: number): JsonNode {
  if (depth > MAX_DEPTH) throw new YamlError("too_deep", node.line, node.col + 1);
  let out: JsonNode;
  if (node.kind === "alias") {
    const target = ctx.anchors.get(node.name);
    if (!target) throw new YamlError("undefined_alias", node.line, node.col + 1, node.name);
    ctx.total += size(target, ctx);
    if (ctx.total > MAX_NODES) throw new YamlError("alias_limit", node.line, node.col + 1);
    return target;
  }
  ctx.total++;
  if (node.kind === "scalar") out = scalarJson(node, ctx);
  else if (node.kind === "seq") out = { kind: "array", items: node.items.map((i) => toJson(i, ctx, depth + 1)) };
  else {
    const members: { key: string; value: JsonNode }[] = [];
    const explicitKeys = new Map<string, number>();
    const merges: { value: JsonNode; line: number; col: number }[] = [];
    const resolved: ({ key: string; value: JsonNode } | { merge: number })[] = [];
    for (const pair of node.pairs) {
      const isMerge = pair.key.kind === "scalar" && pair.key.style === "plain" && pair.key.value === "<<" && (pair.key.tag === undefined || resolveTag(pair.key.tag, ctx.handles) === "tag:yaml.org,2002:merge");
      if (isMerge) {
        merges.push({ value: toJson(pair.value, ctx, depth + 1), line: pair.value.line, col: pair.value.col });
        resolved.push({ merge: merges.length - 1 });
        continue;
      }
      const key = keyText(toJson(pair.key, ctx, depth + 1), pair.line, ctx);
      if (explicitKeys.has(key)) throw new YamlError("duplicate_key", pair.key.line, pair.key.col + 1, key);
      explicitKeys.set(key, pair.line);
      resolved.push({ key: JSON.stringify(key), value: toJson(pair.value, ctx, depth + 1) });
    }
    const added = new Set<string>();
    for (const r of resolved) {
      if ("key" in r) {
        members.push(r);
        continue;
      }
      const m = merges[r.merge]!;
      const sources = m.value.kind === "array" ? m.value.items : [m.value];
      for (const src of sources) {
        if (src.kind !== "object") throw new YamlError("bad_merge", m.line, m.col + 1);
        for (const member of src.members) {
          const k = JSON.parse(member.key) as string;
          if (explicitKeys.has(k) || added.has(k)) continue;
          added.add(k);
          members.push(member);
        }
      }
    }
    out = { kind: "object", members };
  }
  if (node.anchor !== undefined) ctx.anchors.set(node.anchor, out);
  return out;
}

export interface YamlToJsonResult {
  /** One per document; several documents become an array in `root`. */
  documents: JsonNode[];
  root: JsonNode;
  warnings: YamlWarning[];
}

export function yamlToJson(src: string): YamlToJsonResult {
  const docs = parseYaml(src);
  const warnings: YamlWarning[] = [];
  const documents = docs.map((d) => {
    const ctx: Ctx = { anchors: new Map(), sizes: new WeakMap(), total: 0, warnings, handles: d.tagHandles };
    return d.contents ? toJson(d.contents, ctx, 0) : ({ kind: "scalar", raw: "null" } as JsonNode);
  });
  const root: JsonNode = documents.length === 1 ? documents[0]! : documents.length === 0 ? { kind: "scalar", raw: "null" } : { kind: "array", items: documents };
  return { documents, root, warnings: dedupeWarnings(warnings) };
}

function dedupeWarnings(list: YamlWarning[]): YamlWarning[] {
  const seen = new Set<string>();
  return list.filter((w) => {
    const k = `${w.kind}|${w.line}|${w.text}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export interface YamlStats {
  documents: number;
  mappings: number;
  sequences: number;
  scalars: number;
  anchors: number;
  aliases: number;
  comments: number;
  depth: number;
}

export interface YamlValidation {
  stats: YamlStats;
  warnings: YamlWarning[];
}

/** Parse every document and resolve it (duplicate keys, aliases, merges); throws YamlError on the first problem. */
export function validateYaml(src: string): YamlValidation {
  const docs = parseYaml(src);
  const { warnings } = yamlToJson(src);
  const stats: YamlStats = { documents: docs.filter((d) => d.contents || d.start).length, mappings: 0, sequences: 0, scalars: 0, anchors: 0, aliases: 0, comments: 0, depth: 0 };
  const walk = (n: YNode, depth: number) => {
    stats.depth = Math.max(stats.depth, depth);
    if (n.anchor !== undefined) stats.anchors++;
    stats.comments += (n.before?.length ?? 0) + (n.trailing ? 1 : 0);
    if (n.kind === "alias") stats.aliases++;
    else if (n.kind === "scalar") stats.scalars++;
    else if (n.kind === "seq") {
      stats.sequences++;
      n.items.forEach((i) => walk(i, depth + 1));
    } else {
      stats.mappings++;
      for (const p of n.pairs) {
        stats.comments += (p.before?.length ?? 0) + (p.trailing ? 1 : 0);
        walk(p.key, depth + 1);
        walk(p.value, depth + 1);
      }
    }
  };
  for (const d of docs) {
    stats.comments += d.after.length;
    if (d.contents) walk(d.contents, 1);
  }
  return { stats, warnings };
}

/* ======================================================================= writing */

export interface YamlWriteOptions {
  indent: 2 | 4;
  /** Indent a sequence under its mapping key ("key:\n  - a") instead of "key:\n- a". */
  indentSequences: boolean;
}

const pad = (n: number) => " ".repeat(n);

function printable(v: string) {
  return !/[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029\ufeff\ud800-\udfff]/.test(v.replace(/[\ud800-\udbff][\udc00-\udfff]/g, ""));
}

/** Can this text be written as a plain scalar that reads back as the same text? */
function plainSafe(v: string, flow: boolean): boolean {
  if (!v || v !== v.trim() || /[\n\r\t]/.test(v) || !printable(v)) return false;
  const c = v[0]!;
  if ("[]{},#&*!|>'\"%@`".includes(c)) return false;
  if ((c === "-" || c === "?" || c === ":") && (v.length === 1 || v[1] === " " || (flow && FLOW_INDICATORS.includes(v[1]!)))) return false;
  if (v.startsWith("---") || v.startsWith("...")) return false;
  if (v.includes(": ") || v.includes(" #") || v.endsWith(":")) return false;
  if (flow && /[,[\]{}]/.test(v)) return false;
  return true;
}

function doubleQuoted(v: string): string {
  let out = '"';
  for (const ch of v) {
    const c = ch.codePointAt(0)!;
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\t") out += "\\t";
    else if (ch === "\r") out += "\\r";
    else if (c === 0) out += "\\0";
    else if (c < 0x20 || c === 0x7f) out += `\\x${c.toString(16).padStart(2, "0")}`;
    else if ((c >= 0x80 && c <= 0x9f) || c === 0x2028 || c === 0x2029 || c === 0xfeff || (c >= 0xd800 && c <= 0xdfff)) out += `\\u${c.toString(16).padStart(4, "0")}`;
    else out += ch;
  }
  return `${out}"`;
}

/** Text of a string scalar that must read back as a string. */
function stringText(v: string, flow: boolean): string {
  if (plainSafe(v, flow) && plainType(v) === "str" && !YAML11_BOOL.test(v) && !YAML11_NUMBER.test(v)) return v;
  if (!/[\n\r]/.test(v) && printable(v) && !/\t/.test(v)) return `'${v.replace(/'/g, "''")}'`;
  return doubleQuoted(v);
}

function scalarText(n: YScalar, flow: boolean): string {
  const v = n.value;
  if (n.style === "plain") {
    if (!v) return "";
    if (plainSafe(v, flow)) return v;
    return n.tag === undefined && plainType(v) !== "str" ? v : stringText(v, flow);
  }
  if (n.style === "single" && !/[\n\r]/.test(v) && printable(v)) return `'${v.replace(/'/g, "''")}'`;
  if (n.style === "single" || n.style === "double") return doubleQuoted(v);
  return stringText(v, flow);
}

/** Block scalar lines for a string, or null when it is safer quoted. */
function literalLines(v: string): { lines: string[]; chomp: "clip" | "strip" | "keep" } | null {
  if (!v.includes("\n") || /\r/.test(v) || !printable(v.replace(/\t/g, ""))) return null;
  let trailing = 0;
  while (trailing < v.length && v[v.length - 1 - trailing] === "\n") trailing++;
  const body = v.slice(0, v.length - trailing);
  if (!body) return null;
  const lines = body.split("\n");
  if (lines.some((l) => /[ \t]$/.test(l))) return null;
  const chomp = trailing === 0 ? "strip" : trailing === 1 ? "clip" : "keep";
  for (let k = 1; k < trailing; k++) lines.push("");
  return { lines, chomp };
}

class Writer {
  out: string[] = [];
  constructor(readonly o: YamlWriteOptions) {}

  props(n: YNode) {
    return [n.anchor !== undefined ? `&${n.anchor}` : "", n.tag ?? ""].filter(Boolean).join(" ");
  }

  comments(list: string[] | undefined, ind: number) {
    if (list) for (const c of list) this.out.push(pad(ind) + c);
  }

  /** Comments inside flow collections, shown before the line that holds them. */
  hoisted(n: YNode): string[] {
    const list: string[] = [];
    const walk = (x: YNode) => {
      if (x.kind === "seq" && x.flow) {
        if (x.before) list.push(...x.before);
      } else if (x.kind === "map" && x.flow && x.before) list.push(...x.before);
    };
    walk(n);
    return list;
  }

  flowText(n: YNode): string {
    const p = this.props(n);
    let body: string;
    if (n.kind === "alias") return `*${n.name}`;
    if (n.kind === "scalar") body = scalarText(n.style === "literal" || n.style === "folded" ? { ...n, style: "double" } : n, true);
    else if (n.kind === "seq") body = `[${n.items.map((i) => this.flowText(i)).join(", ")}]`;
    else body = n.pairs.length ? `{ ${n.pairs.map((pr) => this.flowPair(pr)).join(", ")} }` : "{}";
    if (n.kind === "map" && n.pairs.length) body = `{${body.slice(1, -1).trim() ? ` ${body.slice(2, -2)} ` : ""}}`;
    return [p, body].filter(Boolean).join(" ");
  }

  flowPair(pr: YPair) {
    const k = this.flowText(pr.key);
    const empty = pr.value.kind === "scalar" && pr.value.style === "plain" && pr.value.value === "" && pr.value.anchor === undefined && pr.value.tag === undefined;
    const kk = pr.key.kind === "alias" ? `${k} ` : k;
    return empty ? `${kk}:` : `${kk}: ${this.flowText(pr.value)}`;
  }

  isEmptyPlain(n: YNode) {
    return n.kind === "scalar" && n.style === "plain" && n.value === "" && n.anchor === undefined && n.tag === undefined;
  }

  inlineKey(k: YNode): string | null {
    if (k.kind === "alias") return `*${k.name} `;
    if (k.kind === "scalar" && !k.value.includes("\n") && k.style !== "literal" && k.style !== "folded") {
      const text = scalarText(k, false);
      return [this.props(k), text || "''"].filter(Boolean).join(" ");
    }
    if ((k.kind === "seq" || k.kind === "map") && (k.flow || (k.kind === "seq" ? !k.items.length : !k.pairs.length))) return this.flowText(k);
    return null;
  }

  /** Write `n` after `head` (text already on the line, without a trailing space). `ind`: the indentation of the line's collection. */
  node(n: YNode, head: string, ind: number, inSeq: boolean, headTrailing?: string) {
    const p = this.props(n);
    const join = (...parts: string[]) => [head, ...parts].filter(Boolean).join(" ");
    const tail = (t?: string) => (t ? ` ${t}` : "");
    if (n.kind === "alias") {
      this.out.push(join(`*${n.name}`) + tail(n.trailing ?? headTrailing));
      return;
    }
    if (n.kind === "scalar") {
      const block = n.style === "literal" || n.style === "folded" ? { lines: n.lines ?? [], chomp: n.chomp ?? "clip" } : null;
      const lit = block ?? (n.value.includes("\n") && n.style !== "single" && n.style !== "double" ? literalLines(n.value) : null);
      if (lit) {
        const style = n.style === "folded" ? ">" : "|";
        const first = lit.lines.find((l) => l !== "");
        const needIndent = first !== undefined && (first[0] === " " || first[0] === "\t");
        const contentInd = ind + this.o.indent;
        const indicator = needIndent ? String(contentInd - ind) : "";
        const chomp = lit.chomp === "strip" ? "-" : lit.chomp === "keep" ? "+" : "";
        this.out.push(join(p, style + indicator + chomp) + tail(n.trailing ?? headTrailing));
        for (const l of lit.lines) this.out.push(l === "" ? "" : pad(contentInd) + l);
        return;
      }
      const text = scalarText(n, false);
      this.out.push(join(p, text) + tail(n.trailing ?? headTrailing));
      return;
    }
    const isEmpty = n.kind === "seq" ? !n.items.length : !n.pairs.length;
    if (n.flow || isEmpty) {
      this.out.push(join(this.flowText(n)) + tail(n.trailing ?? headTrailing));
      return;
    }
    if (n.kind === "map") {
      const childInd = head ? (inSeq ? ind + 2 : ind + this.o.indent) : ind;
      if (head && inSeq && !p && !headTrailing && !n.pairs[0]!.before) {
        // "- key: value" with the rest of the mapping aligned under the first key.
        this.pairs(n.pairs, childInd, `${head} `);
        return;
      }
      if (head) this.out.push(join(p) + tail(headTrailing));
      else if (p) this.out.push(p);
      this.pairs(n.pairs, childInd, "");
      return;
    }
    const childInd = !head ? ind : inSeq ? ind + 2 : this.o.indentSequences ? ind + this.o.indent : ind;
    if (head && inSeq && !p && !headTrailing && !n.items[0]!.before) {
      this.items(n.items, childInd, `${head} `);
      return;
    }
    if (head) this.out.push(join(p) + tail(headTrailing));
    else if (p) this.out.push(p);
    this.items(n.items, childInd, "");
  }

  pairs(pairs: YPair[], ind: number, firstHead: string) {
    pairs.forEach((pr, i) => {
      const lead = i === 0 && firstHead ? firstHead : pad(ind);
      if (i > 0 || !firstHead) {
        this.comments(pr.before, ind);
        this.comments(this.hoisted(pr.key), ind);
        this.comments(this.hoisted(pr.value), ind);
      }
      const key = pr.explicit ? null : this.inlineKey(pr.key);
      if (key === null) {
        this.node(pr.key, `${lead}?`, ind, true);
        if (!this.isEmptyPlain(pr.value)) this.node(pr.value, `${pad(ind)}:`, ind, true, pr.trailing);
        return;
      }
      const head = `${lead}${key}:`.replace(/ :$/, " :");
      if (this.isEmptyPlain(pr.value)) {
        this.out.push(head + (pr.trailing ? ` ${pr.trailing}` : ""));
        return;
      }
      this.node(pr.value, head, ind, false, pr.trailing);
    });
  }

  items(items: YNode[], ind: number, firstHead: string) {
    items.forEach((it, i) => {
      const lead = i === 0 && firstHead ? firstHead : pad(ind);
      if (i > 0 || !firstHead) {
        this.comments(it.before, ind);
        this.comments(this.hoisted(it), ind);
      }
      if (this.isEmptyPlain(it)) {
        this.out.push(`${lead}-` + (it.trailing ? ` ${it.trailing}` : ""));
        return;
      }
      this.node(it, `${lead}-`, ind, true);
    });
  }

  document(d: YDoc, marker: boolean) {
    for (const dir of d.directives) this.out.push(dir);
    if (marker || d.directives.length) this.out.push("---");
    if (d.contents) {
      const c = d.contents;
      if ((c.kind === "map" || c.kind === "seq") && !c.flow) {
        if (c.before) this.comments(c.before, 0);
        const first = c.kind === "map" ? c.pairs[0] : undefined;
        if (first?.before) {
          this.comments(first.before, 0);
          this.comments(this.hoisted(first.key), 0);
          this.comments(this.hoisted(first.value), 0);
        }
        if (c.kind === "seq" && c.items[0]?.before) {
          this.comments(c.items[0].before, 0);
          this.comments(this.hoisted(c.items[0]), 0);
        }
        const p = this.props(c);
        if (p) this.out.push(p);
        if (c.kind === "map") this.pairs(c.pairs, 0, "\0");
        else this.items(c.items, 0, "\0");
        // The "\0" head marks "first entry, comments already written"; drop it.
        const idx = this.out.findIndex((l) => l.startsWith("\0"));
        if (idx >= 0) this.out[idx] = this.out[idx]!.slice(1);
      } else {
        this.comments(c.before, 0);
        this.node(c, "", 0, false);
      }
    }
    if (d.end) this.out.push("...");
    this.comments(d.after, 0);
  }
}

/** Re-indent YAML, keeping comments, anchors, aliases, tags and scalar styles. */
export function formatYaml(src: string, o: YamlWriteOptions): string {
  const docs = parseYaml(src);
  // Resolve once so duplicate keys and broken aliases are reported, not silently rewritten.
  yamlToJson(src);
  const w = new Writer(o);
  docs.forEach((d, i) => w.document(d, d.start || i > 0 || (docs.length > 1 && !!d.contents)));
  const text = w.out.join("\n").replace(/[ \t]+$/gm, "");
  return text ? `${text}\n` : "";
}

function jsonToNode(j: JsonNode, line: { n: number }, warnings: YamlWarning[]): YNode {
  const at = line.n;
  if (j.kind === "scalar") {
    if (j.raw.startsWith('"')) {
      const v = JSON.parse(j.raw) as string;
      return { kind: "scalar", value: v, style: v.includes("\n") ? "literal" : "double", line: at, col: 0, ...(v.includes("\n") ? literalOrQuoted(v) : {}) };
    }
    return { kind: "scalar", value: j.raw, style: "plain", line: at, col: 0 };
  }
  if (j.kind === "array") return { kind: "seq", flow: false, line: at, col: 0, items: j.items.map((i) => jsonToNode(i, line, warnings)) };
  const keys = j.members.map((m) => JSON.parse(m.key) as string);
  const seen = new Map<string, number>();
  keys.forEach((k, i) => seen.set(k, i));
  const pairs: YPair[] = [];
  j.members.forEach((m, i) => {
    if (seen.get(keys[i]!) !== i) {
      warnings.push({ kind: "duplicate_json_key", line: 0, text: keys[i]! });
      return;
    }
    pairs.push({ key: { kind: "scalar", value: keys[i]!, style: "double", line: at, col: 0 }, value: jsonToNode(m.value, line, warnings), line: at });
  });
  return { kind: "map", flow: false, line: at, col: 0, pairs };
}

function literalOrQuoted(v: string): Partial<YScalar> {
  const lit = literalLines(v);
  return lit ? { lines: lit.lines, chomp: lit.chomp } : { style: "double" };
}

/** JSON (as parsed by `parseJson`) to block-style YAML. Strings are quoted only when they need it. */
export function jsonToYaml(root: JsonNode, o: YamlWriteOptions): { text: string; warnings: YamlWarning[] } {
  const warnings: YamlWarning[] = [];
  const node = jsonToNode(root, { n: 0 }, warnings);
  // JSON strings: let the writer choose plain or quoted text.
  const relax = (n: YNode) => {
    if (n.kind === "scalar" && n.style === "double") {
      const t = stringText(n.value, false);
      n.style = t.startsWith('"') ? "double" : t.startsWith("'") ? "single" : "plain";
      if (n.style === "plain" && plainType(n.value) !== "str") n.style = "single";
    } else if (n.kind === "seq") n.items.forEach(relax);
    else if (n.kind === "map")
      for (const p of n.pairs) {
        relax(p.key);
        relax(p.value);
      }
  };
  relax(node);
  const w = new Writer(o);
  w.document({ contents: node, directives: [], start: false, end: false, after: [], tagHandles: {} }, false);
  return { text: `${w.out.join("\n")}\n`, warnings: dedupeWarnings(warnings) };
}
