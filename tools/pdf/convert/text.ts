/**
 * Plain-text assembly for PDF → text. Pure (unit-tested).
 *
 * PDF.js returns a page's text as positioned runs; it already inserts the
 * spaces between words and marks the end of each line with `hasEOL`, so the
 * runs are joined in content order. PDFs have no paragraph model, so this is a
 * faithful reading-order export, not a layout reconstruction.
 */
export interface TextRun {
  str: string;
  hasEOL?: boolean;
}

/** Join one page's runs into lines; trims trailing spaces and blank edges. */
export function pageText(runs: readonly TextRun[]): string {
  let text = "";
  for (const run of runs) {
    text += run.str;
    if (run.hasEOL) text += "\n";
  }
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .split("\n")
    .map((line) => line.replace(/[ \t ]+$/u, ""))
    .join("\n")
    .replace(/^\n+|\n+$/g, "");
}

export interface PageTextEntry {
  /** 1-based page number in the source document. */
  page: number;
  text: string;
}

/**
 * Join pages into one document. With `marker`, each page starts with a line
 * such as "--- Page 3 ---" (localized by the caller).
 */
export function joinPages(pages: readonly PageTextEntry[], marker?: (page: number) => string): string {
  const parts = pages.map((p) => (marker ? `${marker(p.page)}\n${p.text}` : p.text).replace(/\n+$/, ""));
  const body = parts.join("\n\n");
  return body ? `${body}\n` : "";
}

/** True when no page contains any visible character. */
export function hasNoText(pages: readonly PageTextEntry[]): boolean {
  return pages.every((p) => p.text.trim() === "");
}
