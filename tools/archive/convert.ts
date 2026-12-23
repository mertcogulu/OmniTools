/**
 * Convert between ZIP and TAR (or TAR.GZ), in the archive worker. Entries are
 * read from the source (inflated from a ZIP, or sliced from a TAR) and written
 * with the same streaming writers as Create ZIP / Create TAR, so paths are made
 * safe the same way. What a target can't hold is reported, never dropped
 * silently: encrypted or unsupported ZIP entries, TAR links and devices.
 */
import { ToolError } from "@/lib/validation/errors";
import { listTarBlob } from "./archive-inspect";
import { createTar, gunzipFile, tarEntries, type GzipLevel } from "./tar";
import { extractEntry, listZip, type ZipEntry } from "./zip-reader";
import { createZip, type ZipInput, type ZipLevel } from "./zip-writer";

export type ConvertSource = "zip" | "tar" | "tgz";
export type ConvertTarget = "zip" | "tar" | "tgz";

export interface ConvertOptions {
  from: ConvertSource;
  to: ConvertTarget;
  /** ZIP: store/normal/max; TAR.GZ: normal (6) or max (9); ignored for TAR. */
  level: ZipLevel;
  maxEntries: number;
  /** Largest total of unpacked file sizes; also caps gunzipping a TAR.GZ source. */
  maxUnpacked: number;
}

export type SkipReason = "encrypted" | "unsupported" | "special";

export interface ConvertResult {
  blob: Blob;
  files: number;
  /** Empty folders, which aren't written: the writers store files, and folders come with their paths. */
  emptyFolders: number;
  /** Entries that weren't converted, with why; links and devices are counted together as "special". */
  skipped: { path: string; reason: SkipReason }[];
}

/** ZIP can't hold more than this without ZIP64, which fflate doesn't write. */
export const ZIP_MAX_BYTES = 4 * 1024 ** 3 - 1;
export const ZIP_MAX_FILES = 65_535;

/** Folders that have no file or folder inside them. */
export function countEmptyFolders(entries: readonly ZipEntry[]): number {
  const paths = entries.map((e) => e.path);
  return entries.filter((e) => e.dir && !paths.some((p) => p !== e.path && p.startsWith(e.path))).length;
}

const toTime = (d: Date | null) => (d ? d.getTime() : 0);

export async function convertArchive(file: Blob, opts: ConvertOptions, onProgress?: (done: number, total: number) => void): Promise<ConvertResult> {
  const skipped: ConvertResult["skipped"] = [];
  let entries: ZipEntry[];
  let read: (e: ZipEntry) => Blob;

  if (opts.from === "zip") {
    const data = new Uint8Array(await file.arrayBuffer());
    entries = listZip(data, { maxEntries: opts.maxEntries }).entries;
    read = (e) => new Blob([extractEntry(data, e) as Uint8Array<ArrayBuffer>]);
  } else {
    const blob = opts.from === "tgz" ? await gunzipFile(file, opts.maxUnpacked) : file;
    const listing = await listTarBlob(blob, opts.maxEntries);
    const tar = tarEntries(listing.items);
    entries = tar.entries;
    for (const item of listing.items) if (item.kind !== "file" && item.kind !== "dir") skipped.push({ path: item.name, reason: "special" });
    read = (e) => blob.slice(e.offset, e.offset + e.size);
  }

  const files = entries.filter((e) => !e.dir);
  const usable: ZipEntry[] = [];
  for (const e of files) {
    if (e.encrypted) skipped.push({ path: e.path, reason: "encrypted" });
    else if (!e.supported) skipped.push({ path: e.path, reason: "unsupported" });
    else usable.push(e);
  }
  const total = usable.reduce((n, e) => n + e.size, 0);
  if (total > opts.maxUnpacked) throw new ToolError("archive_too_large", { detail: `${total} bytes unpacked` });
  if (opts.to === "zip" && (total > ZIP_MAX_BYTES || usable.length > ZIP_MAX_FILES)) throw new ToolError("archive_too_large", { detail: "beyond ZIP without ZIP64" });

  // Reading counts for the first half of the progress, writing for the second.
  const inputs: ZipInput[] = [];
  let done = 0;
  for (const e of usable) {
    inputs.push({ file: read(e), path: e.path, lastModified: toTime(e.modified) });
    done += e.size;
    onProgress?.(done, total * 2);
  }
  const progress = (written: number) => onProgress?.(total + written, total * 2);
  const gzipLevel: GzipLevel = opts.level === "max" ? 9 : 6;
  const blob =
    opts.to === "zip" ? await createZip(inputs, opts.level, progress) : await createTar(inputs, opts.to === "tgz" ? gzipLevel : null, progress);
  return { blob, files: inputs.length, emptyFolders: countEmptyFolders(entries), skipped };
}
