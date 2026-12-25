/**
 * Compare the text of two Word documents paragraph by paragraph, with
 * word-level changes inside edited paragraphs (the existing Myers diff), and
 * export the result as a self-contained HTML redline. Own code.
 */
import { diffLines, type DiffOptions, type Row, type Segment } from "@/tools/diff/diff";
import { myers } from "@/tools/diff/myers";
import { docxToText, type DocxDocument } from "./docx";
import { escapeHtml } from "./xml";

export interface DocxComparison {
  rows: Row[];
  added: number;
  removed: number;
  changed: number;
  unchanged: number;
}

/** One line per paragraph (and per table row); line breaks inside a paragraph become spaces. */
export function paragraphs(doc: DocxDocument): string {
  return docxToText(doc, { listMarkers: true })
    .split("\n")
    .filter((l) => l.trim() !== "")
    .join("\n");
}

export function compareDocx(a: DocxDocument, b: DocxDocument, o: DiffOptions): DocxComparison {
  const d = diffLines(paragraphs(a), paragraphs(b), o);
  let added = 0;
  let removed = 0;
  let changed = 0;
  let unchanged = 0;
  for (const r of d.rows) {
    if (r.kind === "insert") added++;
    else if (r.kind === "delete") removed++;
    else if (r.kind === "change") changed++;
    else unchanged++;
  }
  return { rows: d.rows, added, removed, changed, unchanged };
}

const WORD = /\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu;

/** One merged sequence of equal, deleted and inserted text for an edited paragraph. */
export function inlineChanges(a: string, b: string): Segment[] {
  const at = a.match(WORD) ?? [];
  const bt = b.match(WORD) ?? [];
  if (at.length + bt.length > 20_000) return [{ kind: "delete", text: a }, { kind: "insert", text: b }];
  const ids = new Map<string, number>();
  const id = (t: string) => {
    let v = ids.get(t);
    if (v === undefined) ids.set(t, (v = ids.size));
    return v;
  };
  const out: Segment[] = [];
  const push = (kind: Segment["kind"], text: string) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += text;
    else out.push({ kind, text });
  };
  for (const op of myers(Int32Array.from(at, id), Int32Array.from(bt, id))) {
    if (op.kind === "insert") push("insert", bt.slice(op.bStart, op.bEnd).join(""));
    else push(op.kind, at.slice(op.aStart, op.aEnd).join(""));
  }
  return out;
}

export interface ReportLabels {
  title: string;
  summary: string;
  original: string;
  revised: string;
}

/** A redline: deletions struck through in red, insertions underlined in green. */
export function comparisonHtml(c: DocxComparison, l: ReportLabels, unchanged: boolean): string {
  const body: string[] = [];
  for (const r of c.rows) {
    if (r.kind === "equal") {
      if (unchanged) body.push(`<p>${escapeHtml(r.aText)}</p>`);
    } else if (r.kind === "delete") body.push(`<p class="row"><del>${escapeHtml(r.aText)}</del></p>`);
    else if (r.kind === "insert") body.push(`<p class="row"><ins>${escapeHtml(r.bText)}</ins></p>`);
    else {
      const html = inlineChanges(r.aText, r.bText).map((seg) => (seg.kind === "delete" ? `<del>${escapeHtml(seg.text)}</del>` : seg.kind === "insert" ? `<ins>${escapeHtml(seg.text)}</ins>` : escapeHtml(seg.text)));
      body.push(`<p class="row">${html.join("")}</p>`);
    }
  }
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(l.title)}</title>
<style>
body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;line-height:1.6;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#1f2937}
del{color:#b91c1c;background:#fee2e2;text-decoration:line-through}ins{color:#166534;background:#dcfce7;text-decoration:underline}
.row{border-left:3px solid #f59e0b;padding-left:.6rem}.meta{color:#4b5563;font-size:.9rem}
</style>
</head>
<body>
<h1>${escapeHtml(l.title)}</h1>
<p class="meta">${escapeHtml(l.original)}<br>${escapeHtml(l.revised)}<br>${escapeHtml(l.summary)}</p>
${body.join("\n")}
</body>
</html>
`;
}
