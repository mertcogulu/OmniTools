/**
 * Bulk rename: rules applied to each file name in order (find and replace,
 * case, spaces, prefix and suffix, numbering, extension), then names made
 * safe for Windows, macOS and Linux and unique within their folder. Only the
 * names change; the renamed files are written to a ZIP or a chosen folder.
 */

export type CaseMode = "keep" | "lower" | "upper" | "title";
export type SpaceMode = "keep" | "underscore" | "dash" | "remove";
export type ExtensionMode = "keep" | "lower" | "upper" | "set" | "remove";
export type NumberPosition = "prefix" | "suffix" | "replace";
export type SortOrder = "added" | "name" | "modified" | "size";

export interface RenameRules {
  find: string;
  replace: string;
  regex: boolean;
  matchCase: boolean;
  caseMode: CaseMode;
  spaces: SpaceMode;
  prefix: string;
  suffix: string;
  numbering: { enabled: boolean; start: number; step: number; digits: number; position: NumberPosition; separator: string };
  extension: { mode: ExtensionMode; value: string };
}

export const DEFAULT_RULES: RenameRules = {
  find: "",
  replace: "",
  regex: false,
  matchCase: false,
  caseMode: "keep",
  spaces: "keep",
  prefix: "",
  suffix: "",
  numbering: { enabled: false, start: 1, step: 1, digits: 3, position: "prefix", separator: " " },
  extension: { mode: "keep", value: "" },
};

export interface RenameFile {
  /** Folder path inside the selection, "/"-separated, without the name ("" at the top). */
  folder: string;
  name: string;
  size: number;
  lastModified: number;
}

/** Split "photo.final.JPG" into "photo.final" and "JPG"; dotfiles and names ending in "." have no extension. */
export function splitName(name: string): { stem: string; ext: string } {
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return { stem: name, ext: "" };
  return { stem: name.slice(0, dot), ext: name.slice(dot + 1) };
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The find pattern as a global RegExp, or an error when a regular expression doesn't parse. */
export function findPattern(rules: Pick<RenameRules, "find" | "regex" | "matchCase">): RegExp | null | { error: string } {
  if (!rules.find) return null;
  try {
    return new RegExp(rules.regex ? rules.find : escapeRegex(rules.find), rules.matchCase ? "gu" : "giu");
  } catch (e) {
    return { error: (e as Error).message };
  }
}

function titleCase(s: string): string {
  return s.toLocaleLowerCase().replace(/(^|[\s_\-.(\[])([^\s_\-.(\[])/g, (_, sep: string, ch: string) => sep + ch.toLocaleUpperCase());
}

const UNSAFE = /[\u0000-\u001f\u007f<>:"/\\|?*]/g;
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

/** A name every common file system accepts: unsafe characters replaced, no trailing dots or spaces, not empty. */
export function safeName(name: string): string {
  let s = name.normalize("NFC").replace(UNSAFE, "_").replace(/[. ]+$/, "").replace(/^ +/, "");
  if (!s || s === "." || s === "..") s = "_";
  if (RESERVED.test(s)) s = `_${s}`;
  // 255 bytes is the usual limit; keep well within it for multi-byte names.
  if (s.length > 200) {
    const { stem, ext } = splitName(s);
    s = ext && ext.length < 20 ? `${stem.slice(0, 199 - ext.length)}.${ext}` : s.slice(0, 200);
  }
  return s;
}

/** Sort files for numbering. "added" keeps the order they were picked in. */
export function sortFiles<T extends RenameFile>(files: readonly T[], order: SortOrder, locale?: string): T[] {
  const list = [...files];
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  if (order === "name") list.sort((a, b) => collator.compare(a.folder, b.folder) || collator.compare(a.name, b.name));
  else if (order === "modified") list.sort((a, b) => a.lastModified - b.lastModified);
  else if (order === "size") list.sort((a, b) => a.size - b.size);
  return list;
}

export interface Renamed {
  /** The new name, safe and unique in its folder. */
  name: string;
  /** Whether the rules changed the name (before making it unique). */
  changed: boolean;
  /** Whether " (2)" etc. was added because another file got the same name. */
  deduplicated: boolean;
}

/** Apply the rules to files in the given order (numbering follows it). */
export function renameAll(files: readonly RenameFile[], rules: RenameRules): Renamed[] | { error: string } {
  const pattern = findPattern(rules);
  if (pattern && "error" in pattern) return pattern;
  const n = rules.numbering;
  const used = new Set<string>();
  return files.map((file, i) => {
    let { stem, ext } = splitName(file.name);
    if (pattern) stem = stem.replace(pattern, rules.replace);
    if (rules.caseMode === "lower") stem = stem.toLocaleLowerCase();
    else if (rules.caseMode === "upper") stem = stem.toLocaleUpperCase();
    else if (rules.caseMode === "title") stem = titleCase(stem);
    if (rules.spaces !== "keep") stem = stem.replace(/\s+/g, { underscore: "_", dash: "-", remove: "" }[rules.spaces]);
    if (n.enabled) {
      const value = n.start + i * n.step;
      const num = (value < 0 ? "-" : "") + String(Math.abs(value)).padStart(Math.max(1, Math.min(10, n.digits)), "0");
      stem = n.position === "replace" ? num : n.position === "prefix" ? num + n.separator + stem : stem + n.separator + num;
    }
    stem = rules.prefix + stem + rules.suffix;
    const e = rules.extension;
    if (e.mode === "lower") ext = ext.toLowerCase();
    else if (e.mode === "upper") ext = ext.toUpperCase();
    else if (e.mode === "set") ext = e.value.replace(/^\.+/, "");
    else if (e.mode === "remove") ext = "";
    const wanted = safeName(ext ? `${stem}.${ext}` : stem);
    let name = wanted;
    const key = (s: string) => `${file.folder}/${s}`.toLowerCase();
    if (used.has(key(name))) {
      const parts = splitName(wanted);
      for (let k = 2; used.has(key(name)); k++) name = parts.ext ? `${parts.stem} (${k}).${parts.ext}` : `${parts.stem} (${k})`;
    }
    used.add(key(name));
    return { name, changed: wanted !== file.name, deduplicated: name !== wanted };
  });
}

function csvCell(s: string): string {
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Old and new paths as CSV, to keep a record of the renaming. */
export function renameCsv(files: readonly RenameFile[], renamed: readonly Renamed[]): string {
  const path = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);
  return ["old_path,new_path", ...files.map((f, i) => `${csvCell(path(f.folder, f.name))},${csvCell(path(f.folder, renamed[i]!.name))}`)].join("\r\n");
}
