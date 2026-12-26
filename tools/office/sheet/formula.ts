/**
 * Spreadsheet formulas: a parser for Excel's formula syntax (A1 references, ranges, other
 * sheets, operators with Excel's precedence, function calls) and an evaluator for the common
 * functions, with Excel's coercion rules and error values. Cells are fetched through a
 * callback, so the caller decides how values are cached and how cycles are reported.
 */

/** Excel's error values, plus #CIRC! (a circular reference) and #ERROR! (a formula with a syntax mistake). */
export type ErrorCode = "#DIV/0!" | "#N/A" | "#NAME?" | "#NULL!" | "#NUM!" | "#REF!" | "#VALUE!" | "#CIRC!" | "#ERROR!";
export interface FormulaError {
  error: ErrorCode;
}
export type Scalar = number | string | boolean | FormulaError | null;
/** A range's values, row by row. */
export type Matrix = Scalar[][];
type Value = Scalar | Matrix;

export const err = (error: ErrorCode): FormulaError => ({ error });
export const isError = (v: unknown): v is FormulaError => typeof v === "object" && v !== null && !Array.isArray(v) && "error" in v;
const isMatrix = (v: Value): v is Matrix => Array.isArray(v);

export interface CellRef {
  sheet?: string;
  col: number;
  row: number;
  absCol: boolean;
  absRow: boolean;
}

export type Node =
  | { t: "num"; v: number }
  | { t: "str"; v: string }
  | { t: "bool"; v: boolean }
  | { t: "err"; v: ErrorCode }
  | { t: "missing" }
  | { t: "ref"; ref: CellRef }
  | { t: "range"; from: CellRef; to: CellRef }
  | { t: "neg"; a: Node }
  | { t: "pct"; a: Node }
  | { t: "bin"; op: string; a: Node; b: Node }
  | { t: "call"; name: string; args: Node[] };

/* ---------- references ---------- */

export function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
export function colName(index: number): string {
  let s = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
export const cellName = (row: number, col: number) => `${colName(col)}${row + 1}`;

export const MAX_ROWS = 1_048_576;
export const MAX_COLS = 16_384;

/* ---------- tokens ---------- */

type Tok =
  | { k: "num"; v: number }
  | { k: "str"; v: string }
  | { k: "err"; v: ErrorCode }
  | { k: "ref"; v: CellRef }
  | { k: "name"; v: string }
  | { k: "func"; v: string }
  | { k: "op"; v: string }
  | { k: "("; v: "(" }
  | { k: ")"; v: ")" }
  | { k: ","; v: "," };

export class FormulaSyntaxError extends Error {}

const ERRORS: ErrorCode[] = ["#DIV/0!", "#N/A", "#NAME?", "#NULL!", "#NUM!", "#REF!", "#VALUE!"];

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const refAt = (s: string): { ref: CellRef; len: number } | null => {
    const m = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?![A-Za-z0-9_(.])/.exec(s);
    if (!m) return null;
    const col = colIndex(m[2]!);
    const row = Number(m[4]) - 1;
    if (col >= MAX_COLS || row < 0 || row >= MAX_ROWS) return null;
    return { ref: { col, row, absCol: m[1] === "$", absRow: m[3] === "$" }, len: m[0].length };
  };
  while (i < src.length) {
    const c = src[i]!;
    if (c === " " || c === "\n" || c === "\r" || c === "\t") {
      i++;
      continue;
    }
    if (c === '"') {
      let s = "";
      i++;
      for (;;) {
        if (i >= src.length) throw new FormulaSyntaxError("unterminated text");
        if (src[i] === '"') {
          if (src[i + 1] === '"') {
            s += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        s += src[i++];
      }
      out.push({ k: "str", v: s });
      continue;
    }
    if (c === "#") {
      const e = ERRORS.find((x) => src.toUpperCase().startsWith(x, i));
      if (!e) throw new FormulaSyntaxError("unknown error value");
      out.push({ k: "err", v: e });
      i += e.length;
      continue;
    }
    const num = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
    if (num) {
      out.push({ k: "num", v: Number(num[0]) });
      i += num[0].length;
      continue;
    }
    // Sheet-qualified reference: 'My sheet'!A1 or Sheet1!A1.
    let sheet: string | undefined;
    let j = i;
    if (c === "'") {
      let s = "";
      j++;
      for (;;) {
        if (j >= src.length) throw new FormulaSyntaxError("unterminated sheet name");
        if (src[j] === "'") {
          if (src[j + 1] === "'") {
            s += "'";
            j += 2;
            continue;
          }
          j++;
          break;
        }
        s += src[j++];
      }
      if (src[j] !== "!") throw new FormulaSyntaxError("sheet name without !");
      sheet = s;
      j++;
    } else {
      const m = /^([A-Za-z_][A-Za-z0-9_.]*)!/.exec(src.slice(i));
      if (m) {
        sheet = m[1];
        j = i + m[0].length;
      }
    }
    const r = refAt(src.slice(j));
    if (r) {
      out.push({ k: "ref", v: { ...r.ref, sheet } });
      i = j + r.len;
      continue;
    }
    if (sheet !== undefined) throw new FormulaSyntaxError("bad reference after sheet name");
    const name = /^[A-Za-z_\\][A-Za-z0-9_.]*/.exec(src.slice(i));
    if (name) {
      i += name[0].length;
      let k = i;
      while (src[k] === " ") k++;
      if (src[k] === "(") {
        out.push({ k: "func", v: name[0].toUpperCase().replace(/^_XLFN\./, "") });
        i = k;
      } else out.push({ k: "name", v: name[0].toUpperCase() });
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === "<=" || two === ">=" || two === "<>") {
      out.push({ k: "op", v: two });
      i += 2;
      continue;
    }
    if ("+-*/^&=<>%:".includes(c)) {
      out.push({ k: "op", v: c });
      i++;
      continue;
    }
    if (c === "(" || c === ")") {
      out.push({ k: c, v: c } as Tok);
      i++;
      continue;
    }
    if (c === "," || c === ";") {
      out.push({ k: ",", v: "," });
      i++;
      continue;
    }
    throw new FormulaSyntaxError(`unexpected ${c}`);
  }
  return out;
}

/* ---------- parser ---------- */

const COMPARE = ["=", "<>", "<", ">", "<=", ">="];

/** Parses a formula (with or without its leading "="). */
export function parseFormula(src: string): Node {
  const toks = tokenize(src.startsWith("=") ? src.slice(1) : src);
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v: string) => peek()?.k === "op" && peek()!.v === v;

  const primary = (): Node => {
    const t = toks[p++];
    if (!t) throw new FormulaSyntaxError("formula ends early");
    switch (t.k) {
      case "num":
        return { t: "num", v: t.v };
      case "str":
        return { t: "str", v: t.v };
      case "err":
        return { t: "err", v: t.v };
      case "ref": {
        if (isOp(":")) {
          p++;
          const to = toks[p++];
          if (!to || to.k !== "ref") throw new FormulaSyntaxError("range without end");
          return { t: "range", from: t.v, to: { ...to.v, sheet: to.v.sheet ?? t.v.sheet } };
        }
        return { t: "ref", ref: t.v };
      }
      case "name":
        if (t.v === "TRUE" || t.v === "FALSE") return { t: "bool", v: t.v === "TRUE" };
        return { t: "err", v: "#NAME?" };
      case "func": {
        p++; // (
        const args: Node[] = [];
        if (peek()?.k === ")") {
          p++;
          return { t: "call", name: t.v, args };
        }
        for (;;) {
          // An empty argument, as in IF(A1,,2), is a missing value.
          if (peek()?.k === "," || peek()?.k === ")") args.push({ t: "missing" });
          else args.push(comparison());
          const n = toks[p++];
          if (!n) throw new FormulaSyntaxError("missing )");
          if (n.k === ")") break;
          if (n.k !== ",") throw new FormulaSyntaxError("expected , or )");
        }
        return { t: "call", name: t.v, args };
      }
      case "(": {
        const inner = comparison();
        if (toks[p++]?.k !== ")") throw new FormulaSyntaxError("missing )");
        return inner;
      }
      case "op":
        if (t.v === "-") return { t: "neg", a: postfix() };
        if (t.v === "+") return postfix();
        throw new FormulaSyntaxError(`unexpected ${t.v}`);
      default:
        throw new FormulaSyntaxError(`unexpected ${t.v}`);
    }
  };
  const postfix = (): Node => {
    let n = primary();
    while (isOp("%")) {
      p++;
      n = { t: "pct", a: n };
    }
    return n;
  };
  const power = (): Node => {
    let n = postfix();
    while (isOp("^")) {
      p++;
      n = { t: "bin", op: "^", a: n, b: postfix() };
    }
    return n;
  };
  const term = (): Node => {
    let n = power();
    while (isOp("*") || isOp("/")) {
      const op = String(toks[p++]!.v);
      n = { t: "bin", op, a: n, b: power() };
    }
    return n;
  };
  const sum = (): Node => {
    let n = term();
    while (isOp("+") || isOp("-")) {
      const op = String(toks[p++]!.v);
      n = { t: "bin", op, a: n, b: term() };
    }
    return n;
  };
  const concat = (): Node => {
    let n = sum();
    while (isOp("&")) {
      p++;
      n = { t: "bin", op: "&", a: n, b: sum() };
    }
    return n;
  };
  const comparison = (): Node => {
    let n = concat();
    while (peek()?.k === "op" && COMPARE.includes(String(peek()!.v))) {
      const op = String(toks[p++]!.v);
      n = { t: "bin", op, a: n, b: concat() };
    }
    return n;
  };
  const root = comparison();
  if (p < toks.length) throw new FormulaSyntaxError(`unexpected ${toks[p]!.v}`);
  return root;
}

/* ---------- references in formulas: moving and naming ---------- */

/** A reference as written in a formula: one cell or a range, on its own sheet or another. */
export interface RefSpan {
  sheet?: string;
  from: CellRef;
  to?: CellRef;
}

const BARE_SHEET = /^[A-Za-z_][A-Za-z0-9_.]*$/;
const REF_AT = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?![A-Za-z0-9_(.!])/;

/** A sheet name as a formula writes it: quoted when it has spaces or other characters, or looks like a cell. */
export function sheetPrefix(name: string): string {
  return BARE_SHEET.test(name) && !/^[A-Za-z]{1,3}\d+$/.test(name) && !/^(TRUE|FALSE)$/i.test(name) ? `${name}!` : `'${name.replace(/'/g, "''")}'!`;
}
const refText = (r: CellRef) => `${r.absCol ? "$" : ""}${colName(r.col)}${r.absRow ? "$" : ""}${r.row + 1}`;
export function spanText(span: RefSpan): string {
  return (span.sheet !== undefined ? sheetPrefix(span.sheet) : "") + refText(span.from) + (span.to ? ":" + refText(span.to) : "");
}

function refFrom(m: RegExpExecArray): CellRef | null {
  const col = colIndex(m[2]!);
  const row = Number(m[4]) - 1;
  if (col >= MAX_COLS || row < 0 || row >= MAX_ROWS) return null;
  return { col, row, absCol: m[1] === "$", absRow: m[3] === "$" };
}

/**
 * Rewrites every reference in a formula: `f` gets each cell or range with its sheet and returns
 * the text to put in its place, or null to keep it. Text in quotes is left alone.
 */
export function mapReferences(src: string, f: (span: RefSpan) => string | null): string {
  const body = src.startsWith("=") ? src.slice(1) : src;
  let out = "";
  let i = 0;
  const refAt = (at: number): { ref: CellRef; len: number } | null => {
    const m = REF_AT.exec(body.slice(at));
    const ref = m && refFrom(m);
    return m && ref ? { ref, len: m[0].length } : null;
  };
  while (i < body.length) {
    const c = body[i]!;
    if (c === '"') {
      let k = i + 1;
      while (k < body.length && !(body[k] === '"' && body[k + 1] !== '"')) k += body[k] === '"' ? 2 : 1;
      out += body.slice(i, k + 1);
      i = k + 1;
      continue;
    }
    const prev = i > 0 ? body[i - 1]! : "";
    if (/[A-Za-z0-9_.$]/.test(prev)) {
      out += c;
      i++;
      continue;
    }
    // An optional sheet name, then a cell, then an optional ":cell".
    let sheet: string | undefined;
    let j = i;
    if (c === "'") {
      let k = i + 1;
      let name = "";
      while (k < body.length && !(body[k] === "'" && body[k + 1] !== "'")) {
        name += body[k];
        k += body[k] === "'" ? 2 : 1;
      }
      if (body[k + 1] === "!") {
        sheet = name;
        j = k + 2;
      }
    } else {
      const m = /^([A-Za-z_][A-Za-z0-9_.]*)!/.exec(body.slice(i));
      if (m) {
        sheet = m[1];
        j = i + m[0].length;
      }
    }
    const first = refAt(j);
    if (first) {
      let end = j + first.len;
      let to: CellRef | undefined;
      if (body[end] === ":") {
        const second = refAt(end + 1);
        if (second) {
          to = second.ref;
          end += 1 + second.len;
        }
      }
      const span: RefSpan = { sheet, from: first.ref, to };
      out += f(span) ?? body.slice(i, end);
      i = end;
      continue;
    }
    if (c === "'") {
      // A quoted name that isn't a sheet reference: copy it whole.
      let k = i + 1;
      while (k < body.length && !(body[k] === "'" && body[k + 1] !== "'")) k += body[k] === "'" ? 2 : 1;
      out += body.slice(i, k + 1);
      i = k + 1;
      continue;
    }
    const word = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(body.slice(i));
    if (word) {
      out += word[0];
      i += word[0].length;
      continue;
    }
    out += c;
    i++;
  }
  return "=" + out;
}

const inSheet = (r: CellRef) => r.row >= 0 && r.col >= 0 && r.row < MAX_ROWS && r.col < MAX_COLS;

/** The formula text with relative references moved by (dr, dc), as when copying a cell. Out-of-sheet references become #REF!. */
export function shiftFormula(src: string, dr: number, dc: number): string {
  return mapReferences(src, (span) => {
    const move = (r: CellRef): CellRef => ({ ...r, row: r.absRow ? r.row : r.row + dr, col: r.absCol ? r.col : r.col + dc });
    const from = move(span.from);
    const to = span.to && move(span.to);
    if (!inSheet(from) || (to && !inSheet(to))) return "#REF!";
    return spanText({ sheet: span.sheet, from, to });
  });
}

/**
 * The formula text after rows or columns were inserted (count > 0) or deleted (count < 0) at
 * `at` on sheet `target`, as seen from a formula on sheet `here`. References to deleted cells
 * become #REF!; ranges grow and shrink with their rows or columns.
 */
export function moveReferences(src: string, here: string, target: string, axis: "row" | "col", at: number, count: number): string {
  const same = (s?: string) => (s ?? here).toLowerCase() === target.toLowerCase();
  return mapReferences(src, (span) => {
    if (!same(span.sheet)) return null;
    const get = (r: CellRef) => (axis === "row" ? r.row : r.col);
    const set = (r: CellRef, v: number): CellRef => (axis === "row" ? { ...r, row: v } : { ...r, col: v });
    const limit = axis === "row" ? MAX_ROWS : MAX_COLS;
    if (count > 0) {
      const move = (r: CellRef) => (get(r) >= at ? set(r, get(r) + count) : r);
      const from = move(span.from);
      const to = span.to && move(span.to);
      if (get(from) >= limit || (to && get(to) >= limit)) return "#REF!";
      return from === span.from && to === span.to ? null : spanText({ sheet: span.sheet, from, to });
    }
    const n = -count;
    const end = at + n;
    if (!span.to) {
      const v = get(span.from);
      if (v < at) return null;
      if (v < end) return "#REF!";
      return spanText({ sheet: span.sheet, from: set(span.from, v - n) });
    }
    const a = get(span.from);
    const b = get(span.to);
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    if (lo >= at && hi < end) return "#REF!";
    const newLo = lo < at ? lo : lo >= end ? lo - n : at;
    const newHi = hi < at ? hi : hi >= end ? hi - n : at - 1;
    if (newLo === lo && newHi === hi) return null;
    const [loRef, hiRef] = a <= b ? [span.from, span.to] : [span.to, span.from];
    return spanText({ sheet: span.sheet, from: set(loRef, newLo), to: set(hiRef, newHi) });
  });
}

/** The formula text after a sheet was renamed (newName) or deleted (newName null: its references become #REF!). */
export function renameSheetReferences(src: string, oldName: string, newName: string | null): string {
  return mapReferences(src, (span) => {
    if (span.sheet === undefined || span.sheet.toLowerCase() !== oldName.toLowerCase()) return null;
    return newName === null ? "#REF!" : spanText({ ...span, sheet: newName });
  });
}

/* ---------- values ---------- */

/** Text of a number as Excel's General format shows it: up to 15 significant digits. */
export function numberText(n: number): string {
  if (!Number.isFinite(n)) return "#NUM!";
  if (n === 0) return "0";
  const abs = Math.abs(n);
  if (abs >= 1e15 || abs < 1e-9) {
    const [m, e] = n.toExponential(14).split("e");
    return `${m!.replace(/\.?0+$/, "")}E${e!.startsWith("-") ? "-" : "+"}${e!.replace(/^[-+]/, "").padStart(2, "0")}`;
  }
  return String(Number(n.toPrecision(15)));
}

export function displayValue(v: Scalar): string {
  if (v === null) return "";
  if (typeof v === "number") return numberText(v);
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (isError(v)) return v.error;
  return v;
}

const NUMERIC = /^\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?\s*%?\s*$/;

/** A typed-in cell's value: numbers and TRUE/FALSE are recognised; anything else is text. */
export function literalValue(raw: string): Scalar {
  if (raw === "") return null;
  if (NUMERIC.test(raw)) {
    const pct = raw.trim().endsWith("%");
    const n = Number(raw.replace("%", "").trim());
    return pct ? n / 100 : n;
  }
  const up = raw.toUpperCase();
  if (up === "TRUE" || up === "FALSE") return up === "TRUE";
  if (ERRORS.includes(up as ErrorCode)) return err(up as ErrorCode);
  return raw;
}

function toNumber(v: Scalar): number | FormulaError {
  if (v === null) return 0;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (isError(v)) return v;
  const t = v.trim();
  if (t === "") return err("#VALUE!");
  const lit = literalValue(t);
  return typeof lit === "number" ? lit : err("#VALUE!");
}
function toText(v: Scalar): string | FormulaError {
  if (isError(v)) return v;
  return displayValue(v);
}
function toBool(v: Scalar): boolean | FormulaError {
  if (v === null) return false;
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (isError(v)) return v;
  const up = v.toUpperCase();
  if (up === "TRUE") return true;
  if (up === "FALSE") return false;
  return err("#VALUE!");
}

/** Excel's ordering across types: numbers < text < booleans; text compared without case. */
function compare(a: Scalar, b: Scalar): number {
  const rank = (v: Scalar) => (typeof v === "number" || v === null ? 0 : typeof v === "string" ? 1 : 2);
  if (a === null) a = typeof b === "string" ? "" : typeof b === "boolean" ? false : 0;
  if (b === null) b = typeof a === "string" ? "" : typeof a === "boolean" ? false : 0;
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (typeof a === "string" && typeof b === "string") {
    const x = a.toLowerCase();
    const y = b.toLowerCase();
    return x < y ? -1 : x > y ? 1 : 0;
  }
  const x = Number(a);
  const y = Number(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

/* ---------- evaluation ---------- */

export interface EvalContext {
  /** The current sheet's name. */
  sheet: string;
  /** Value of a cell (formulas already evaluated). Unknown sheet → #REF!. */
  cell(sheet: string, row: number, col: number): Scalar;
  /** Last used row and column of a sheet, to bound whole-sheet work. */
  extent(sheet: string): { rows: number; cols: number } | null;
  /** Today's date as an Excel serial number (for TODAY and NOW). */
  now?: () => number;
}

function rangeValues(from: CellRef, to: CellRef, ctx: EvalContext): Matrix | FormulaError {
  const sheet = from.sheet ?? ctx.sheet;
  if (!ctx.extent(sheet)) return err("#REF!");
  const r0 = Math.min(from.row, to.row);
  const r1 = Math.max(from.row, to.row);
  const c0 = Math.min(from.col, to.col);
  const c1 = Math.max(from.col, to.col);
  const ext = ctx.extent(sheet)!;
  // Cells past the used area are empty: don't visit them one by one.
  const rEnd = Math.min(r1, Math.max(r0, ext.rows - 1));
  const cEnd = Math.min(c1, Math.max(c0, ext.cols - 1));
  if ((rEnd - r0 + 1) * (cEnd - c0 + 1) > 5_000_000) return err("#NUM!");
  const out: Matrix = [];
  for (let r = r0; r <= rEnd; r++) {
    const row: Scalar[] = [];
    for (let c = c0; c <= cEnd; c++) row.push(ctx.cell(sheet, r, c));
    out.push(row);
  }
  return out;
}

function evalNode(n: Node, ctx: EvalContext): Value {
  switch (n.t) {
    case "num":
      return n.v;
    case "str":
      return n.v;
    case "bool":
      return n.v;
    case "err":
      return err(n.v);
    case "missing":
      return null;
    case "ref": {
      const sheet = n.ref.sheet ?? ctx.sheet;
      if (!ctx.extent(sheet)) return err("#REF!");
      return ctx.cell(sheet, n.ref.row, n.ref.col);
    }
    case "range":
      return rangeValues(n.from, n.to, ctx);
    case "neg": {
      const v = toNumber(scalar(evalNode(n.a, ctx)));
      return isError(v) ? v : -v;
    }
    case "pct": {
      const v = toNumber(scalar(evalNode(n.a, ctx)));
      return isError(v) ? v : v / 100;
    }
    case "bin":
      return binary(n.op, scalar(evalNode(n.a, ctx)), scalar(evalNode(n.b, ctx)));
    case "call":
      return call(n.name, n.args, ctx);
  }
}

/** A range used where one value is expected: a single cell gives its value, more give #VALUE!. */
function scalar(v: Value): Scalar {
  if (!isMatrix(v)) return v;
  if (v.length === 1 && v[0]!.length === 1) return v[0]![0]!;
  return err("#VALUE!");
}

function binary(op: string, a: Scalar, b: Scalar): Scalar {
  if (op === "&") {
    const x = toText(a);
    if (isError(x)) return x;
    const y = toText(b);
    if (isError(y)) return y;
    return x + y;
  }
  if (COMPARE.includes(op)) {
    if (isError(a)) return a;
    if (isError(b)) return b;
    const c = compare(a, b);
    return op === "=" ? c === 0 : op === "<>" ? c !== 0 : op === "<" ? c < 0 : op === ">" ? c > 0 : op === "<=" ? c <= 0 : c >= 0;
  }
  const x = toNumber(a);
  if (isError(x)) return x;
  const y = toNumber(b);
  if (isError(y)) return y;
  let r: number;
  switch (op) {
    case "+":
      r = x + y;
      break;
    case "-":
      r = x - y;
      break;
    case "*":
      r = x * y;
      break;
    case "/":
      if (y === 0) return err("#DIV/0!");
      r = x / y;
      break;
    case "^":
      if (x === 0 && y < 0) return err("#DIV/0!");
      r = Math.pow(x, y);
      break;
    default:
      return err("#VALUE!");
  }
  return Number.isFinite(r) ? r : err("#NUM!");
}

/* ---------- functions ---------- */

type Args = Node[];

/** All values of the arguments, ranges flattened; `fromRange` tells which came from a range. */
function flatten(args: Args, ctx: EvalContext): { v: Scalar; fromRange: boolean }[] {
  const out: { v: Scalar; fromRange: boolean }[] = [];
  for (const a of args) {
    const v = evalNode(a, ctx);
    if (isMatrix(v)) for (const row of v) for (const x of row) out.push({ v: x, fromRange: true });
    else out.push({ v, fromRange: a.t === "ref" });
  }
  return out;
}

/** Numbers for SUM-like functions: from ranges only numbers count; typed-in arguments are converted. */
function numbers(args: Args, ctx: EvalContext): number[] | FormulaError {
  const out: number[] = [];
  for (const { v, fromRange } of flatten(args, ctx)) {
    if (isError(v)) return v;
    if (fromRange) {
      if (typeof v === "number") out.push(v);
    } else {
      if (v === null) continue;
      const n = toNumber(v);
      if (isError(n)) return n;
      out.push(n);
    }
  }
  return out;
}

const arg = (args: Args, i: number, ctx: EvalContext): Scalar => (i < args.length ? scalar(evalNode(args[i]!, ctx)) : null);
function num(args: Args, i: number, ctx: EvalContext, fallback?: number): number | FormulaError {
  if (i >= args.length || (args[i]!.t === "missing" && fallback !== undefined)) {
    return fallback ?? err("#VALUE!");
  }
  return toNumber(arg(args, i, ctx));
}
function text(args: Args, i: number, ctx: EvalContext): string | FormulaError {
  return toText(arg(args, i, ctx));
}
function matrixArg(args: Args, i: number, ctx: EvalContext): Matrix | FormulaError {
  if (i >= args.length) return err("#VALUE!");
  const v = evalNode(args[i]!, ctx);
  if (isMatrix(v)) return v;
  if (isError(v)) return v;
  return [[v]];
}

function roundTo(x: number, digits: number, mode: "round" | "up" | "down"): number {
  const f = Math.pow(10, Math.trunc(digits));
  const scaled = Number((Math.abs(x) * f).toPrecision(15));
  const r = mode === "round" ? Math.round(scaled) : mode === "up" ? Math.ceil(scaled) : Math.floor(scaled);
  return (Math.sign(x) * r) / f;
}

/** A COUNTIF-style criterion as a test. */
export function criterion(c: Scalar): (v: Scalar) => boolean {
  if (typeof c === "number" || typeof c === "boolean") return (v) => v !== null && compare(v, c) === 0 && typeof v === typeof c;
  if (c === null) return (v) => v === null || v === "";
  if (isError(c)) return (v) => isError(v) && v.error === c.error;
  const m = /^(<=|>=|<>|<|>|=)?([\s\S]*)$/.exec(c)!;
  const op = m[1] ?? "=";
  const rest = m[2]!;
  const lit = literalValue(rest);
  if (typeof lit === "number" || typeof lit === "boolean") {
    return (v) => {
      if (v === null || (typeof v !== typeof lit && !(typeof v === "string" && typeof literalValue(v) === typeof lit))) return op === "<>";
      const x = typeof v === "string" ? literalValue(v) : v;
      const k = compare(x, lit);
      return op === "=" ? k === 0 : op === "<>" ? k !== 0 : op === "<" ? k < 0 : op === ">" ? k > 0 : op === "<=" ? k <= 0 : k >= 0;
    };
  }
  if (op === "=" || op === "<>") {
    if (rest === "") return op === "=" ? (v) => v === null || v === "" : (v) => !(v === null || v === "");
    const pattern = new RegExp("^" + rest.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/~\*/g, "\u0001").replace(/~\?/g, "\u0002").replace(/\*/g, "[\\s\\S]*").replace(/\?/g, "[\\s\\S]").replace(/\u0001/g, "\\*").replace(/\u0002/g, "\\?") + "$", "i");
    return op === "=" ? (v) => typeof v === "string" && pattern.test(v) : (v) => !(typeof v === "string" && pattern.test(v));
  }
  return (v) => {
    if (typeof v !== "string") return false;
    const k = compare(v, rest);
    return op === "<" ? k < 0 : op === ">" ? k > 0 : op === "<=" ? k <= 0 : k >= 0;
  };
}

function ifs(args: Args, ctx: EvalContext, kind: "sum" | "count" | "average"): Scalar {
  const range = matrixArg(args, 0, ctx);
  if (isError(range)) return range;
  const test = criterion(arg(args, 1, ctx));
  const values = kind === "count" ? range : args.length > 2 ? matrixArg(args, 2, ctx) : range;
  if (isError(values)) return values;
  let total = 0;
  let count = 0;
  for (let r = 0; r < range.length; r++)
    for (let c = 0; c < range[r]!.length; c++) {
      if (!test(range[r]![c]!)) continue;
      if (kind === "count") {
        count++;
        continue;
      }
      const v = values[r]?.[c] ?? null;
      if (typeof v === "number") {
        total += v;
        count++;
      } else if (isError(v)) return v;
    }
  if (kind === "count") return count;
  if (kind === "sum") return total;
  return count ? total / count : err("#DIV/0!");
}

function lookup(args: Args, ctx: EvalContext, horizontal: boolean): Scalar {
  const key = arg(args, 0, ctx);
  if (isError(key)) return key;
  const table = matrixArg(args, 1, ctx);
  if (isError(table)) return table;
  const index = num(args, 2, ctx);
  if (isError(index)) return index;
  const approx = args.length > 3 ? toBool(arg(args, 3, ctx)) : true;
  if (isError(approx)) return approx;
  const lines = horizontal ? table[0] ?? [] : table.map((r) => r[0] ?? null);
  const k = Math.trunc(index) - 1;
  const width = horizontal ? table.length : table[0]?.length ?? 0;
  if (k < 0) return err("#VALUE!");
  if (k >= width) return err("#REF!");
  let found = -1;
  if (!approx) found = lines.findIndex((v) => v !== null && criterionEquals(v, key));
  else {
    for (let i = 0; i < lines.length; i++) {
      const v = lines[i]!;
      if (v === null || typeof v !== typeof key) continue;
      if (compare(v, key) <= 0) found = i;
      else break;
    }
  }
  if (found < 0) return err("#N/A");
  return (horizontal ? table[k]?.[found] : table[found]?.[k]) ?? null;
}
function criterionEquals(v: Scalar, key: Scalar): boolean {
  if (typeof key === "string") return criterion(key.replace(/^([<>=])/, "=$1"))(v);
  return compare(v, key) === 0 && typeof v === typeof key;
}

/** Serial number of a date (1900 date system, as Excel counts it). */
export function dateSerial(y: number, m: number, d: number): number {
  const ms = Date.UTC(y, m - 1, d);
  const days = ms / 86_400_000 + 25569;
  return days < 61 ? days - 1 : days;
}
function serialDate(serial: number): Date {
  const days = serial < 61 ? serial + 1 : serial;
  return new Date(Math.round((days - 25569) * 86_400_000));
}

export const FUNCTIONS = [
  "ABS", "AND", "AVERAGE", "AVERAGEIF", "CEILING", "CHOOSE", "CONCAT", "CONCATENATE", "COUNT", "COUNTA", "COUNTBLANK", "COUNTIF",
  "DATE", "DAY", "EXACT", "FIND", "FLOOR", "HLOOKUP", "IF", "IFERROR", "INDEX", "INT", "ISBLANK", "ISERROR", "ISNUMBER", "ISTEXT",
  "LARGE", "LEFT", "LEN", "LOWER", "MATCH", "MAX", "MEDIAN", "MID", "MIN", "MOD", "MONTH", "NOT", "NOW", "OR", "PI", "POWER",
  "PRODUCT", "PROPER", "REPLACE", "REPT", "RIGHT", "ROUND", "ROUNDDOWN", "ROUNDUP", "SEARCH", "SIGN", "SMALL", "SQRT", "SUBSTITUTE",
  "SUM", "SUMIF", "SUMPRODUCT", "TEXTJOIN", "TODAY", "TRIM", "UPPER", "VALUE", "VLOOKUP", "XOR", "YEAR",
] as const;

function call(name: string, args: Args, ctx: EvalContext): Value {
  const unary = (f: (x: number) => number | FormulaError): Scalar => {
    const x = num(args, 0, ctx);
    if (isError(x)) return x;
    const r = f(x);
    return isError(r) ? r : Number.isFinite(r) ? r : err("#NUM!");
  };
  const str1 = (f: (s: string) => Scalar): Scalar => {
    const s = text(args, 0, ctx);
    return isError(s) ? s : f(s);
  };
  const agg = (f: (ns: number[]) => Scalar): Scalar => {
    const ns = numbers(args, ctx);
    return isError(ns) ? ns : f(ns);
  };
  switch (name) {
    case "SUM":
      return agg((ns) => ns.reduce((a, b) => a + b, 0));
    case "PRODUCT":
      return agg((ns) => (ns.length ? ns.reduce((a, b) => a * b, 1) : 0));
    case "AVERAGE":
      return agg((ns) => (ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : err("#DIV/0!")));
    case "MIN":
      return agg((ns) => (ns.length ? Math.min(...ns) : 0));
    case "MAX":
      return agg((ns) => (ns.length ? Math.max(...ns) : 0));
    case "MEDIAN":
      return agg((ns) => {
        if (!ns.length) return err("#NUM!");
        const s = [...ns].sort((a, b) => a - b);
        const m = s.length >> 1;
        return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
      });
    case "LARGE":
    case "SMALL": {
      const k = num(args, 1, ctx);
      if (isError(k)) return k;
      const ns = numbers(args.slice(0, 1), ctx);
      if (isError(ns)) return ns;
      const s = [...ns].sort((a, b) => (name === "LARGE" ? b - a : a - b));
      const i = Math.ceil(k) - 1;
      return i >= 0 && i < s.length ? s[i]! : err("#NUM!");
    }
    case "COUNT":
      return flatten(args, ctx).filter(({ v, fromRange }) => typeof v === "number" || (!fromRange && typeof toNumber(v) === "number" && v !== null)).length;
    case "COUNTA":
      return flatten(args, ctx).filter(({ v, fromRange }) => !fromRange || v !== null).length;
    case "COUNTBLANK": {
      const m = matrixArg(args, 0, ctx);
      if (isError(m)) return m;
      const node = args[0]!;
      let total = 1;
      if (node.t === "range") total = (Math.abs(node.to.row - node.from.row) + 1) * (Math.abs(node.to.col - node.from.col) + 1);
      const filled = m.flat().filter((v) => v !== null && v !== "").length;
      return total - filled;
    }
    case "SUMIF":
      return ifs(args, ctx, "sum");
    case "COUNTIF":
      return ifs(args, ctx, "count");
    case "AVERAGEIF":
      return ifs(args, ctx, "average");
    case "SUMPRODUCT": {
      const ms: Matrix[] = [];
      for (let i = 0; i < args.length; i++) {
        const m = matrixArg(args, i, ctx);
        if (isError(m)) return m;
        ms.push(m);
      }
      if (!ms.length) return err("#VALUE!");
      const rows = ms[0]!.length;
      const cols = ms[0]![0]?.length ?? 0;
      if (ms.some((m) => m.length !== rows || (m[0]?.length ?? 0) !== cols)) return err("#VALUE!");
      let total = 0;
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++) {
          let p = 1;
          for (const m of ms) {
            const v = m[r]![c]!;
            if (isError(v)) return v;
            p *= typeof v === "number" ? v : 0;
          }
          total += p;
        }
      return total;
    }
    case "ABS":
      return unary(Math.abs);
    case "INT":
      return unary(Math.floor);
    case "SIGN":
      return unary(Math.sign);
    case "SQRT":
      return unary((x) => (x < 0 ? err("#NUM!") : Math.sqrt(x)));
    case "PI":
      return Math.PI;
    case "POWER": {
      const x = num(args, 0, ctx);
      const y = num(args, 1, ctx);
      return isError(x) ? x : isError(y) ? y : binary("^", x, y);
    }
    case "MOD": {
      const x = num(args, 0, ctx);
      const y = num(args, 1, ctx);
      if (isError(x)) return x;
      if (isError(y)) return y;
      if (y === 0) return err("#DIV/0!");
      return x - y * Math.floor(x / y);
    }
    case "ROUND":
    case "ROUNDUP":
    case "ROUNDDOWN": {
      const x = num(args, 0, ctx);
      const d = num(args, 1, ctx, 0);
      if (isError(x)) return x;
      if (isError(d)) return d;
      return roundTo(x, d, name === "ROUND" ? "round" : name === "ROUNDUP" ? "up" : "down");
    }
    case "CEILING":
    case "FLOOR": {
      const x = num(args, 0, ctx);
      const s = num(args, 1, ctx, x === 0 || isError(x) ? 1 : Math.sign(x as number));
      if (isError(x)) return x;
      if (isError(s)) return s;
      if (s === 0) return name === "FLOOR" ? err("#DIV/0!") : 0;
      if (x > 0 && s < 0) return err("#NUM!");
      const q = Number((x / s).toPrecision(15));
      return (name === "CEILING" ? Math.ceil(q) : Math.floor(q)) * s;
    }
    case "IF": {
      const c = toBool(arg(args, 0, ctx));
      if (isError(c)) return c;
      if (c) return args.length > 1 ? scalarOr(evalNode(args[1]!, ctx)) : true;
      return args.length > 2 ? scalarOr(evalNode(args[2]!, ctx)) : false;
    }
    case "IFERROR": {
      const v = scalarOr(evalNode(args[0] ?? { t: "missing" }, ctx));
      return isError(v) ? arg(args, 1, ctx) : v;
    }
    case "CHOOSE": {
      const i = num(args, 0, ctx);
      if (isError(i)) return i;
      const k = Math.trunc(i);
      if (k < 1 || k >= args.length) return err("#VALUE!");
      return scalarOr(evalNode(args[k]!, ctx));
    }
    case "AND":
    case "OR":
    case "XOR": {
      const vals: boolean[] = [];
      for (const { v, fromRange } of flatten(args, ctx)) {
        if (isError(v)) return v;
        if (fromRange && typeof v === "string") continue;
        if (v === null) continue;
        const b = toBool(v);
        if (isError(b)) return b;
        vals.push(b);
      }
      if (!vals.length) return err("#VALUE!");
      if (name === "AND") return vals.every(Boolean);
      if (name === "OR") return vals.some(Boolean);
      return vals.filter(Boolean).length % 2 === 1;
    }
    case "NOT": {
      const b = toBool(arg(args, 0, ctx));
      return isError(b) ? b : !b;
    }
    case "ISBLANK":
      return arg(args, 0, ctx) === null;
    case "ISERROR":
      return isError(arg(args, 0, ctx));
    case "ISNUMBER":
      return typeof arg(args, 0, ctx) === "number";
    case "ISTEXT":
      return typeof arg(args, 0, ctx) === "string";
    case "CONCAT":
    case "CONCATENATE": {
      let s = "";
      for (const { v } of flatten(args, ctx)) {
        const t = toText(v);
        if (isError(t)) return t;
        s += t;
      }
      return s;
    }
    case "TEXTJOIN": {
      const sep = text(args, 0, ctx);
      if (isError(sep)) return sep;
      const skip = toBool(arg(args, 1, ctx));
      if (isError(skip)) return skip;
      const parts: string[] = [];
      for (const { v } of flatten(args.slice(2), ctx)) {
        const t = toText(v);
        if (isError(t)) return t;
        if (skip && t === "") continue;
        parts.push(t);
      }
      return parts.join(sep);
    }
    case "LEN":
      return str1((s) => s.length);
    case "UPPER":
      return str1((s) => s.toUpperCase());
    case "LOWER":
      return str1((s) => s.toLowerCase());
    case "PROPER":
      return str1((s) => s.toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase()));
    case "TRIM":
      return str1((s) => s.trim().replace(/ {2,}/g, " "));
    case "LEFT":
    case "RIGHT": {
      const s = text(args, 0, ctx);
      const n = num(args, 1, ctx, 1);
      if (isError(s)) return s;
      if (isError(n)) return n;
      if (n < 0) return err("#VALUE!");
      const k = Math.trunc(n);
      return name === "LEFT" ? s.slice(0, k) : k ? s.slice(-k) : "";
    }
    case "MID": {
      const s = text(args, 0, ctx);
      const start = num(args, 1, ctx);
      const n = num(args, 2, ctx);
      if (isError(s)) return s;
      if (isError(start)) return start;
      if (isError(n)) return n;
      if (start < 1 || n < 0) return err("#VALUE!");
      return s.substr(Math.trunc(start) - 1, Math.trunc(n));
    }
    case "REPT": {
      const s = text(args, 0, ctx);
      const n = num(args, 1, ctx);
      if (isError(s)) return s;
      if (isError(n)) return n;
      if (n < 0 || s.length * n > 32767) return err("#VALUE!");
      return s.repeat(Math.trunc(n));
    }
    case "EXACT": {
      const a = text(args, 0, ctx);
      const b = text(args, 1, ctx);
      return isError(a) ? a : isError(b) ? b : a === b;
    }
    case "FIND":
    case "SEARCH": {
      const needle = text(args, 0, ctx);
      const hay = text(args, 1, ctx);
      const start = num(args, 2, ctx, 1);
      if (isError(needle)) return needle;
      if (isError(hay)) return hay;
      if (isError(start)) return start;
      if (start < 1 || start > hay.length + 1) return err("#VALUE!");
      const i = name === "FIND" ? hay.indexOf(needle, start - 1) : hay.toLowerCase().indexOf(needle.toLowerCase(), start - 1);
      return i < 0 ? err("#VALUE!") : i + 1;
    }
    case "SUBSTITUTE": {
      const s = text(args, 0, ctx);
      const from = text(args, 1, ctx);
      const to = text(args, 2, ctx);
      if (isError(s)) return s;
      if (isError(from)) return from;
      if (isError(to)) return to;
      if (!from) return s;
      if (args.length > 3) {
        const which = num(args, 3, ctx);
        if (isError(which)) return which;
        let at = -1;
        for (let k = 0; k < Math.trunc(which); k++) {
          at = s.indexOf(from, at + 1);
          if (at < 0) return s;
        }
        return s.slice(0, at) + to + s.slice(at + from.length);
      }
      return s.split(from).join(to);
    }
    case "REPLACE": {
      const s = text(args, 0, ctx);
      const start = num(args, 1, ctx);
      const n = num(args, 2, ctx);
      const by = text(args, 3, ctx);
      if (isError(s)) return s;
      if (isError(start)) return start;
      if (isError(n)) return n;
      if (isError(by)) return by;
      if (start < 1 || n < 0) return err("#VALUE!");
      return s.slice(0, start - 1) + by + s.slice(start - 1 + n);
    }
    case "VALUE": {
      const v = arg(args, 0, ctx);
      if (typeof v === "number") return v;
      const n = toNumber(v);
      return n;
    }
    case "VLOOKUP":
      return lookup(args, ctx, false);
    case "HLOOKUP":
      return lookup(args, ctx, true);
    case "INDEX": {
      const m = matrixArg(args, 0, ctx);
      if (isError(m)) return m;
      const r = num(args, 1, ctx, 0);
      const c = num(args, 2, ctx, 0);
      if (isError(r)) return r;
      if (isError(c)) return c;
      let row = Math.trunc(r);
      let col = Math.trunc(c);
      const node = args[0]!;
      const rows = node.t === "range" ? Math.abs(node.to.row - node.from.row) + 1 : m.length;
      const cols = node.t === "range" ? Math.abs(node.to.col - node.from.col) + 1 : m[0]?.length ?? 0;
      if (rows === 1 && col === 0) [row, col] = [1, row];
      if (row === 0) row = 1;
      if (col === 0) col = 1;
      if (row < 1 || col < 1 || row > rows || col > cols) return err("#REF!");
      return m[row - 1]?.[col - 1] ?? null;
    }
    case "MATCH": {
      const key = arg(args, 0, ctx);
      if (isError(key)) return key;
      const m = matrixArg(args, 1, ctx);
      if (isError(m)) return m;
      const type = num(args, 2, ctx, 1);
      if (isError(type)) return type;
      const line = m.length === 1 ? m[0]! : m.map((r) => r[0] ?? null);
      if (type === 0) {
        const i = line.findIndex((v) => v !== null && criterionEquals(v, key));
        return i < 0 ? err("#N/A") : i + 1;
      }
      let found = -1;
      for (let i = 0; i < line.length; i++) {
        const v = line[i]!;
        if (v === null || typeof v !== typeof key) continue;
        const k = compare(v, key);
        if (type > 0 ? k <= 0 : k >= 0) found = i;
        else break;
      }
      return found < 0 ? err("#N/A") : found + 1;
    }
    case "TODAY":
    case "NOW": {
      const now = ctx.now ? ctx.now() : (Date.now() - new Date().getTimezoneOffset() * 60_000) / 86_400_000 + 25569;
      return name === "TODAY" ? Math.floor(now) : now;
    }
    case "DATE": {
      const y = num(args, 0, ctx);
      const m = num(args, 1, ctx);
      const d = num(args, 2, ctx);
      if (isError(y)) return y;
      if (isError(m)) return m;
      if (isError(d)) return d;
      const year = y < 1900 ? y + 1900 : y;
      const s = dateSerial(Math.trunc(year), Math.trunc(m), Math.trunc(d));
      return s < 0 ? err("#NUM!") : s;
    }
    case "YEAR":
    case "MONTH":
    case "DAY": {
      const s = num(args, 0, ctx);
      if (isError(s)) return s;
      if (s < 0) return err("#NUM!");
      if (Math.floor(s) === 60 && s < 61) return name === "YEAR" ? 1900 : name === "MONTH" ? 2 : 29;
      const d = serialDate(Math.floor(s));
      return name === "YEAR" ? d.getUTCFullYear() : name === "MONTH" ? d.getUTCMonth() + 1 : d.getUTCDate();
    }
    default:
      return err("#NAME?");
  }
}

function scalarOr(v: Value): Scalar {
  return scalar(v);
}

/**
 * Evaluates a parsed formula to one value: a range result gives its top-left value (as without
 * array formulas), and an empty result is 0, as Excel shows =A1 for an empty A1.
 */
export function evaluate(node: Node, ctx: EvalContext): Scalar {
  const v = evalNode(node, ctx);
  const one = isMatrix(v) ? (node.t === "range" || node.t === "ref" ? scalar(v) : (v[0]?.[0] ?? null)) : v;
  return one ?? 0;
}

/** Whether a parsed formula calls a function this evaluator doesn't know. */
export function unknownFunctions(node: Node): string[] {
  const out = new Set<string>();
  const walk = (n: Node) => {
    if (n.t === "call") {
      if (!(FUNCTIONS as readonly string[]).includes(n.name)) out.add(n.name);
      n.args.forEach(walk);
    } else if (n.t === "neg" || n.t === "pct") walk(n.a);
    else if (n.t === "bin") {
      walk(n.a);
      walk(n.b);
    }
  };
  walk(node);
  return [...out];
}
