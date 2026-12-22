/**
 * Table operations on parsed CSV rows: pick columns, filter rows, remove
 * duplicates, sort and transpose. The header row (when there is one) is
 * kept in place and never filtered, deduplicated or sorted.
 */
import { rectangular } from "./csv";

export interface Table {
  header: string[] | null;
  body: string[][];
}

export const toTable = (rows: string[][], header: boolean): Table => (header && rows.length ? { header: rows[0], body: rows.slice(1) } : { header: null, body: rows });
export const fromTable = (t: Table): string[][] => (t.header ? [t.header, ...t.body] : t.body);

/** Column names for pickers: the header text, or "Column 3" style labels. */
export function columnNames(rows: string[][], header: boolean, label: (n: number) => string): string[] {
  const width = Math.max(0, ...rows.slice(0, 200).map((r) => r.length));
  return Array.from({ length: width }, (_, i) => (header && rows[0]?.[i]?.trim() ? rows[0][i] : label(i + 1)));
}

/** Keeps the chosen columns, in the chosen order. Missing cells become empty. */
export function selectColumns(rows: string[][], columns: number[]): string[][] {
  return rows.map((r) => columns.map((c) => r[c] ?? ""));
}

export type FilterOp = "contains" | "not_contains" | "equals" | "not_equals" | "starts" | "ends" | "empty" | "not_empty" | "gt" | "lt" | "regex";

export interface FilterRule {
  column: number;
  op: FilterOp;
  value: string;
  caseSensitive: boolean;
}

/**
 * Reads a number written in common ways: "1234.5", "1,234.5", "1.234,5", "1 234,5", "-3", "12%".
 * A single comma followed by exactly three digits is a thousands separator (1,500 = 1500);
 * otherwise a single comma is a decimal comma (1,5 = 1.5). A single dot is always a decimal
 * point. Returns null when the text is not a number.
 */
export function toNumber(s: string): number | null {
  let t = s.trim().replace(/[\s\u00a0\u202f%]/g, "");
  if (!t) return null;
  if (/^[-+]?\d{1,3}((\.\d{3}){2,}|(\.\d{3})+,\d+)$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, "");
  else if (/^[-+]?\d+,\d+$/.test(t)) t = t.replace(",", ".");
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export type FilterResult = { ok: true; table: Table; removed: number } | { ok: false; error: "bad_regex" | "not_number" };

export function filterRows(t: Table, rule: FilterRule): FilterResult {
  const fold = (s: string) => (rule.caseSensitive ? s : s.toLocaleLowerCase());
  const v = fold(rule.value);
  let test: (cell: string) => boolean;
  switch (rule.op) {
    case "contains":
      test = (c) => fold(c).includes(v);
      break;
    case "not_contains":
      test = (c) => !fold(c).includes(v);
      break;
    case "equals":
      test = (c) => fold(c.trim()) === v.trim();
      break;
    case "not_equals":
      test = (c) => fold(c.trim()) !== v.trim();
      break;
    case "starts":
      test = (c) => fold(c).startsWith(v);
      break;
    case "ends":
      test = (c) => fold(c).endsWith(v);
      break;
    case "empty":
      test = (c) => c.trim() === "";
      break;
    case "not_empty":
      test = (c) => c.trim() !== "";
      break;
    case "gt":
    case "lt": {
      const limit = toNumber(rule.value);
      if (limit === null) return { ok: false, error: "not_number" };
      test = (c) => {
        const n = toNumber(c);
        return n !== null && (rule.op === "gt" ? n > limit : n < limit);
      };
      break;
    }
    case "regex": {
      let re: RegExp;
      try {
        re = new RegExp(rule.value, rule.caseSensitive ? "u" : "iu");
      } catch {
        return { ok: false, error: "bad_regex" };
      }
      test = (c) => re.test(c);
      break;
    }
  }
  const body = t.body.filter((r) => test(r[rule.column] ?? ""));
  return { ok: true, table: { header: t.header, body }, removed: t.body.length - body.length };
}

export interface DedupeOptions {
  /** Columns that make a row a duplicate; empty means all columns. */
  columns: number[];
  keep: "first" | "last";
  ignoreCase: boolean;
  trim: boolean;
}

export function dedupe(t: Table, o: DedupeOptions): { table: Table; removed: number } {
  const key = (r: string[]) =>
    JSON.stringify(
      (o.columns.length ? o.columns.map((c) => r[c] ?? "") : r).map((c) => {
        const x = o.trim ? c.trim() : c;
        return o.ignoreCase ? x.toLocaleLowerCase() : x;
      }),
    );
  const seen = new Map<string, number>();
  t.body.forEach((r, i) => {
    const k = key(r);
    if (o.keep === "last" || !seen.has(k)) seen.set(k, i);
  });
  const keepIdx = new Set(seen.values());
  const body = t.body.filter((_, i) => keepIdx.has(i));
  return { table: { header: t.header, body }, removed: t.body.length - body.length };
}

export interface SortKey {
  column: number;
  order: "asc" | "desc";
  type: "auto" | "text" | "number";
}

/**
 * Stable sort. "auto" sorts numerically when every non-empty cell is a number, otherwise as
 * text with natural ordering ("item 2" before "item 10"). Empty cells always go last.
 */
export function sortRows(t: Table, keys: SortKey[], locale: string): Table {
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  const resolved = keys.map((k) => {
    const numeric = k.type === "number" || (k.type === "auto" && t.body.every((r) => (r[k.column] ?? "").trim() === "" || toNumber(r[k.column]) !== null));
    return { ...k, numeric };
  });
  const body = t.body
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      for (const k of resolved) {
        const x = (a.r[k.column] ?? "").trim();
        const y = (b.r[k.column] ?? "").trim();
        if (!x || !y) {
          if (x !== y) return x ? -1 : 1; // empties last, whatever the order
          continue;
        }
        let cmp: number;
        if (k.numeric) {
          const nx = toNumber(x);
          const ny = toNumber(y);
          // In a number sort, text that isn't a number goes after the numbers, like empties.
          if ((nx === null) !== (ny === null)) return nx === null ? 1 : -1;
          cmp = nx === null || ny === null ? collator.compare(x, y) : nx - ny;
        } else cmp = collator.compare(x, y);
        if (cmp) return k.order === "asc" ? cmp : -cmp;
      }
      return a.i - b.i;
    })
    .map((x) => x.r);
  return { header: t.header, body };
}

/** Rows become columns. Short rows are padded first so nothing shifts. */
export function transpose(rows: string[][]): string[][] {
  const r = rectangular(rows);
  if (!r.length) return [];
  return r[0].map((_, c) => r.map((row) => row[c]));
}
