/**
 * CSV missing values and column profiles, CSV ↔ HTML tables and JSON flattening (unit-tested; no DOM).
 */
import { uniqueHeaders, type JsonValue } from "./csv";
import { toNumber } from "./csv-ops";

/** Cell texts treated as missing besides empty cells (compared trimmed, case-insensitive). */
export const MISSING_MARKERS = ["na", "n/a", "nan", "null", "none", "-", "?", "#n/a"];

export interface MissingColumn {
  name: string;
  empty: number;
  markers: number;
  missing: number;
  percent: number;
}

export interface MissingReport {
  rows: number;
  columns: MissingColumn[];
  /** 1-based data row numbers that have at least one missing cell (first 1000). */
  incompleteRows: number[];
  incompleteCount: number;
  totalMissing: number;
}

export function missingReport(header: string[], body: string[][], useMarkers: boolean): MissingReport {
  const width = Math.max(header.length, ...body.map((r) => r.length), 0);
  const names = uniqueHeaders(Array.from({ length: width }, (_, i) => header[i] ?? ""));
  const markers = new Set(MISSING_MARKERS);
  const cols = names.map((name) => ({ name, empty: 0, markers: 0, missing: 0, percent: 0 }));
  const incomplete: number[] = [];
  let incompleteCount = 0;
  body.forEach((r, ri) => {
    let bad = false;
    for (let i = 0; i < width; i++) {
      const v = (r[i] ?? "").trim();
      if (!v) cols[i]!.empty++;
      else if (useMarkers && markers.has(v.toLowerCase())) cols[i]!.markers++;
      else continue;
      bad = true;
    }
    if (bad) {
      incompleteCount++;
      if (incomplete.length < 1000) incomplete.push(ri + 1);
    }
  });
  let total = 0;
  for (const c of cols) {
    c.missing = c.empty + c.markers;
    c.percent = body.length ? (c.missing / body.length) * 100 : 0;
    total += c.missing;
  }
  return { rows: body.length, columns: cols, incompleteRows: incomplete, incompleteCount, totalMissing: total };
}

export type ColumnType = "empty" | "integer" | "number" | "boolean" | "date" | "text";

export interface ColumnProfile {
  name: string;
  type: ColumnType;
  filled: number;
  empty: number;
  distinct: number;
  /** Most frequent values with counts (up to 5). */
  top: [string, number][];
  minLength: number;
  maxLength: number;
  numeric?: { min: number; max: number; mean: number; median: number; sum: number };
  /** For dates: earliest and latest as ISO yyyy-mm-dd. */
  dates?: { min: string; max: string };
}

const BOOL = new Set(["true", "false", "yes", "no"]);
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/;

function isoDate(s: string): string | null {
  const m = ISO_DATE.exec(s);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!));
  return d.getUTCMonth() === +m[2]! - 1 && d.getUTCDate() === +m[3]! ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

export function profileColumn(name: string, values: string[]): ColumnProfile {
  const filled = values.map((v) => v.trim()).filter(Boolean);
  const counts = new Map<string, number>();
  for (const v of filled) counts.set(v, (counts.get(v) ?? 0) + 1);
  const top = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5);
  const lengths = filled.map((v) => [...v].length);
  const base = {
    name,
    filled: filled.length,
    empty: values.length - filled.length,
    distinct: counts.size,
    top,
    minLength: lengths.length ? Math.min(...lengths) : 0,
    maxLength: lengths.length ? Math.max(...lengths) : 0,
  };
  if (!filled.length) return { ...base, type: "empty" };
  const nums = filled.map(toNumber);
  if (nums.every((n) => n !== null)) {
    const xs = (nums as number[]).slice().sort((a, b) => a - b);
    const sum = xs.reduce((s, x) => s + x, 0);
    const mid = xs.length >> 1;
    return {
      ...base,
      type: xs.every(Number.isInteger) ? "integer" : "number",
      numeric: { min: xs[0]!, max: xs[xs.length - 1]!, mean: sum / xs.length, median: xs.length % 2 ? xs[mid]! : (xs[mid - 1]! + xs[mid]!) / 2, sum },
    };
  }
  if (filled.every((v) => BOOL.has(v.toLowerCase()))) return { ...base, type: "boolean" };
  const dates = filled.map(isoDate);
  if (dates.every((d) => d !== null)) {
    const s = (dates as string[]).slice().sort();
    return { ...base, type: "date", dates: { min: s[0]!, max: s[s.length - 1]! } };
  }
  return { ...base, type: "text" };
}

export function profileTable(header: string[], body: string[][]): ColumnProfile[] {
  const width = Math.max(header.length, ...body.map((r) => r.length), 0);
  const names = uniqueHeaders(Array.from({ length: width }, (_, i) => header[i] ?? ""));
  return names.map((n, i) => profileColumn(n, body.map((r) => r[i] ?? "")));
}

/* ---------- CSV → HTML ---------- */

export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export interface HtmlTableOptions {
  header: boolean;
  caption: string;
  className: string;
  /** Add a small <style> block so the table looks tidy when opened on its own. */
  styled: boolean;
  /** Whole HTML document instead of a fragment. */
  document: boolean;
}

const STYLE = `<style>
  table { border-collapse: collapse; font: 14px/1.4 system-ui, sans-serif; }
  th, td { border: 1px solid #ccc; padding: 6px 10px; text-align: left; vertical-align: top; }
  thead th { background: #f3f4f6; }
  tbody tr:nth-child(even) { background: #fafafa; }
</style>`;

export function csvToHtml(rows: string[][], o: HtmlTableOptions): string {
  const width = Math.max(0, ...rows.map((r) => r.length));
  const cells = (r: string[], tag: string) => Array.from({ length: width }, (_, i) => `<${tag}>${escapeHtml(r[i] ?? "")}</${tag}>`).join("");
  const head = o.header && rows.length ? rows[0]! : null;
  const body = head ? rows.slice(1) : rows;
  const cls = o.className.trim().replace(/[^\w -]/g, "");
  const lines = [`<table${cls ? ` class="${cls}"` : ""}>`];
  if (o.caption.trim()) lines.push(`  <caption>${escapeHtml(o.caption.trim())}</caption>`);
  if (head) lines.push("  <thead>", `    <tr>${cells(head, 'th scope="col"').replace(/<\/th scope="col">/g, "</th>")}</tr>`, "  </thead>");
  lines.push("  <tbody>", ...body.map((r) => `    <tr>${cells(r, "td")}</tr>`), "  </tbody>", "</table>");
  const table = (o.styled ? STYLE + "\n" : "") + lines.join("\n");
  if (!o.document) return table;
  const title = escapeHtml(o.caption.trim() || "Table");
  return `<!DOCTYPE html>\n<html>\n<head>\n<meta charset="utf-8">\n<title>${title}</title>\n</head>\n<body>\n${table}\n</body>\n</html>\n`;
}

/* ---------- HTML → CSV (small tokenizer, no DOM) ---------- */

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", copy: "©", reg: "®", euro: "€", pound: "£", yen: "¥", deg: "°" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

export interface HtmlTable {
  caption: string;
  rows: string[][];
}

const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  const n = m ? parseInt(m[1] ?? m[2] ?? m[3] ?? "", 10) : 1;
  return Number.isFinite(n) && n > 0 ? Math.min(n, 1000) : 1;
};

/** Every <table> in the HTML, with colspan/rowspan expanded; nested tables are read as their own tables. */
export function parseHtmlTables(html: string): HtmlTable[] {
  const src = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|template)\b[\s\S]*?<\/\1\s*>/gi, "");
  const tokens = src.match(/<\/?[a-z][^>]*>|[^<]+|</gi) ?? [];
  interface Building {
    caption: string;
    inCaption: boolean;
    grid: (string | undefined)[][];
    row: number;
    cell: { text: string; col: number; span: number; rowspan: number } | null;
  }
  const stack: Building[] = [];
  const done: { order: number; table: HtmlTable }[] = [];
  let opened = 0;
  const orders: number[] = [];
  const finishCell = (t: Building) => {
    const c = t.cell;
    if (!c) return;
    const text = decodeEntities(c.text).replace(/[ \t\r\n ]+/g, " ").trim();
    for (let r = 0; r < c.rowspan; r++) {
      const row = (t.grid[t.row + r] ??= []);
      for (let k = 0; k < c.span; k++) row[c.col + k] = r === 0 && k === 0 ? text : "";
    }
    t.cell = null;
  };
  for (const tok of tokens) {
    const m = /^<(\/?)([a-z][a-z0-9]*)/i.exec(tok);
    const t = stack[stack.length - 1];
    if (!m) {
      if (t?.cell) t.cell.text += tok;
      else if (t?.inCaption) t.caption += tok;
      continue;
    }
    const close = m[1] === "/";
    const name = m[2]!.toLowerCase();
    if (name === "table") {
      if (!close) {
        stack.push({ caption: "", inCaption: false, grid: [], row: -1, cell: null });
        orders.push(opened++);
      } else if (t) {
        finishCell(t);
        stack.pop();
        const order = orders.pop()!;
        const width = Math.max(0, ...t.grid.map((r) => r?.length ?? 0));
        const rows = t.grid.filter(Boolean).map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ""));
        done.push({ order, table: { caption: decodeEntities(t.caption).replace(/\s+/g, " ").trim(), rows } });
      }
      continue;
    }
    if (!t) continue;
    if (name === "caption") t.inCaption = !close;
    else if (name === "tr") {
      finishCell(t);
      if (!close) t.row++;
    } else if (name === "td" || name === "th") {
      finishCell(t);
      if (!close) {
        if (t.row < 0) t.row = 0;
        const row = (t.grid[t.row] ??= []);
        let col = 0;
        while (row[col] !== undefined) col++;
        t.cell = { text: "", col, span: attr(tok, "colspan"), rowspan: attr(tok, "rowspan") };
      }
    } else if (name === "br" && t.cell) t.cell.text += " ";
  }
  return done.sort((a, b) => a.order - b.order).map((d) => d.table);
}

/* ---------- JSON flattening ---------- */

export interface FlattenOptions {
  separator: string;
  /** "dot": a.0.b; "bracket": a[0].b */
  arrays: "dot" | "bracket";
}

export function flattenJson(value: JsonValue, o: FlattenOptions): Record<string, JsonValue> {
  // No prototype, so a "__proto__" key from JSON.parse stays an ordinary key.
  const out = Object.create(null) as Record<string, JsonValue>;
  const walk = (v: JsonValue, key: string) => {
    if (Array.isArray(v)) {
      if (!v.length) out[key] = [];
      v.forEach((x, i) => walk(x, o.arrays === "bracket" ? `${key}[${i}]` : key ? `${key}${o.separator}${i}` : String(i)));
    } else if (v && typeof v === "object") {
      const entries = Object.entries(v);
      if (!entries.length && key) out[key] = {};
      for (const [k, x] of entries) walk(x, key ? `${key}${o.separator}${k}` : k);
    } else out[key] = v;
  };
  walk(value, "");
  return out;
}

const UNSAFE = new Set(["__proto__", "constructor", "prototype"]);
type Slot = Record<string | number, JsonValue>;
const own = (obj: object, key: string | number): JsonValue | undefined => (Object.hasOwn(obj, key) ? (obj as Slot)[key] : undefined);

export type UnflattenResult = { ok: true; value: JsonValue } | { ok: false; error: "clash" | "unsafe_key" };

/**
 * Undo flattenJson; numeric keys (or [i]) become arrays. Refuses keys that clash (a.b and a.b.c)
 * and path parts that could reach an object prototype (__proto__, constructor, prototype).
 */
export function unflattenJson(flat: Record<string, JsonValue>, o: FlattenOptions): UnflattenResult {
  const root: { v: JsonValue } = { v: null };
  const parse = (k: string): (string | number)[] => {
    const parts: (string | number)[] = [];
    for (const seg of k.split(o.separator)) {
      const m = /^([^[]*)((?:\[\d+\])*)$/.exec(seg);
      if (o.arrays === "bracket" && m) {
        if (m[1]) parts.push(m[1]);
        for (const i of m[2]!.matchAll(/\[(\d+)\]/g)) parts.push(Number(i[1]));
      } else parts.push(o.arrays === "dot" && /^\d+$/.test(seg) ? Number(seg) : seg);
    }
    return parts;
  };
  for (const [k, val] of Object.entries(flat)) {
    const path = parse(k);
    if (path.some((p) => typeof p === "string" && UNSAFE.has(p))) return { ok: false, error: "unsafe_key" };
    let parent: { v: JsonValue } | Record<string, JsonValue> | JsonValue[] = root;
    let key: string | number = "v";
    for (const p of path) {
      const cur = own(parent, key);
      if (cur === undefined || cur === null) (parent as Slot)[key] = typeof p === "number" ? [] : {};
      else if (typeof cur !== "object") return { ok: false, error: "clash" };
      parent = (parent as Slot)[key] as Record<string, JsonValue>;
      key = p;
    }
    const existing = own(parent, key);
    if (existing !== undefined && existing !== null && typeof existing === "object" && !(Array.isArray(existing) ? existing.length === 0 : Object.keys(existing).length === 0)) return { ok: false, error: "clash" };
    (parent as Slot)[key] = val;
  }
  return { ok: true, value: root.v };
}
