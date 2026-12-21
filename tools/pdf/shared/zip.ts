/**
 * ZIP packaging for tools that produce several files. Library: fflate 0.8.4
 * (MIT). Entries are stored without recompression (PDFs are already
 * compressed), which keeps zipping fast and memory use predictable.
 */
import { zipSync, type Zippable } from "fflate";

export interface ZipEntry {
  name: string;
  bytes: Uint8Array;
}

/** Make entry names unique ("a.pdf", "a (2).pdf") and strip path separators. */
export function uniqueEntryNames(names: readonly string[]): string[] {
  const used = new Set<string>();
  return names.map((raw) => {
    const name = raw.replace(/[\\/]/g, "_") || "file";
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : "";
    let candidate = name;
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${stem} (${n})${ext}`;
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

export function zipFiles(entries: readonly ZipEntry[]): Uint8Array {
  const names = uniqueEntryNames(entries.map((e) => e.name));
  const tree: Zippable = {};
  entries.forEach((e, i) => {
    tree[names[i]] = [e.bytes, { level: 0 }];
  });
  return zipSync(tree);
}
