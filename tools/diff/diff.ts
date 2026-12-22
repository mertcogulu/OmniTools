/** Line and word diffs on top of the Myers engine, plus unified-patch output. */
import { myers } from "./myers";

export interface DiffOptions {
  ignoreCase: boolean;
  /** "trailing": ignore spaces at line ends; "all": ignore every space and tab change. */
  whitespace: "exact" | "trailing" | "all";
}

export interface Segment {
  kind: "equal" | "delete" | "insert";
  text: string;
}

export interface Row {
  kind: "equal" | "change" | "delete" | "insert";
  /** 1-based line numbers; null where the side has no line. */
  aNo: number | null;
  bNo: number | null;
  aText: string;
  bText: string;
  /** Word-level detail for paired changed lines. */
  aSegs?: Segment[];
  bSegs?: Segment[];
}

export interface LineDiff {
  rows: Row[];
  added: number;
  removed: number;
  aLines: string[];
  bLines: string[];
  aFinalNewline: boolean;
  bFinalNewline: boolean;
}

export function splitLines(text: string): { lines: string[]; finalNewline: boolean } {
  if (text === "") return { lines: [], finalNewline: false };
  const lines = text.split(/\r\n|\n|\r/);
  const finalNewline = lines[lines.length - 1] === "";
  if (finalNewline) lines.pop();
  return { lines, finalNewline };
}

function normalize(line: string, o: DiffOptions): string {
  let s = o.ignoreCase ? line.toLowerCase() : line;
  if (o.whitespace === "trailing") s = s.replace(/[ \t]+$/, "");
  else if (o.whitespace === "all") s = s.replace(/[ \t]+/g, "");
  return s;
}

/**
 * Matched index pairs of a minimal diff. Items that occur only on one side
 * can never match, so they are dropped before the search (as GNU diff does),
 * which makes very different inputs cheap without losing minimality.
 */
function matchPairs(a: string[], b: string[]): [number, number][] {
  const ids = new Map<string, number>();
  const id = (s: string) => {
    let v = ids.get(s);
    if (v === undefined) ids.set(s, (v = ids.size));
    return v;
  };
  const aIds = a.map(id);
  const inA = new Set(aIds);
  const bIds = b.map(id);
  const inB = new Set(bIds);
  const aKeep: number[] = [];
  const bKeep: number[] = [];
  aIds.forEach((v, i) => inB.has(v) && aKeep.push(i));
  bIds.forEach((v, i) => inA.has(v) && bKeep.push(i));
  const ops = myers(Int32Array.from(aKeep, (i) => aIds[i]), Int32Array.from(bKeep, (i) => bIds[i]));
  const pairs: [number, number][] = [];
  for (const op of ops) if (op.kind === "equal") for (let k = 0; k < op.aEnd - op.aStart; k++) pairs.push([aKeep[op.aStart + k], bKeep[op.bStart + k]]);
  return pairs;
}

const WORD = /\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu;
const MAX_WORD_DIFF_CHARS = 20_000;

/** Word-level difference of two lines (whitespace runs, words and single symbols). */
export function wordDiff(a: string, b: string, ignoreCase = false): { a: Segment[]; b: Segment[] } {
  if (a.length + b.length > MAX_WORD_DIFF_CHARS) return { a: [{ kind: "delete", text: a }], b: [{ kind: "insert", text: b }] };
  const at = a.match(WORD) ?? [];
  const bt = b.match(WORD) ?? [];
  const pairs = matchPairs(ignoreCase ? at.map((t) => t.toLowerCase()) : at, ignoreCase ? bt.map((t) => t.toLowerCase()) : bt);
  const out = { a: [] as Segment[], b: [] as Segment[] };
  const push = (side: Segment[], kind: Segment["kind"], text: string) => {
    if (!text) return;
    const last = side[side.length - 1];
    if (last && last.kind === kind) last.text += text;
    else side.push({ kind, text });
  };
  let x = 0;
  let y = 0;
  for (const [i, j] of [...pairs, [at.length, bt.length] as [number, number]]) {
    push(out.a, "delete", at.slice(x, i).join(""));
    push(out.b, "insert", bt.slice(y, j).join(""));
    if (i < at.length) {
      push(out.a, "equal", at[i]);
      push(out.b, "equal", bt[j]);
    }
    x = i + 1;
    y = j + 1;
  }
  return out;
}

export function diffLines(aText: string, bText: string, options: DiffOptions): LineDiff {
  const A = splitLines(aText);
  const B = splitLines(bText);
  const a = A.lines;
  const b = B.lines;
  const pairs = matchPairs(
    a.map((l) => normalize(l, options)),
    b.map((l) => normalize(l, options)),
  );
  const rows: Row[] = [];
  let added = 0;
  let removed = 0;
  let x = 0;
  let y = 0;
  for (const [i, j] of [...pairs, [a.length, b.length] as [number, number]]) {
    const dels = i - x;
    const ins = j - y;
    removed += dels;
    added += ins;
    // Pair removed and added lines side by side; the extra ones stand alone.
    for (let k = 0; k < Math.max(dels, ins); k++) {
      const hasA = k < dels;
      const hasB = k < ins;
      const row: Row = {
        kind: hasA && hasB ? "change" : hasA ? "delete" : "insert",
        aNo: hasA ? x + k + 1 : null,
        bNo: hasB ? y + k + 1 : null,
        aText: hasA ? a[x + k] : "",
        bText: hasB ? b[y + k] : "",
      };
      if (row.kind === "change") {
        const w = wordDiff(row.aText, row.bText, options.ignoreCase);
        row.aSegs = w.a;
        row.bSegs = w.b;
      }
      rows.push(row);
    }
    if (i < a.length) rows.push({ kind: "equal", aNo: i + 1, bNo: j + 1, aText: a[i], bText: b[j] });
    x = i + 1;
    y = j + 1;
  }
  return { rows, added, removed, aLines: a, bLines: b, aFinalNewline: A.finalNewline, bFinalNewline: B.finalNewline };
}

/** A unified diff ("patch") as produced by `diff -u`, with `context` lines around each change. */
export function unifiedPatch(d: LineDiff, aName: string, bName: string, context = 3): string {
  if (d.added === 0 && d.removed === 0 && (d.aFinalNewline === d.bFinalNewline || d.aLines.length === 0)) return "";
  // Flatten rows into a line-level edit script ( " ", "-", "+" ) in patch order.
  type L = { tag: " " | "-" | "+"; a: number; b: number; text: string };
  const script: L[] = [];
  let pendingIns: L[] = [];
  const flush = () => {
    script.push(...pendingIns);
    pendingIns = [];
  };
  for (const r of d.rows) {
    if (r.kind === "equal") {
      flush();
      script.push({ tag: " ", a: r.aNo!, b: r.bNo!, text: d.aLines[r.aNo! - 1] });
    } else {
      if (r.aNo !== null) script.push({ tag: "-", a: r.aNo, b: -1, text: r.aText });
      if (r.bNo !== null) pendingIns.push({ tag: "+", a: -1, b: r.bNo, text: r.bText });
    }
  }
  flush();
  // A line's newline is part of it: a shared line that ends one side without a newline differs.
  const lastA = d.aLines.length;
  const lastB = d.bLines.length;
  const noNlA = (n: number) => n === lastA && !d.aFinalNewline;
  const noNlB = (n: number) => n === lastB && !d.bFinalNewline;
  for (let k = script.length - 1; k >= 0; k--) {
    const l = script[k];
    if (l.tag === " " && noNlA(l.a) !== noNlB(l.b)) script.splice(k, 1, { tag: "-", a: l.a, b: -1, text: d.aLines[l.a - 1] }, { tag: "+", a: -1, b: l.b, text: d.bLines[l.b - 1] });
  }
  // Within each run of changes, removed lines come first (a patch needs this order).
  for (let k = 0; k < script.length; ) {
    if (script[k].tag === " ") {
      k++;
      continue;
    }
    let e = k;
    while (e < script.length && script[e].tag !== " ") e++;
    const run = script.slice(k, e);
    script.splice(k, e - k, ...run.filter((l) => l.tag === "-"), ...run.filter((l) => l.tag === "+"));
    k = e;
  }
  const changed = script.map((l) => l.tag !== " ");
  const out = [`--- ${aName}`, `+++ ${bName}`];
  let i = 0;
  while (i < script.length) {
    if (!changed[i]) {
      i++;
      continue;
    }
    let start = Math.max(0, i - context);
    let end = i;
    // Extend the hunk while the next change is within 2 × context lines.
    for (;;) {
      while (end < script.length && changed[end]) end++;
      let next = end;
      while (next < script.length && !changed[next]) next++;
      if (next < script.length && next - end <= 2 * context) end = next;
      else break;
    }
    const stop = Math.min(script.length, end + context);
    const hunk = script.slice(start, stop);
    let aStart = 0;
    let bStart = 0;
    let aCount = 0;
    let bCount = 0;
    // Line numbers before the hunk: count lines of each side up to `start`.
    for (let k = 0; k < start; k++) {
      if (script[k].tag !== "+") aStart++;
      if (script[k].tag !== "-") bStart++;
    }
    for (const l of hunk) {
      if (l.tag !== "+") aCount++;
      if (l.tag !== "-") bCount++;
    }
    const range = (s: number, c: number) => (c === 1 ? `${s + 1}` : `${c === 0 ? s : s + 1},${c}`);
    out.push(`@@ -${range(aStart, aCount)} +${range(bStart, bCount)} @@`);
    for (const l of hunk) {
      out.push(l.tag + l.text);
      if (l.tag === "+" ? noNlB(l.b) : noNlA(l.a)) {
        out.push("\\ No newline at end of file");
      }
    }
    start = stop;
    i = stop;
  }
  return out.join("\n") + "\n";
}
