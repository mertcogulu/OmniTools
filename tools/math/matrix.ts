/** Exact matrix arithmetic with fractions: sum, product, transpose, determinant, inverse, rank, RREF and powers (unit-tested). */
import { add, div, fraction, fractionText, mul, parseFraction, sub, toNumber, type Fraction } from "./rational";

export type Matrix = Fraction[][];
export const MAX_SIZE = 10;

const ZERO = fraction(BigInt(0), BigInt(1));
const ONE = fraction(BigInt(1), BigInt(1));
const isZero = (f: Fraction) => f.n === BigInt(0);

export type ParseError = { error: "empty" } | { error: "bad_entry"; row: number; col: number; text: string } | { error: "ragged"; row: number } | { error: "too_big" };

/** Rows on separate lines; entries separated by spaces, tabs or ", ". Entries: 2, -1.5, 0,5, 3/4. */
export function parseMatrix(text: string): Matrix | ParseError {
  const lines = text
    .split(/\r?\n|;/)
    .map((l) => l.trim().replace(/^\[|\]$/g, "").trim())
    .filter(Boolean);
  if (!lines.length) return { error: "empty" };
  const rows: Matrix = [];
  for (let r = 0; r < lines.length; r++) {
    const cells = lines[r]!.replace(/,\s+/g, " ").split(/[\s|]+/).filter(Boolean);
    const row: Fraction[] = [];
    for (let c = 0; c < cells.length; c++) {
      const f = parseFraction(cells[c]!);
      if (!f) return { error: "bad_entry", row: r + 1, col: c + 1, text: cells[c]! };
      row.push(f);
    }
    if (rows.length && row.length !== rows[0]!.length) return { error: "ragged", row: r + 1 };
    rows.push(row);
  }
  if (rows.length > MAX_SIZE || rows[0]!.length > MAX_SIZE) return { error: "too_big" };
  return rows;
}

export const isMatrix = (m: Matrix | ParseError): m is Matrix => Array.isArray(m);
export const dims = (m: Matrix) => [m.length, m[0]?.length ?? 0] as const;
const clone = (m: Matrix) => m.map((r) => [...r]);
export const identity = (n: number): Matrix => Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? ONE : ZERO)));

export type OpError = "size_mismatch" | "not_square" | "singular" | "bad_power";
export type OpResult = { ok: true; matrix: Matrix } | { ok: true; scalar: Fraction } | { ok: false; error: OpError };

export function addM(a: Matrix, b: Matrix, minus = false): OpResult {
  const [r, c] = dims(a);
  const [r2, c2] = dims(b);
  if (r !== r2 || c !== c2) return { ok: false, error: "size_mismatch" };
  return { ok: true, matrix: a.map((row, i) => row.map((x, j) => (minus ? sub : add)(x, b[i]![j]!))) };
}

export function mulM(a: Matrix, b: Matrix): OpResult {
  const [r, c] = dims(a);
  const [r2, c2] = dims(b);
  if (c !== r2) return { ok: false, error: "size_mismatch" };
  const out: Matrix = [];
  for (let i = 0; i < r; i++) {
    const row: Fraction[] = [];
    for (let j = 0; j < c2; j++) {
      let s = ZERO;
      for (let k = 0; k < c; k++) s = add(s, mul(a[i]![k]!, b[k]![j]!));
      row.push(s);
    }
    out.push(row);
  }
  return { ok: true, matrix: out };
}

export const scale = (a: Matrix, k: Fraction): Matrix => a.map((row) => row.map((x) => mul(x, k)));
export const transpose = (a: Matrix): Matrix => (a[0] ?? []).map((_, j) => a.map((row) => row[j]!));

/** Reduced row echelon form, with the rank and the determinant factor from row operations. */
export function rref(a: Matrix): { matrix: Matrix; rank: number; det: Fraction } {
  const m = clone(a);
  const [rows, cols] = dims(m);
  let det = ONE;
  let r = 0;
  for (let c = 0; c < cols && r < rows; c++) {
    let p = r;
    while (p < rows && isZero(m[p]![c]!)) p++;
    if (p === rows) {
      det = ZERO;
      continue;
    }
    if (p !== r) {
      [m[p], m[r]] = [m[r]!, m[p]!];
      det = sub(ZERO, det);
    }
    const pivot = m[r]![c]!;
    det = mul(det, pivot);
    m[r] = m[r]!.map((x) => div(x, pivot));
    for (let i = 0; i < rows; i++) {
      if (i === r || isZero(m[i]![c]!)) continue;
      const f = m[i]![c]!;
      m[i] = m[i]!.map((x, j) => sub(x, mul(f, m[r]![j]!)));
    }
    r++;
  }
  return { matrix: m, rank: r, det: r === rows ? det : ZERO };
}

export function determinant(a: Matrix): OpResult {
  const [r, c] = dims(a);
  if (r !== c) return { ok: false, error: "not_square" };
  return { ok: true, scalar: rref(a).det };
}

export function inverse(a: Matrix): OpResult {
  const [n, c] = dims(a);
  if (n !== c) return { ok: false, error: "not_square" };
  const aug = a.map((row, i) => [...row, ...identity(n)[i]!]);
  const { matrix, rank } = rref(aug);
  if (rank < n || matrix.slice(0, n).some((row, i) => !(row[i]!.n === BigInt(1) && row[i]!.d === BigInt(1)))) return { ok: false, error: "singular" };
  return { ok: true, matrix: matrix.map((row) => row.slice(n)) };
}

export function power(a: Matrix, k: number): OpResult {
  const [n, c] = dims(a);
  if (n !== c) return { ok: false, error: "not_square" };
  if (!Number.isInteger(k) || Math.abs(k) > 50) return { ok: false, error: "bad_power" };
  let base = a;
  if (k < 0) {
    const inv = inverse(a);
    if (!inv.ok || !("matrix" in inv)) return inv;
    base = inv.matrix;
  }
  let result = identity(n);
  for (let e = Math.abs(k); e > 0; e >>= 1) {
    if (e & 1) result = (mulM(result, base) as { matrix: Matrix }).matrix;
    base = (mulM(base, base) as { matrix: Matrix }).matrix;
  }
  return { ok: true, matrix: result };
}

export function trace(a: Matrix): OpResult {
  const [n, c] = dims(a);
  if (n !== c) return { ok: false, error: "not_square" };
  return { ok: true, scalar: a.reduce((s, row, i) => add(s, row[i]!), ZERO) };
}

export function cellText(f: Fraction, mode: "fraction" | "decimal", digits = 6): string {
  if (mode === "fraction") return fractionText(f);
  const x = toNumber(f);
  return (Object.is(Number(x.toFixed(digits)), -0) ? 0 : Number(x.toFixed(digits))).toString().replace(/^-/, "−");
}

/** Plain text with aligned columns, one row per line. */
export function matrixText(m: Matrix, mode: "fraction" | "decimal"): string {
  const cells = m.map((row) => row.map((x) => cellText(x, mode)));
  const w = (cells[0] ?? []).map((_, j) => Math.max(...cells.map((r) => r[j]!.length)));
  return cells.map((r) => r.map((x, j) => x.padStart(w[j]!)).join("  ")).join("\n");
}
