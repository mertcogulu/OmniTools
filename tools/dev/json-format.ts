/**
 * JSON formatter (unit-tested). A small strict parser keeps every number and
 * string exactly as written, so formatting never changes data:
 * `JSON.parse` + `JSON.stringify` would round big numbers
 * (12345678901234567890 → 12345678901234567000), rewrite escapes and drop
 * duplicate keys. Errors report line and column the same way in every
 * browser. Strict RFC 8259: no comments, trailing commas or single quotes.
 */

export type JsonNode =
  | { kind: "object"; members: { key: string; value: JsonNode }[] }
  | { kind: "array"; items: JsonNode[] }
  /** Raw source text of a string (with quotes), number, true, false or null. */
  | { kind: "scalar"; raw: string };

export interface JsonErrorInfo {
  /** What was found, in plain words (English; the UI explains it in context). */
  reason: "unexpected_end" | "unexpected_character" | "bad_string" | "bad_number" | "trailing_content" | "too_deep";
  offset: number;
  line: number;
  column: number;
  /** The offending character, when there is one. */
  found?: string;
}

export class JsonSyntaxError extends Error {
  constructor(readonly info: JsonErrorInfo) {
    super(`${info.reason} at ${info.line}:${info.column}`);
  }
}

export interface ParseResult {
  root: JsonNode;
  /** Keys that appear more than once in the same object (kept as written). */
  duplicateKeys: string[];
}

const MAX_DEPTH = 1000;

function position(text: string, offset: number): { line: number; column: number } {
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

export function parseJson(text: string): ParseResult {
  let i = 0;
  const duplicates = new Set<string>();
  // A leading byte-order mark is common in files saved on Windows.
  if (text.charCodeAt(0) === 0xfeff) i = 1;

  const fail = (reason: JsonErrorInfo["reason"], at = i): never => {
    const found = at < text.length ? String.fromCodePoint(text.codePointAt(at)!) : undefined;
    throw new JsonSyntaxError({ reason: at >= text.length && reason === "unexpected_character" ? "unexpected_end" : reason, offset: at, ...position(text, at), found });
  };
  const ws = () => {
    for (;;) {
      const c = text.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13) i++;
      else break;
    }
  };

  function string(): string {
    const start = i;
    i++; // opening quote
    for (;;) {
      if (i >= text.length) fail("unexpected_end");
      const c = text.charCodeAt(i);
      if (c === 34) {
        i++;
        return text.slice(start, i);
      }
      if (c < 0x20) fail("bad_string");
      if (c === 92) {
        const e = text[i + 1];
        if (e === "u") {
          if (!/^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) fail("bad_string", i);
          i += 6;
        } else if (e !== undefined && '"\\/bfnrt'.includes(e)) i += 2;
        else fail("bad_string", i);
      } else i++;
    }
  }

  function number(): string {
    const m = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(i, i + 4096));
    if (!m) fail("bad_number");
    const next = text[i + m![0].length];
    if (next !== undefined && /[0-9.eE+\-]/.test(next)) fail("bad_number", i + m![0].length);
    i += m![0].length;
    return m![0];
  }

  function value(depth: number): JsonNode {
    if (depth > MAX_DEPTH) fail("too_deep");
    ws();
    const c = text[i];
    if (c === "{") {
      i++;
      const members: { key: string; value: JsonNode }[] = [];
      const seen = new Set<string>();
      ws();
      if (text[i] === "}") {
        i++;
        return { kind: "object", members };
      }
      for (;;) {
        ws();
        if (text[i] !== '"') fail("unexpected_character");
        const key = string();
        if (seen.has(key)) duplicates.add(JSON.parse(key) as string);
        seen.add(key);
        ws();
        if (text[i] !== ":") fail("unexpected_character");
        i++;
        members.push({ key, value: value(depth + 1) });
        ws();
        if (text[i] === ",") i++;
        else if (text[i] === "}") {
          i++;
          return { kind: "object", members };
        } else fail("unexpected_character");
      }
    }
    if (c === "[") {
      i++;
      const items: JsonNode[] = [];
      ws();
      if (text[i] === "]") {
        i++;
        return { kind: "array", items };
      }
      for (;;) {
        items.push(value(depth + 1));
        ws();
        if (text[i] === ",") i++;
        else if (text[i] === "]") {
          i++;
          return { kind: "array", items };
        } else fail("unexpected_character");
      }
    }
    if (c === '"') return { kind: "scalar", raw: string() };
    if (c === "-" || (c >= "0" && c <= "9")) return { kind: "scalar", raw: number() };
    for (const word of ["true", "false", "null"]) {
      if (text.startsWith(word, i)) {
        i += word.length;
        return { kind: "scalar", raw: word };
      }
    }
    return fail("unexpected_character");
  }

  const root = value(0);
  ws();
  if (i < text.length) fail("trailing_content");
  return { root, duplicateKeys: [...duplicates] };
}

export type Indent = 2 | 4 | "tab";

export interface FormatOptions {
  /** null = minify. */
  indent: Indent | null;
  sortKeys: boolean;
}

/** Compare keys by their decoded text, like most editors do. */
const keyText = (raw: string) => JSON.parse(raw) as string;

export function formatJson(root: JsonNode, { indent, sortKeys }: FormatOptions): string {
  const unit = indent === null ? "" : indent === "tab" ? "\t" : " ".repeat(indent);
  const nl = indent === null ? "" : "\n";
  const colon = indent === null ? ":" : ": ";
  const out: string[] = [];
  // Iterative over depth would be faster, but recursion is bounded by MAX_DEPTH.
  function emit(node: JsonNode, pad: string) {
    if (node.kind === "scalar") {
      out.push(node.raw);
      return;
    }
    const inner = pad + unit;
    if (node.kind === "array") {
      if (!node.items.length) return void out.push("[]");
      out.push("[", nl);
      node.items.forEach((item, k) => {
        out.push(inner);
        emit(item, inner);
        out.push(k < node.items.length - 1 ? "," : "", nl);
      });
      out.push(pad, "]");
      return;
    }
    if (!node.members.length) return void out.push("{}");
    const members = sortKeys
      ? [...node.members].sort((a, b) => {
          const x = keyText(a.key);
          const y = keyText(b.key);
          return x < y ? -1 : x > y ? 1 : 0;
        })
      : node.members;
    out.push("{", nl);
    members.forEach((m, k) => {
      out.push(inner, m.key, colon);
      emit(m.value, inner);
      out.push(k < members.length - 1 ? "," : "", nl);
    });
    out.push(pad, "}");
  }
  emit(root, "");
  return out.join("");
}

export interface JsonStats {
  type: "object" | "array" | "string" | "number" | "boolean" | "null";
  /** Every value in the document, the root included. */
  values: number;
  /** Deepest nesting: a scalar is 0, [1] is 1, [[1]] is 2. */
  depth: number;
}

function scalarType(raw: string): JsonStats["type"] {
  if (raw.startsWith('"')) return "string";
  if (raw === "true" || raw === "false") return "boolean";
  if (raw === "null") return "null";
  return "number";
}

/** Counts without recursion, so the 1,000-level documents the parser accepts are safe. */
export function jsonStats(root: JsonNode): JsonStats {
  let values = 0;
  let depth = 0;
  const stack: [JsonNode, number][] = [[root, 0]];
  while (stack.length) {
    const [node, d] = stack.pop()!;
    values++;
    if (node.kind === "scalar") continue;
    depth = Math.max(depth, d + 1);
    const children = node.kind === "object" ? node.members.map((m) => m.value) : node.items;
    for (const child of children) stack.push([child, d + 1]);
  }
  return { type: root.kind === "scalar" ? scalarType(root.raw) : root.kind, values, depth };
}
