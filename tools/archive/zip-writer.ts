/**
 * Streaming ZIP writer on fflate 0.8.4 (MIT), run in the archive worker.
 * Files are read in chunks and deflated one at a time, so only the output
 * stays in memory. Already-compressed files (photos, video, archives, Office
 * documents) are stored instead of deflated: that is faster and never larger.
 * fflate writes no ZIP64, so the tool caps input below 4 GB and 65 535 files.
 */
import { Zip, ZipDeflate, ZipPassThrough } from "fflate";
import { ToolError } from "@/lib/validation/errors";

export type ZipLevel = "store" | "normal" | "max";

export interface ZipInput {
  file: Blob;
  /** Relative path inside the archive, "/"-separated. */
  path: string;
  lastModified: number;
}

const STORED_EXT =
  /\.(jpe?g|jfif|png|gif|webp|avif|heic|heif|mp3|m4a|aac|ogg|opus|flac|mp4|m4v|mov|mkv|webm|avi|zip|7z|rar|gz|tgz|bz2|xz|zst|docx|xlsx|pptx|odt|ods|odp|epub|apk|jar|woff2?)$/i;

/** Whether deflating this file is pointless (it is already compressed). */
export function isPrecompressed(path: string): boolean {
  return STORED_EXT.test(path);
}

/**
 * Unique, safe archive paths: separators normalised, "."/".." dropped and
 * duplicates numbered ("a.txt", "a (2).txt"), compared case-insensitively.
 */
export function archivePaths(paths: readonly string[]): string[] {
  const used = new Set<string>();
  return paths.map((raw) => {
    const parts = raw
      .replace(/\\/g, "/")
      .split("/")
      .filter((p) => p && p !== "." && p !== "..")
      .map((p) => p.replace(/[\u0000-\u001f\u007f]/g, "_"));
    const path = parts.join("/") || "file";
    const slash = path.lastIndexOf("/");
    const dot = path.lastIndexOf(".");
    const cut = dot > slash + 1 ? dot : path.length;
    let candidate = path;
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${path.slice(0, cut)} (${n})${path.slice(cut)}`;
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

const LEVEL: Record<Exclude<ZipLevel, "store">, 6 | 9> = { normal: 6, max: 9 };
const CHUNK = 1 << 20;

export async function createZip(
  inputs: readonly ZipInput[],
  level: ZipLevel,
  onProgress?: (done: number, total: number) => void,
): Promise<Blob> {
  const total = inputs.reduce((n, f) => n + f.file.size, 0);
  const chunks: Uint8Array[] = [];
  let failure: unknown = null;
  const zip = new Zip((err, chunk) => {
    if (err) failure = err;
    else chunks.push(chunk);
  });
  const paths = archivePaths(inputs.map((f) => f.path));
  let done = 0;
  for (const [i, input] of inputs.entries()) {
    const path = paths[i];
    const entry = level === "store" || isPrecompressed(path) ? new ZipPassThrough(path) : new ZipDeflate(path, { level: LEVEL[level] });
    // DOS timestamps start in 1980; fflate rejects earlier dates.
    entry.mtime = Math.max(input.lastModified || Date.now(), Date.UTC(1980, 0, 2));
    zip.add(entry);
    if (input.file.size === 0) {
      entry.push(new Uint8Array(0), true);
      continue;
    }
    for (let at = 0; at < input.file.size; at += CHUNK) {
      const end = Math.min(input.file.size, at + CHUNK);
      const bytes = new Uint8Array(await input.file.slice(at, end).arrayBuffer());
      entry.push(bytes, end === input.file.size);
      done += bytes.length;
      onProgress?.(done, total);
      if (failure) throw new ToolError("unknown", { detail: String(failure) });
    }
  }
  zip.end();
  if (failure) throw new ToolError("unknown", { detail: String(failure) });
  return new Blob(chunks as Uint8Array<ArrayBuffer>[], { type: "application/zip" });
}
