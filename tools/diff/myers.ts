/**
 * Myers' O(ND) difference algorithm in linear space (divide and conquer on
 * the "middle snake"), following E. Myers, "An O(ND) Difference Algorithm and
 * Its Variations" (1986), section 4b. Works on integer token ids.
 */
export type OpKind = "equal" | "delete" | "insert";
export interface Op {
  kind: OpKind;
  /** Index range in a (equal/delete) or b (insert). */
  aStart: number;
  aEnd: number;
  bStart: number;
  bEnd: number;
}

type Point = [number, number];

function midpoint(a: Int32Array, b: Int32Array, left: number, top: number, right: number, bottom: number): [Point, Point] | null {
  const width = right - left;
  const height = bottom - top;
  const size = width + height;
  if (size === 0) return null;
  const max = Math.ceil(size / 2);
  const off = max + 1;
  const vf = new Int32Array(2 * max + 3);
  const vb = new Int32Array(2 * max + 3);
  vf[off + 1] = left;
  vb[off + 1] = bottom;
  const delta = width - height;
  const odd = (delta & 1) !== 0;
  for (let d = 0; d <= max; d++) {
    // Forward.
    for (let k = d; k >= -d; k -= 2) {
      const c = k - delta;
      let px: number;
      let x: number;
      if (k === -d || (k !== d && vf[off + k - 1] < vf[off + k + 1])) {
        px = x = vf[off + k + 1];
      } else {
        px = vf[off + k - 1];
        x = px + 1;
      }
      let y = top + (x - left) - k;
      const py = d === 0 || x !== px ? y : y - 1;
      while (x < right && y < bottom && a[x] === b[y]) {
        x++;
        y++;
      }
      vf[off + k] = x;
      if (odd && c >= -(d - 1) && c <= d - 1 && y >= vb[off + c]) return [[px, py], [x, y]];
    }
    // Backward.
    for (let c = d; c >= -d; c -= 2) {
      const k = c + delta;
      let py: number;
      let y: number;
      if (c === -d || (c !== d && vb[off + c - 1] > vb[off + c + 1])) {
        py = y = vb[off + c + 1];
      } else {
        py = vb[off + c - 1];
        y = py - 1;
      }
      let x = left + (y - top) + k;
      const px = d === 0 || y !== py ? x : x + 1;
      while (x > left && y > top && a[x - 1] === b[y - 1]) {
        x--;
        y--;
      }
      vb[off + c] = y;
      if (!odd && k >= -d && k <= d && x <= vf[off + k]) return [[x, y], [px, py]];
    }
  }
  return null;
}

function findPath(a: Int32Array, b: Int32Array, left: number, top: number, right: number, bottom: number): Point[] | null {
  // Each split halves the edit distance, so recursion depth stays near log2(D).
  const snake = midpoint(a, b, left, top, right, bottom);
  if (!snake) return null;
  const [start, finish] = snake;
  const head = findPath(a, b, left, top, start[0], start[1]) ?? [start];
  const tail = findPath(a, b, finish[0], finish[1], right, bottom) ?? [finish];
  return head.concat(tail);
}

/** Edit script turning a into b, as runs of equal/delete/insert. */
export function myers(a: Int32Array, b: Int32Array): Op[] {
  const ops: Op[] = [];
  const push = (kind: OpKind, x: number, y: number) => {
    const last = ops[ops.length - 1];
    if (last && last.kind === kind) {
      if (kind !== "insert") last.aEnd = x + 1;
      if (kind !== "delete") last.bEnd = y + 1;
      return;
    }
    ops.push({ kind, aStart: x, aEnd: kind === "insert" ? x : x + 1, bStart: y, bEnd: kind === "delete" ? y : y + 1 });
  };
  // Common prefix and suffix need no search.
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  for (let i = 0; i < pre; i++) push("equal", i, i);

  const path = findPath(a, b, pre, pre, a.length - suf, b.length - suf) ?? [];
  const walkDiagonal = (x: number, y: number, x2: number, y2: number): Point => {
    while (x < x2 && y < y2 && a[x] === b[y]) {
      push("equal", x, y);
      x++;
      y++;
    }
    return [x, y];
  };
  for (let i = 0; i + 1 < path.length; i++) {
    let [x1, y1] = path[i];
    const [x2, y2] = path[i + 1];
    [x1, y1] = walkDiagonal(x1, y1, x2, y2);
    const dx = x2 - x1;
    const dy = y2 - y1;
    if (dx < dy) {
      push("insert", x1, y1);
      y1++;
    } else if (dx > dy) {
      push("delete", x1, y1);
      x1++;
    }
    walkDiagonal(x1, y1, x2, y2);
  }
  // A one-sided middle (only inserts or only deletes) yields no path.
  if (!path.length) {
    for (let x = pre; x < a.length - suf; x++) push("delete", x, pre);
    for (let y = pre; y < b.length - suf; y++) push("insert", a.length - suf, y);
  }
  for (let i = 0; i < suf; i++) push("equal", a.length - suf + i, b.length - suf + i);
  return ops;
}
