/**
 * Checksum lists, checksum verification, duplicate detection and size
 * breakdowns for files and folders (unit-tested). Hashing itself runs in the
 * hash worker; these functions only work on names, sizes and digests.
 */
import type { HashAlgorithm } from "@/tools/security/hash";

const HEX_ALGORITHMS: Record<number, HashAlgorithm> = { 32: "MD5", 40: "SHA-1", 64: "SHA-256", 128: "SHA-512" };
const BSD_NAMES: Record<string, HashAlgorithm> = { MD5: "MD5", SHA1: "SHA-1", "SHA-1": "SHA-1", SHA256: "SHA-256", "SHA-256": "SHA-256", SHA512: "SHA-512", "SHA-512": "SHA-512" };

/** The algorithm a hex digest's length implies, or null. */
export function algorithmForHex(hex: string): HashAlgorithm | null {
  return /^[0-9a-f]+$/i.test(hex) ? (HEX_ALGORITHMS[hex.length] ?? null) : null;
}

export interface SumEntry {
  hex: string;
  /** File name as written in the list; "" for a bare digest. */
  path: string;
  algorithm: HashAlgorithm;
}

/** Lines in the sha256sum style ("<hex>  <path>") or the BSD style ("SHA256 (<path>) = <hex>"). */
export function formatSums(entries: { path: string; hex: string }[], algorithm: HashAlgorithm, style: "gnu" | "bsd"): string {
  const bsd = algorithm.replace("-", "");
  return entries.map((e) => (style === "gnu" ? `${e.hex}  ${e.path}` : `${bsd} (${e.path}) = ${e.hex}`)).join("\n") + (entries.length ? "\n" : "");
}

/**
 * Read a checksum list: sha256sum/md5sum lines (text or binary marker), BSD
 * lines, or bare digests. Comment lines (#) and blank lines are skipped;
 * anything else counts as invalid.
 */
export function parseSums(text: string): { entries: SumEntry[]; invalid: number } {
  const entries: SumEntry[] = [];
  let invalid = 0;
  for (const raw of text.replace(/^﻿/, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    let m = /^([0-9a-fA-F]+)(?:\s+\*?(.*))?$/.exec(line);
    if (m) {
      const algorithm = algorithmForHex(m[1]);
      if (algorithm) {
        entries.push({ hex: m[1].toLowerCase(), path: (m[2] ?? "").replace(/^\.\//, ""), algorithm });
        continue;
      }
    }
    m = /^([A-Za-z0-9-]+)\s*\((.*)\)\s*=\s*([0-9a-fA-F]+)$/.exec(line);
    if (m) {
      const algorithm = BSD_NAMES[m[1].toUpperCase()];
      if (algorithm && algorithmForHex(m[3]) === algorithm) {
        entries.push({ hex: m[3].toLowerCase(), path: m[2].replace(/^\.\//, ""), algorithm });
        continue;
      }
    }
    invalid++;
  }
  return { entries, invalid };
}

const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1);

/**
 * Pair list entries with chosen files: by exact path first, then by file name
 * when only one chosen file has it. A list with one bare digest pairs with a
 * single chosen file.
 */
export function matchFiles<F extends { path: string }>(entries: SumEntry[], files: F[]): { entry: SumEntry; file: F | null }[] {
  if (entries.length === 1 && !entries[0].path && files.length === 1) return [{ entry: entries[0], file: files[0] }];
  const byPath = new Map(files.map((f) => [f.path, f]));
  const byName = new Map<string, F[]>();
  for (const f of files) byName.set(baseName(f.path), [...(byName.get(baseName(f.path)) ?? []), f]);
  // A list made inside a folder has paths relative to it, while a picked folder adds its own name.
  const tail = (p: string) => files.filter((f) => f.path.endsWith("/" + p));
  return entries.map((entry) => {
    if (!entry.path) return { entry, file: null };
    const exact = byPath.get(entry.path);
    if (exact) return { entry, file: exact };
    const suffix = tail(entry.path);
    if (suffix.length === 1) return { entry, file: suffix[0] };
    const named = byName.get(baseName(entry.path));
    return { entry, file: named?.length === 1 ? named[0] : null };
  });
}

/* ------------------------------- Duplicates ------------------------------- */

/** Files that share a size with another file: only these need hashing. Empty files are left out. */
export function sameSizeCandidates<F extends { size: number }>(files: F[]): F[] {
  const counts = new Map<number, number>();
  for (const f of files) counts.set(f.size, (counts.get(f.size) ?? 0) + 1);
  return files.filter((f) => f.size > 0 && (counts.get(f.size) ?? 0) > 1);
}

export interface DuplicateGroup<F> {
  hex: string;
  size: number;
  files: F[];
}

/** Groups of identical files (same size and digest), largest wasted space first. */
export function duplicateGroups<F extends { size: number; path: string }>(hashed: { file: F; hex: string }[]): { groups: DuplicateGroup<F>[]; wasted: number } {
  const map = new Map<string, DuplicateGroup<F>>();
  for (const { file, hex } of hashed) {
    const key = `${file.size}:${hex}`;
    const g = map.get(key) ?? { hex, size: file.size, files: [] };
    g.files.push(file);
    map.set(key, g);
  }
  const groups = [...map.values()].filter((g) => g.files.length > 1);
  for (const g of groups) g.files.sort((a, b) => a.path.localeCompare(b.path));
  groups.sort((a, b) => b.size * (b.files.length - 1) - a.size * (a.files.length - 1) || a.files[0].path.localeCompare(b.files[0].path));
  return { groups, wasted: groups.reduce((n, g) => n + g.size * (g.files.length - 1), 0) };
}

/* --------------------------------- Sizes ---------------------------------- */

export interface SizeRow {
  /** Extension without the dot (lower case), or folder name; "" for none / top level. */
  key: string;
  files: number;
  bytes: number;
}

export interface SizeReport<F> {
  files: number;
  bytes: number;
  empty: number;
  byExtension: SizeRow[];
  byFolder: SizeRow[];
  largest: F[];
}

export function extensionOf(path: string): string {
  const name = baseName(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : "";
}

function rows(map: Map<string, SizeRow>): SizeRow[] {
  return [...map.values()].sort((a, b) => b.bytes - a.bytes || b.files - a.files || a.key.localeCompare(b.key));
}

/**
 * Totals by extension and by first-level folder. When every file sits in one
 * picked folder, folders are counted one level below it.
 */
export function analyzeSizes<F extends { path: string; size: number }>(files: F[], largest = 20): SizeReport<F> {
  const ext = new Map<string, SizeRow>();
  const dir = new Map<string, SizeRow>();
  const tops = new Set(files.map((f) => (f.path.includes("/") ? f.path.split("/")[0] : "")));
  const depth = tops.size === 1 && !tops.has("") ? 1 : 0;
  const add = (map: Map<string, SizeRow>, key: string, size: number) => {
    const r = map.get(key) ?? { key, files: 0, bytes: 0 };
    r.files++;
    r.bytes += size;
    map.set(key, r);
  };
  for (const f of files) {
    add(ext, extensionOf(f.path), f.size);
    const parts = f.path.split("/");
    add(dir, parts.length > depth + 1 ? parts.slice(0, depth + 1).join("/") : "", f.size);
  }
  return {
    files: files.length,
    bytes: files.reduce((n, f) => n + f.size, 0),
    empty: files.filter((f) => f.size === 0).length,
    byExtension: rows(ext),
    byFolder: rows(dir),
    largest: [...files].sort((a, b) => b.size - a.size || a.path.localeCompare(b.path)).slice(0, largest),
  };
}

/** A CSV of every file (path, size in bytes, extension) for spreadsheets. */
export function sizesCsv(files: { path: string; size: number }[]): string {
  const q = (s: string) => (/[",\r\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return "path,bytes,extension\r\n" + [...files].sort((a, b) => b.size - a.size).map((f) => `${q(f.path)},${f.size},${q(extensionOf(f.path))}`).join("\r\n") + "\r\n";
}
