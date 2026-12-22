/**
 * CSV merge, split and header editing (unit-tested). Works on parsed rows
 * from csv.ts, so quoting and delimiters are handled in one place.
 */
import { slugify } from "@/tools/web/slug";
import { uniqueHeaders } from "./csv";

/* ---------------------------------- Merge ---------------------------------- */

export interface MergeSource {
  name: string;
  rows: string[][];
}

export interface MergeOptions {
  header: boolean;
  /** Match columns by header name (case and surrounding spaces ignored) or by position. */
  by: "name" | "position";
  /** Title of an extra first column holding each row's source name, or null for none. */
  sourceColumn: string | null;
}

export interface MergeResult {
  rows: string[][];
  /** Data rows taken from each source. */
  perSource: number[];
  /** Columns a source didn't have (by-name matching), filled with empty cells. */
  missing: { source: string; columns: string[] }[];
}

const key = (s: string) => s.trim().toLowerCase();

export function mergeCsv(sources: MergeSource[], o: MergeOptions): MergeResult {
  const used = sources.filter((s) => s.rows.length > 0);
  const perSource: number[] = [];
  const missing: MergeResult["missing"] = [];
  const out: string[][] = [];
  const withSource = (row: string[], name: string) => (o.sourceColumn !== null ? [name, ...row] : row);

  if (o.header && o.by === "name") {
    const columns: string[] = [];
    const index = new Map<string, number>();
    const headers = used.map((s) => uniqueHeaders(s.rows[0]));
    for (const h of headers)
      for (const name of h)
        if (!index.has(key(name))) {
          index.set(key(name), columns.length);
          columns.push(name.trim());
        }
    out.push(withSource(columns, o.sourceColumn ?? ""));
    used.forEach((s, si) => {
      const map = headers[si].map((h) => index.get(key(h))!);
      const have = new Set(map);
      const lacking = columns.filter((_, ci) => !have.has(ci));
      if (lacking.length) missing.push({ source: s.name, columns: lacking });
      const body = s.rows.slice(1);
      perSource.push(body.length);
      for (const r of body) {
        const row = Array<string>(columns.length).fill("");
        r.forEach((cell, ci) => {
          if (ci < map.length) row[map[ci]] = cell;
        });
        out.push(withSource(row, s.name));
      }
    });
  } else {
    let width = 0;
    used.forEach((s, si) => {
      const body = o.header ? s.rows.slice(1) : s.rows;
      if (o.header && si === 0) out.push(withSource(s.rows[0], o.sourceColumn ?? ""));
      perSource.push(body.length);
      for (const r of body) {
        width = Math.max(width, r.length);
        out.push(withSource(r, s.name));
      }
    });
    if (o.header && out.length) width = Math.max(width, out[0].length - (o.sourceColumn !== null ? 1 : 0));
    const full = width + (o.sourceColumn !== null ? 1 : 0);
    for (let i = 0; i < out.length; i++) if (out[i].length < full) out[i] = [...out[i], ...Array(full - out[i].length).fill("")];
  }
  return { rows: out, perSource, missing };
}

/* ---------------------------------- Split ---------------------------------- */

export type SplitBy = { kind: "rows"; size: number } | { kind: "parts"; count: number } | { kind: "column"; column: number };

export interface SplitPart {
  /** Number of the part (rows/parts) or the column value (column). */
  label: string;
  rows: string[][];
}

export const MAX_PARTS = 1000;

export type SplitResult = { ok: true; parts: SplitPart[] } | { ok: false; error: "too_many"; count: number };

export function splitCsv(rows: string[][], header: boolean, by: SplitBy): SplitResult {
  const head = header && rows.length ? [rows[0]] : [];
  const body = header ? rows.slice(1) : rows;
  const chunks: SplitPart[] = [];
  if (by.kind === "column") {
    const groups = new Map<string, string[][]>();
    for (const r of body) {
      const v = (r[by.column] ?? "").trim();
      const list = groups.get(v);
      if (list) list.push(r);
      else {
        if (groups.size >= MAX_PARTS) return { ok: false, error: "too_many", count: new Set(body.map((x) => (x[by.column] ?? "").trim())).size };
        groups.set(v, [r]);
      }
    }
    for (const [v, list] of groups) chunks.push({ label: v, rows: [...head, ...list] });
    return { ok: true, parts: chunks };
  }
  const size = by.kind === "rows" ? Math.max(1, Math.floor(by.size)) : Math.max(1, Math.ceil(body.length / Math.max(1, Math.floor(by.count))));
  const count = Math.ceil(body.length / size);
  if (count > MAX_PARTS) return { ok: false, error: "too_many", count };
  for (let i = 0; i < count; i++) chunks.push({ label: String(i + 1), rows: [...head, ...body.slice(i * size, (i + 1) * size)] });
  return { ok: true, parts: chunks };
}

/** A file-name-safe piece: "New York" → "New York", "a/b:c" → "a_b_c". */
export function safeFilePart(s: string, fallback: string): string {
  const t = s.replace(/[\u0000-\u001f<>:"/\\|?*]+/g, "_").replace(/^[.\s]+|[.\s]+$/g, "").slice(0, 60);
  return t || fallback;
}

/* --------------------------------- Headers --------------------------------- */

export type HeaderCase = "keep" | "snake" | "camel" | "pascal" | "kebab" | "title" | "lower" | "upper";

export interface HeaderOptions {
  case: HeaderCase;
  /** Convert letters to ASCII (ş → s, ж → zh), as databases and code often require. */
  ascii: boolean;
  unique: boolean;
}

function words(name: string, ascii: boolean): string[] {
  // Split camelCase and digits from letters before slugifying, so "orderID2" → order, ID, 2.
  const spaced = name.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2");
  return slugify(spaced, { separator: "-", lowercase: false, unicode: !ascii, maxLength: 0 }).slug.split("-").filter(Boolean);
}

export function convertHeader(name: string, o: Pick<HeaderOptions, "case" | "ascii">, locale = "en"): string {
  const trimmed = name.trim();
  if (o.case === "keep") return o.ascii ? words(trimmed, true).join(" ") || trimmed : trimmed;
  if (o.case === "lower") return (o.ascii ? words(trimmed, true).join(" ") : trimmed).toLocaleLowerCase(locale);
  if (o.case === "upper") return (o.ascii ? words(trimmed, true).join(" ") : trimmed).toLocaleUpperCase(locale);
  const w = words(trimmed, o.ascii).map((x) => x.toLocaleLowerCase(locale));
  const cap = (x: string) => x.charAt(0).toLocaleUpperCase(locale) + x.slice(1);
  switch (o.case) {
    case "snake":
      return w.join("_");
    case "kebab":
      return w.join("-");
    case "camel":
      return w.map((x, i) => (i ? cap(x) : x)).join("");
    case "pascal":
      return w.map(cap).join("");
    case "title":
      return w.map(cap).join(" ");
  }
}

/** Apply manual renames (by index), then the case style, then make names unique and non-empty. */
export function editHeaders(header: string[], renames: Record<number, string>, o: HeaderOptions, locale = "en"): string[] {
  const named = header.map((h, i) => convertHeader(renames[i] ?? h, o, locale));
  if (!o.unique) return named;
  const sep = o.case === "kebab" ? "-" : o.case === "camel" || o.case === "pascal" ? "" : "_";
  const used = new Map<string, number>();
  return named.map((h, i) => {
    const base = h || (o.case === "camel" ? `column${i + 1}` : o.case === "pascal" ? `Column${i + 1}` : convertHeader(`column ${i + 1}`, o, locale));
    const k = base.toLocaleLowerCase(locale);
    const n = (used.get(k) ?? 0) + 1;
    used.set(k, n);
    return n === 1 ? base : `${base}${sep}${n}`;
  });
}
