/**
 * Read a text file the user opened, locally. UTF-8 by default; UTF-16 when
 * the file starts with a byte-order mark. Binary files (with NUL bytes, such
 * as a PDF or an image) are refused instead of showing garbage.
 */
export const TEXT_FILE_LIMIT = 10 * 1024 * 1024;

export type TextFileResult = { ok: true; text: string } | { ok: false; reason: "too_large" | "not_text" };

export function decodeText(bytes: Uint8Array): TextFileResult {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { ok: true, text: new TextDecoder("utf-16le").decode(bytes.subarray(2)) };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { ok: true, text: new TextDecoder("utf-16be").decode(bytes.subarray(2)) };
  if (bytes.subarray(0, 8192).includes(0)) return { ok: false, reason: "not_text" };
  // TextDecoder drops a UTF-8 byte-order mark by default.
  return { ok: true, text: new TextDecoder("utf-8").decode(bytes) };
}

export async function readTextFile(file: Blob): Promise<TextFileResult> {
  if (file.size > TEXT_FILE_LIMIT) return { ok: false, reason: "too_large" };
  return decodeText(new Uint8Array(await file.arrayBuffer()));
}
