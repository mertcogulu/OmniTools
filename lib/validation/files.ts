import type { FileInputSpec } from "@/lib/registry/types";
import { ToolError } from "./errors";

export interface FileMeta {
  name: string;
  size: number;
}

/**
 * Validate a set of files against a tool's declared limits. These are
 * technical safety limits (browser memory), disclosed on the tool page, never
 * usage quotas.
 */
export function validateFileSet(files: readonly FileMeta[], spec: FileInputSpec): void {
  if (files.length < spec.minFiles) throw new ToolError("too_few_files");
  if (files.length > spec.maxFiles) throw new ToolError("too_many_files");
  let total = 0;
  files.forEach((f, i) => {
    if (f.size === 0) throw new ToolError("empty_file", { fileIndex: i });
    if (f.size > spec.maxFileBytes) throw new ToolError("file_too_large", { fileIndex: i });
    total += f.size;
  });
  if (total > spec.maxTotalBytes) throw new ToolError("total_too_large");
}

const RESERVED_WINDOWS = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/**
 * Make a user-supplied or derived file name safe to use as a download name:
 * strips path separators, control and reserved characters, trims dots/space,
 * caps length and guarantees the expected extension.
 */
export function sanitizeFileName(input: string, extension: string, fallback = "output"): string {
  const ext = extension.startsWith(".") ? extension : `.${extension}`;
  let base = input.normalize("NFC");
  if (base.toLowerCase().endsWith(ext.toLowerCase())) base = base.slice(0, -ext.length);
  base = base
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, "_")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "");
  if (!base || RESERVED_WINDOWS.test(base)) base = fallback;
  // Keep room for the extension within common 255-byte filesystem limits.
  if (base.length > 120) base = base.slice(0, 120).trimEnd();
  return base + ext;
}
