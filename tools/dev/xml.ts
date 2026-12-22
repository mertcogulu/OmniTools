/**
 * XML 1.0 well-formedness parser, formatter and JSON converters (unit-tested).
 * Own code so errors give the same line, column and reason in every browser
 * (DOMParser reports them differently per engine and not at all in Node), and
 * so text, attribute values and entities stay exactly as written when
 * formatting. It checks well-formedness, not a DTD or schema: no external
 * entity is ever loaded.
 */
import { parseJson, type JsonNode } from "./json-format";

export type XmlNode =
  | { type: "element"; name: string; attrs: { name: string; raw: string }[]; children: XmlNode[] }
  /** Text exactly as written, entities not decoded. */
  | { type: "text"; raw: string }
  | { type: "cdata"; raw: string }
  | { type: "comment"; raw: string }
  | { type: "pi"; target: string; raw: string }
  | { type: "doctype"; raw: string };

export interface XmlDoc {
  /** Raw XML declaration (`<?xml …?>`), if present. */
  declaration?: string;
  /** Everything at the top level, the root element included. */
  nodes: XmlNode[];
  root: Extract<XmlNode, { type: "element" }>;
  hasDoctype: boolean;
}

export type XmlErrorReason =
  | "unexpected_end"
  | "unexpected_character"
  | "mismatched_tag"
  | "unclosed_tag"
  | "unexpected_close"
  | "duplicate_attribute"
  | "bad_attribute"
  | "bad_entity"
  | "undefined_entity"
  | "multiple_roots"
  | "no_root"
  | "text_outside_root"
  | "bad_name"
  | "misplaced_declaration"
  | "bad_comment"
  | "bad_cdata_end"
  | "too_deep";

export interface XmlErrorInfo {
  reason: XmlErrorReason;
  line: number;
  column: number;
  /** Tag or entity name involved, when there is one. */
  name?: string;
  /** For mismatched tags: the name that was expected. */
  expected?: string;
}

export class XmlSyntaxError extends Error {
  constructor(readonly info: XmlErrorInfo) {
    super(`${info.reason} at ${info.line}:${info.column}`);
  }
}

const MAX_DEPTH = 1000;
const NAME_START = /[A-Za-z_:À-ÖØ-öø-˿Ͱ-ͽͿ-῿‌‍⁰-↏Ⰰ-⿯、-퟿豈-﷏ﷰ-�\uD800-\uDBFF]/;
const NAME_CHAR = /[A-Za-z0-9_:.\-·À-ÖØ-öø-ͽͿ-῿‌‍‿⁀⁰-↏Ⰰ-⿯、-퟿豈-﷏ﷰ-�\uD800-\uDFFF]/;
export const PREDEFINED: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

export function isXmlName(s: string): boolean {
  if (!s || !NAME_START.test(s[0])) return false;
  for (let i = 1; i < s.length; i++) if (!NAME_CHAR.test(s[i])) return false;
  return true;
}

function position(text: string, offset: number) {
  let line = 1;
  let last = -1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      last = i;
    }
  }
  return { line, column: offset - last };
}

export function parseXml(text: string): XmlDoc {
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const start = i;
  let hasDoctype = false;
  const fail = (reason: XmlErrorReason, at = i, extra: Partial<XmlErrorInfo> = {}): never => {
    throw new XmlSyntaxError({ reason: at >= text.length && reason === "unexpected_character" ? "unexpected_end" : reason, ...position(text, at), ...extra });
  };
  const expect = (s: string) => {
    if (!text.startsWith(s, i)) fail(i >= text.length ? "unexpected_end" : "unexpected_character");
    i += s.length;
  };
  const isSpace = (c: string | undefined) => c === " " || c === "\t" || c === "\n" || c === "\r";
  const skipSpace = () => {
    while (isSpace(text[i])) i++;
  };
  const readName = (): string => {
    const from = i;
    if (i >= text.length) fail("unexpected_end");
    if (!NAME_START.test(text[i])) fail("bad_name");
    i++;
    while (i < text.length && NAME_CHAR.test(text[i])) i++;
    return text.slice(from, i);
  };
  /** Validate entity and character references in raw text or attribute values. */
  const checkRefs = (raw: string, offset: number) => {
    for (let j = raw.indexOf("&"); j !== -1; j = raw.indexOf("&", j + 1)) {
      const end = raw.indexOf(";", j);
      const body = end === -1 ? "" : raw.slice(j + 1, end);
      const at = offset + j;
      if (end === -1 || !body) fail("bad_entity", at);
      if (body[0] === "#") {
        const cp = body[1] === "x" ? (/^#x[0-9A-Fa-f]+$/.test(body) ? parseInt(body.slice(2), 16) : NaN) : /^#[0-9]+$/.test(body) ? parseInt(body.slice(1), 10) : NaN;
        const ok = cp === 0x9 || cp === 0xa || cp === 0xd || (cp >= 0x20 && cp <= 0xd7ff) || (cp >= 0xe000 && cp <= 0xfffd) || (cp >= 0x10000 && cp <= 0x10ffff);
        if (!ok) fail("bad_entity", at, { name: body });
      } else if (!isXmlName(body)) fail("bad_entity", at, { name: body });
      else if (!(body in PREDEFINED) && !hasDoctype) fail("undefined_entity", at, { name: body });
    }
  };

  let declaration: string | undefined;
  if (text.startsWith("<?xml", i) && isSpace(text[i + 5])) {
    const end = text.indexOf("?>", i);
    if (end === -1) fail("unexpected_end", text.length);
    declaration = text.slice(i, end + 2);
    i = end + 2;
  }

  const misc = (): XmlNode | null => {
    if (text.startsWith("<!--", i)) {
      const from = i;
      const end = text.indexOf("-->", i + 4);
      if (end === -1) fail("unexpected_end", text.length);
      const body = text.slice(i + 4, end);
      const dd = body.indexOf("--");
      if (dd !== -1 || body.endsWith("-")) fail("bad_comment", i + 4 + (dd === -1 ? body.length - 1 : dd));
      i = end + 3;
      return { type: "comment", raw: text.slice(from, i) };
    }
    if (text.startsWith("<?", i)) {
      const from = i;
      i += 2;
      const target = readName();
      if (target.toLowerCase() === "xml") fail("misplaced_declaration", from);
      const end = text.indexOf("?>", i);
      if (end === -1) fail("unexpected_end", text.length);
      i = end + 2;
      return { type: "pi", target, raw: text.slice(from, i) };
    }
    return null;
  };

  const element = (depth: number): Extract<XmlNode, { type: "element" }> => {
    if (depth > MAX_DEPTH) fail("too_deep");
    const open = i;
    expect("<");
    const name = readName();
    const attrs: { name: string; raw: string }[] = [];
    const seen = new Set<string>();
    for (;;) {
      const hadSpace = isSpace(text[i]);
      skipSpace();
      if (text.startsWith("/>", i)) {
        i += 2;
        return { type: "element", name, attrs, children: [] };
      }
      if (text[i] === ">") {
        i++;
        break;
      }
      if (i >= text.length) fail("unclosed_tag", open, { name });
      if (!hadSpace) fail("unexpected_character");
      const attrAt = i;
      const an = readName();
      if (seen.has(an)) fail("duplicate_attribute", attrAt, { name: an });
      seen.add(an);
      skipSpace();
      if (text[i] !== "=") fail("bad_attribute", i, { name: an });
      i++;
      skipSpace();
      const q = text[i];
      if (q !== '"' && q !== "'") fail("bad_attribute", i, { name: an });
      const end = text.indexOf(q, i + 1);
      if (end === -1) fail("unexpected_end", text.length);
      const raw = text.slice(i + 1, end);
      const lt = raw.indexOf("<");
      if (lt !== -1) fail("bad_attribute", i + 1 + lt, { name: an });
      checkRefs(raw, i + 1);
      attrs.push({ name: an, raw });
      i = end + 1;
    }
    const children: XmlNode[] = [];
    for (;;) {
      if (i >= text.length) fail("unclosed_tag", open, { name });
      if (text.startsWith("</", i)) {
        const closeAt = i;
        i += 2;
        const closing = readName();
        if (closing !== name) fail("mismatched_tag", closeAt, { name: closing, expected: name });
        skipSpace();
        expect(">");
        return { type: "element", name, attrs, children };
      }
      if (text.startsWith("<![CDATA[", i)) {
        const end = text.indexOf("]]>", i);
        if (end === -1) fail("unexpected_end", text.length);
        children.push({ type: "cdata", raw: text.slice(i + 9, end) });
        i = end + 3;
        continue;
      }
      if (text.startsWith("<!--", i) || text.startsWith("<?", i)) {
        children.push(misc()!);
        continue;
      }
      if (text[i] === "<") {
        if (text.startsWith("<!", i)) fail("unexpected_character");
        children.push(element(depth + 1));
        continue;
      }
      const from = i;
      const next = text.indexOf("<", i);
      i = next === -1 ? text.length : next;
      const raw = text.slice(from, i);
      const cd = raw.indexOf("]]>");
      if (cd !== -1) fail("bad_cdata_end", from + cd);
      checkRefs(raw, from);
      children.push({ type: "text", raw });
    }
  };

  const nodes: XmlNode[] = [];
  let root: Extract<XmlNode, { type: "element" }> | undefined;
  while (i < text.length) {
    const ws = i;
    skipSpace();
    if (i > ws) nodes.push({ type: "text", raw: text.slice(ws, i) });
    if (i >= text.length) break;
    const m = misc();
    if (m) {
      nodes.push(m);
      continue;
    }
    if (text.startsWith("<!DOCTYPE", i)) {
      if (root || hasDoctype) fail("unexpected_character");
      const from = i;
      // Skip the internal subset, if any, by bracket depth; entities in it are not expanded.
      let depth = 0;
      for (; i < text.length; i++) {
        const c = text[i];
        if (c === "[") depth++;
        else if (c === "]") depth--;
        else if (c === ">" && depth <= 0) break;
        else if (c === '"' || c === "'") {
          const e = text.indexOf(c, i + 1);
          if (e === -1) break;
          i = e;
        }
      }
      if (i >= text.length) fail("unexpected_end");
      i++;
      hasDoctype = true;
      nodes.push({ type: "doctype", raw: text.slice(from, i) });
      continue;
    }
    if (text.startsWith("</", i)) fail("unexpected_close", i);
    if (text[i] === "<") {
      if (root) fail("multiple_roots");
      root = element(1);
      nodes.push(root);
      continue;
    }
    if (text.startsWith("<?xml", i)) fail("misplaced_declaration");
    fail(root ? "text_outside_root" : "text_outside_root");
  }
  if (!root) fail("no_root", Math.max(start, text.length));
  return { declaration, nodes, root: root!, hasDoctype };
}

/* -------------------------------- Formatting ------------------------------- */

export type Indent = 2 | 4 | "tab";

export interface XmlFormatOptions {
  indent: Indent;
  minify: boolean;
  keepComments: boolean;
}

const isBlank = (n: XmlNode) => n.type === "text" && /^[ \t\r\n]*$/.test(n.raw);

function attrText(el: Extract<XmlNode, { type: "element" }>) {
  return el.attrs.map((a) => ` ${a.name}="${a.raw.includes('"') ? a.raw.replace(/"/g, "&quot;") : a.raw}"`).join("");
}

function preserves(el: Extract<XmlNode, { type: "element" }>, inherited: boolean) {
  const a = el.attrs.find((x) => x.name === "xml:space");
  return a ? a.raw === "preserve" : inherited;
}

/** Serialise a node with no formatting changes inside it. */
function raw(n: XmlNode, keepComments: boolean): string {
  switch (n.type) {
    case "text":
      return n.raw;
    case "cdata":
      return `<![CDATA[${n.raw}]]>`;
    case "comment":
      return keepComments ? n.raw : "";
    case "pi":
    case "doctype":
      return n.raw;
    case "element": {
      const inner = n.children.map((c) => raw(c, keepComments)).join("");
      return n.children.length ? `<${n.name}${attrText(n)}>${inner}</${n.name}>` : `<${n.name}${attrText(n)}/>`;
    }
  }
}

export function formatXml(doc: XmlDoc, o: XmlFormatOptions): string {
  const unit = o.indent === "tab" ? "\t" : " ".repeat(o.indent);
  const nl = o.minify ? "" : "\n";
  const out: string[] = [];
  const pad = (d: number) => (o.minify ? "" : unit.repeat(d));

  const node = (n: XmlNode, depth: number, preserve: boolean) => {
    if (n.type === "comment" && !o.keepComments) return;
    if (n.type !== "element") {
      if (isBlank(n)) return;
      out.push(pad(depth) + raw(n, o.keepComments) + nl);
      return;
    }
    const keep = preserves(n, preserve);
    const kids = n.children.filter((c) => (c.type === "comment" ? o.keepComments : true));
    const open = `<${n.name}${attrText(n)}`;
    if (kids.length === 0 || (kids.every(isBlank) && !keep)) {
      out.push(`${pad(depth)}${open}/>${nl}`);
      return;
    }
    const mixed = kids.some((c) => (c.type === "text" && !isBlank(c)) || c.type === "cdata");
    if (keep || mixed) {
      // Text is content: adding or removing whitespace around it would change the data.
      out.push(`${pad(depth)}${raw({ ...n, children: kids }, o.keepComments)}${nl}`);
      return;
    }
    out.push(`${pad(depth)}${open}>${nl}`);
    for (const c of kids) node(c, depth + 1, keep);
    out.push(`${pad(depth)}</${n.name}>${nl}`);
  };

  if (doc.declaration) out.push(doc.declaration + nl);
  for (const n of doc.nodes) node(n, 0, false);
  return out.join("").replace(/\n$/, o.minify ? "" : "\n");
}

export interface XmlStats {
  root: string;
  elements: number;
  attributes: number;
  depth: number;
  namespaces: string[];
  comments: number;
}

export function xmlStats(doc: XmlDoc): XmlStats {
  const s: XmlStats = { root: doc.root.name, elements: 0, attributes: 0, depth: 0, namespaces: [], comments: 0 };
  const ns = new Set<string>();
  const walk = (n: XmlNode, d: number) => {
    if (n.type === "comment") s.comments++;
    if (n.type !== "element") return;
    s.elements++;
    s.attributes += n.attrs.length;
    s.depth = Math.max(s.depth, d);
    for (const a of n.attrs) if (a.name === "xmlns" || a.name.startsWith("xmlns:")) ns.add(a.raw);
    for (const c of n.children) walk(c, d + 1);
  };
  for (const n of doc.nodes) walk(n, 1);
  s.namespaces = [...ns];
  return s;
}

/* ------------------------------- XML → JSON -------------------------------- */

export function decodeEntities(raw: string): string {
  return raw.replace(/&(#x[0-9A-Fa-f]+|#[0-9]+|[^;&\s]+);/g, (m, body: string) => {
    if (body[0] === "#") return String.fromCodePoint(body[1] === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10));
    return PREDEFINED[body] ?? m;
  });
}

export interface XmlToJsonOptions {
  attrPrefix: string;
  textKey: string;
  /** Always use arrays for child elements, even when a name appears once. */
  alwaysArray: boolean;
  /** Turn "12", "1.5", "true", "false" into JSON numbers and booleans. */
  typed: boolean;
}

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };

export function xmlToJson(doc: XmlDoc, o: XmlToJsonOptions): { [k: string]: Json } {
  const scalar = (s: string): Json => {
    if (!o.typed) return s;
    if (s === "true" || s === "false") return s === "true";
    if (/^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(s)) return Number(s);
    return s;
  };
  const convert = (el: Extract<XmlNode, { type: "element" }>): Json => {
    const obj: { [k: string]: Json } = {};
    for (const a of el.attrs) obj[o.attrPrefix + a.name] = scalar(decodeEntities(a.raw));
    let text = "";
    const groups = new Map<string, Json[]>();
    for (const c of el.children) {
      if (c.type === "text") text += decodeEntities(c.raw);
      else if (c.type === "cdata") text += c.raw;
      else if (c.type === "element") {
        const list = groups.get(c.name) ?? [];
        list.push(convert(c));
        groups.set(c.name, list);
      }
    }
    const hasElements = groups.size > 0;
    // Whitespace that only indents child elements isn't content.
    const t = hasElements ? text.trim() : text;
    if (!hasElements && el.attrs.length === 0) return t === "" ? null : scalar(t);
    if (t !== "") obj[o.textKey] = scalar(t);
    for (const [k, list] of groups) obj[k] = list.length === 1 && !o.alwaysArray ? list[0] : list;
    return obj;
  };
  return { [doc.root.name]: convert(doc.root) };
}

/* ------------------------------- JSON → XML -------------------------------- */

export interface JsonToXmlOptions {
  rootName: string;
  itemName: string;
  attrPrefix: string;
  textKey: string;
  indent: Indent;
  declaration: boolean;
}

export interface JsonToXmlResult {
  xml: string;
  /** Keys that weren't valid XML names, with what they became. */
  renamed: { from: string; to: string }[];
}

export function escapeXmlText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function escapeAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
}

/** Remove characters XML 1.0 can't contain at all (most control characters). */
function legal(s: string): string {
  return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "");
}

export function jsonToXml(text: string, o: JsonToXmlOptions): JsonToXmlResult {
  const { root } = parseJson(text);
  const renamed = new Map<string, string>();
  const safe = (k: string): string => {
    if (isXmlName(k)) return k;
    let s = k.replace(/\s+/g, "_");
    s = [...s].map((c, idx) => (idx === 0 ? (NAME_START.test(c) ? c : NAME_CHAR.test(c) ? `_${c}` : "_") : NAME_CHAR.test(c) ? c : "_")).join("");
    if (!s) s = "_";
    if (/^xml/i.test(s) && !/^xml/i.test(k)) s = `_${s}`;
    renamed.set(k, s);
    return s;
  };
  const scalarText = (n: Extract<JsonNode, { kind: "scalar" }>): string | null => (n.raw === "null" ? null : n.raw[0] === '"' ? legal(JSON.parse(n.raw) as string) : n.raw);
  const unit = o.indent === "tab" ? "\t" : " ".repeat(o.indent);
  const out: string[] = [];

  const emit = (name: string, n: JsonNode, depth: number) => {
    const pad = unit.repeat(depth);
    if (n.kind === "array") {
      for (const item of n.items) emit(name, item, depth);
      return;
    }
    if (n.kind === "scalar") {
      const t = scalarText(n);
      out.push(t === null || t === "" ? `${pad}<${name}/>` : `${pad}<${name}>${escapeXmlText(t)}</${name}>`);
      return;
    }
    const attrs: string[] = [];
    const kids: { key: string; value: JsonNode }[] = [];
    let textValue: string | null = null;
    for (const member of n.members) {
      const m = { key: JSON.parse(member.key) as string, value: member.value };
      if (o.attrPrefix && m.key.startsWith(o.attrPrefix) && m.key.length > o.attrPrefix.length && m.value.kind === "scalar") {
        const v = scalarText(m.value);
        attrs.push(` ${safe(m.key.slice(o.attrPrefix.length))}="${escapeAttr(v ?? "")}"`);
      } else if (m.key === o.textKey && m.value.kind === "scalar") textValue = scalarText(m.value);
      else kids.push(m);
    }
    const open = `${pad}<${name}${attrs.join("")}`;
    if (kids.length === 0) {
      out.push(textValue === null || textValue === "" ? `${open}/>` : `${open}>${escapeXmlText(textValue)}</${name}>`);
      return;
    }
    out.push(`${open}>`);
    if (textValue) out.push(`${pad}${unit}${escapeXmlText(textValue)}`);
    for (const k of kids) emit(safe(k.key), k.value, depth + 1);
    out.push(`${pad}</${name}>`);
  };

  const rootName = isXmlName(o.rootName) ? o.rootName : "root";
  const itemName = isXmlName(o.itemName) ? o.itemName : "item";
  if (root.kind === "object" && root.members.length === 1 && root.members[0].value.kind === "object") {
    // {"catalog": {...}} becomes <catalog>…</catalog>, so XML → JSON → XML round-trips.
    emit(safe(JSON.parse(root.members[0].key) as string), root.members[0].value, 0);
  } else if (root.kind === "array") {
    out.push(`<${rootName}>`);
    for (const item of root.items) emit(itemName, item, 1);
    out.push(`</${rootName}>`);
  } else emit(rootName, root, 0);

  const xml = (o.declaration ? '<?xml version="1.0" encoding="UTF-8"?>\n' : "") + out.join("\n") + "\n";
  return { xml, renamed: [...renamed].map(([from, to]) => ({ from, to })) };
}
