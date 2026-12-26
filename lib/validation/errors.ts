/**
 * Typed, serializable tool errors. Codes map 1:1 to localized messages under
 * `common.errors.<code>`, so every failure the user sees is explained in their
 * language and never leaks a raw stack trace.
 */
export const TOOL_ERROR_CODES = [
  "not_pdf",
  "wrong_format",
  "corrupt_image",
  "image_too_large",
  "output_too_large",
  "unsupported_output",
  "corrupt_archive",
  "too_many_entries",
  "archive_too_large",
  "encrypted_entry",
  "unsupported_method",
  "qr_too_long",
  "heic_unsupported",
  "encrypted",
  "corrupt",
  "empty_file",
  "no_pages",
  "invalid_pages",
  "file_too_large",
  "total_too_large",
  "too_few_files",
  "too_many_files",
  "aborted",
  "worker_unavailable",
  "out_of_memory",
  "unknown",
] as const;

export type ToolErrorCode = (typeof TOOL_ERROR_CODES)[number];

export interface SerializedToolError {
  code: ToolErrorCode;
  /** Index of the offending input file, when the error concerns one file. */
  fileIndex?: number;
  /** Technical detail for developers (console only, never rendered as-is). */
  detail?: string;
}

export class ToolError extends Error {
  readonly code: ToolErrorCode;
  readonly fileIndex?: number;
  readonly detail?: string;

  constructor(code: ToolErrorCode, opts: { fileIndex?: number; detail?: string } = {}) {
    super(opts.detail ? `${code}: ${opts.detail}` : code);
    this.name = "ToolError";
    this.code = code;
    this.fileIndex = opts.fileIndex;
    this.detail = opts.detail;
  }

  toJSON(): SerializedToolError {
    return { code: this.code, fileIndex: this.fileIndex, detail: this.detail };
  }

  static from(value: unknown): ToolError {
    if (value instanceof ToolError) return value;
    if (isSerializedToolError(value)) {
      return new ToolError(value.code, { fileIndex: value.fileIndex, detail: value.detail });
    }
    if (value instanceof RangeError && /memory|allocation|array buffer/i.test(value.message)) {
      return new ToolError("out_of_memory", { detail: value.message });
    }
    const detail = value instanceof Error ? value.message : String(value);
    return new ToolError("unknown", { detail });
  }
}

export function isSerializedToolError(value: unknown): value is SerializedToolError {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { code?: unknown }).code === "string" &&
    (TOOL_ERROR_CODES as readonly string[]).includes((value as { code: string }).code)
  );
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new ToolError("aborted");
}
