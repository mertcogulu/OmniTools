/**
 * CSV and TSV reading and writing (RFC 4180, with the usual real-world
 * leniency) and conversion to and from JSON. Own code, no library.
 */

export type Delimiter = "," | ";" | "\t" | "|";
export const DELIMITERS: Delimiter[] = [",", ";", "\t", "|"];

export interface CsvProblem {
  /** 1-based line where the record starts. */
  line: number;
  kind: "unclosed_quote" | "stray_quote";
}

export interface ParsedCsv {
  rows: string[][];
  problems: CsvProblem[];
}

const stripBom = (s: string) => (s.charCodeAt(0) === 0xfeff ? s.slice(1) : s);

/** Picks the delimiter that splits the first lines most consistently into the most columns. */
export function detectDelimiter(text: string): Delimiter {
  const sample = stripBom(text).slice(0, 64 * 1024);
  let best: Delimiter = ",";
  let bestScore = 0;
  for (const d of DELIMITERS) {
    const rows = parseCsv(sample, d).rows.slice(0, 20);
    if (sample.length === 64 * 1024 && rows.length > 1) rows.pop(); // the last sampled line may be cut
    if (!rows.length) continue;
    const counts = rows.map((r) => r.length);
    const first = counts[0];
    if (first < 2) continue;
    const consistent = counts.filter((c) => c === first).length / counts.length;
    const score = first * consistent;
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

/**
 * Parses delimited text. Quoted fields may contain delimiters, quotes ("") and line breaks.
 * A quote inside an unquoted field is kept as text; an unclosed quote runs to the end.
 * Both are reported. CRLF, LF and CR line endings are accepted; blank lines and a final line
 * break add no row.
 */
export function parseCsv(input: string, delimiter: Delimiter): ParsedCsv {
  const text = stripBom(input);
  const rows: string[][] = [];
  const problems: CsvProblem[] = [];
  let row: string[] = [];
  let field = "";
  let i = 0;
  let line = 1;
  let rowLine = 1;
  let quoted = false;
  let fieldStarted = false;
  let rowHadQuote = false;
  const n = text.length;

  const endField = () => {
    row.push(field);
    field = "";
    fieldStarted = false;
  };
  const endRow = () => {
    endField();
    // A blank line is not a record.
    if (!(row.length === 1 && row[0] === "" && !rowHadQuote)) rows.push(row);
    row = [];
    rowHadQuote = false;
  };

  while (i < n) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      if (c === "\n" || (c === "\r" && text[i + 1] !== "\n")) line++;
      field += c;
      i++;
      continue;
    }
    if (c === '"' && !fieldStarted) {
      quoted = true;
      fieldStarted = true;
      rowHadQuote = true;
      i++;
      continue;
    }
    if (c === delimiter) {
      endField();
      i++;
      continue;
    }
    if (c === "\r" || c === "\n") {
      endRow();
      i += c === "\r" && text[i + 1] === "\n" ? 2 : 1;
      line++;
      rowLine = line;
      continue;
    }
    if (c === '"') problems.push({ line, kind: "stray_quote" });
    field += c;
    fieldStarted = true;
    i++;
  }
  if (quoted) problems.push({ line: rowLine, kind: "unclosed_quote" });
  if (fieldStarted || field || row.length) endRow();
  // Keep only the first report of each kind per line.
  const seen = new Set<string>();
  return { rows, problems: problems.filter((p) => (seen.has(`${p.line}${p.kind}`) ? false : (seen.add(`${p.line}${p.kind}`), true))) };
}

export interface WriteOptions {
  delimiter: Delimiter;
  lineEnding?: "\n" | "\r\n";
  quoteAll?: boolean;
  /**
   * Prefix cells starting with = + - @ (or a tab/CR) with an apostrophe, so a spreadsheet does
   * not run them as formulas (CSV injection).
   */
  protectFormulas?: boolean;
}

const FORMULA = /^[=+\-@\t\r]/;

export function escapeField(value: string, o: WriteOptions): string {
  const v = o.protectFormulas && FORMULA.test(value) ? `'${value}` : value;
  const needs = o.quoteAll || v.includes(o.delimiter) || v.includes('"') || v.includes("\n") || v.includes("\r") || /^\s|\s$/.test(v);
  return needs ? `"${v.replace(/"/g, '""')}"` : v;
}

export function writeCsv(rows: string[][], o: WriteOptions): string {
  const eol = o.lineEnding ?? "\n";
  return rows.map((r) => r.map((f) => escapeField(f, o)).join(o.delimiter)).join(eol) + (rows.length ? eol : "");
}

/** Pads short rows with empty cells so every row has the same number of columns. */
export function rectangular(rows: string[][]): string[][] {
  const width = Math.max(0, ...rows.map((r) => r.length));
  return rows.map((r) => (r.length < width ? [...r, ...Array(width - r.length).fill("")] : r));
}

// ------------------------------------------------------------------ JSON

export type JsonValue = string | number | boolean | null | JsonValue[] | { [k: string]: JsonValue };

/** Header names made unique and non-empty: "", "a", "a" → "column_1", "a", "a_2". */
export function uniqueHeaders(header: string[]): string[] {
  const used = new Map<string, number>();
  return header.map((h, i) => {
    const base = h.trim() || `column_${i + 1}`;
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    return n === 1 ? base : `${base}_${n}`;
  });
}

const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

/** "42" → 42, "true" → true, "" → null; other text, and integers too large to be exact, stay strings. */
export function inferValue(s: string): JsonValue {
  if (s === "") return null;
  if (s === "true") return true;
  if (s === "false") return false;
  if (s === "null") return null;
  if (NUMBER.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n) && (!/^-?\d+$/.test(s) || Number.isSafeInteger(n))) return n;
  }
  return s;
}

export interface ToJsonOptions {
  header: boolean;
  infer: boolean;
}

export function csvToJson(rows: string[][], o: ToJsonOptions): JsonValue[] {
  const conv = (s: string) => (o.infer ? inferValue(s) : s);
  if (!o.header) return rows.map((r) => r.map(conv));
  const [head, ...body] = rows;
  if (!head) return [];
  const keys = uniqueHeaders(head);
  return body.map((r) => {
    const obj: Record<string, JsonValue> = {};
    keys.forEach((k, i) => {
      obj[k] = conv(r[i] ?? "");
    });
    // Extra cells beyond the header are kept rather than lost.
    for (let i = keys.length; i < r.length; i++) obj[`column_${i + 1}`] = conv(r[i]);
    return obj;
  });
}

export type JsonToCsvError = "not_json" | "not_table" | "empty";

const cell = (v: unknown): string => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

/** Flattens nested objects to "a.b" columns; arrays stay as JSON text. */
function flatten(obj: Record<string, unknown>, prefix: string, out: Record<string, unknown>) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length) flatten(v as Record<string, unknown>, key, out);
    else out[key] = v;
  }
}

/**
 * An array of objects becomes a table with the union of keys (in order of first use);
 * an array of arrays is written as is; a single object is one row; an array of plain values is one column.
 */
export function jsonToRows(text: string, flattenNested: boolean): { ok: true; rows: string[][] } | { ok: false; error: JsonToCsvError } {
  let value: unknown;
  try {
    value = JSON.parse(stripBom(text));
  } catch {
    return { ok: false, error: "not_json" };
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const keys = Object.keys(value);
    const inner = keys.length === 1 ? (value as Record<string, unknown>)[keys[0]] : undefined;
    // {"data": [ ... ]} is common: use the array inside.
    value = Array.isArray(inner) ? inner : [value];
  }
  if (!Array.isArray(value)) return { ok: false, error: "not_table" };
  if (!value.length) return { ok: false, error: "empty" };
  if (value.every((v) => Array.isArray(v))) return { ok: true, rows: (value as unknown[][]).map((r) => r.map(cell)) };
  if (value.every((v) => v && typeof v === "object" && !Array.isArray(v))) {
    const records = (value as Record<string, unknown>[]).map((r) => {
      if (!flattenNested) return r;
      const out: Record<string, unknown> = {};
      flatten(r, "", out);
      return out;
    });
    const columns: string[] = [];
    const seen = new Set<string>();
    for (const r of records)
      for (const k of Object.keys(r))
        if (!seen.has(k)) {
          seen.add(k);
          columns.push(k);
        }
    return { ok: true, rows: [columns, ...records.map((r) => columns.map((c) => cell(r[c])))] };
  }
  if (value.every((v) => v === null || typeof v !== "object")) return { ok: true, rows: [["value"], ...value.map((v) => [cell(v)])] };
  return { ok: false, error: "not_table" };
}
