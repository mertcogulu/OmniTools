/**
 * Byte-by-byte comparison of two files, fed chunk by chunk so files of any
 * size can be compared without holding them in memory. Differences over the
 * common length are counted and grouped into ranges of consecutive differing
 * bytes; a size difference is reported separately.
 */
export interface DiffRange {
  /** Offset of the first differing byte. */
  start: number;
  length: number;
}

export interface CompareState {
  /** Bytes compared so far (both files). */
  compared: number;
  differing: number;
  /** The first `maxRanges` ranges; `rangeCount` counts all of them. */
  ranges: DiffRange[];
  rangeCount: number;
  /** End offset (exclusive) of the range still open at the last chunk boundary. */
  openEnd: number;
}

export const MAX_RANGES = 200;

export function newCompareState(): CompareState {
  return { compared: 0, differing: 0, ranges: [], rangeCount: 0, openEnd: -1 };
}

/** Compare two equal-length chunks starting at `state.compared`. */
export function compareChunk(state: CompareState, a: Uint8Array, b: Uint8Array, maxRanges = MAX_RANGES): void {
  const n = Math.min(a.length, b.length);
  const base = state.compared;
  let i = 0;
  while (i < n) {
    // Fast path: skip equal bytes.
    while (i < n && a[i] === b[i]) i++;
    if (i >= n) break;
    const start = i;
    while (i < n && a[i] !== b[i]) i++;
    const at = base + start;
    const len = i - start;
    state.differing += len;
    if (at === state.openEnd) {
      // Continues a range across the chunk boundary.
      if (state.ranges.length && state.ranges.length <= maxRanges) {
        const last = state.ranges[state.ranges.length - 1]!;
        if (last.start + last.length === at) last.length += len;
      }
    } else {
      state.rangeCount++;
      if (state.ranges.length < maxRanges) state.ranges.push({ start: at, length: len });
    }
    state.openEnd = at + len;
  }
  state.compared = base + n;
}

export interface CompareResult {
  identical: boolean;
  sizeA: number;
  sizeB: number;
  /** Bytes compared: the shorter file's size. */
  common: number;
  differing: number;
  ranges: DiffRange[];
  rangeCount: number;
  /** First differing offset, including where one file ends early; null if identical. */
  firstDifference: number | null;
}

export function finishCompare(state: CompareState, sizeA: number, sizeB: number): CompareResult {
  const common = Math.min(sizeA, sizeB);
  const first = state.ranges[0]?.start ?? (sizeA !== sizeB ? common : null);
  return {
    identical: sizeA === sizeB && state.differing === 0,
    sizeA,
    sizeB,
    common,
    differing: state.differing,
    ranges: state.ranges,
    rangeCount: state.rangeCount,
    firstDifference: first,
  };
}

/** Compare two whole buffers (tests and small inputs). */
export function compareBytes(a: Uint8Array, b: Uint8Array, maxRanges = MAX_RANGES): CompareResult {
  const state = newCompareState();
  const n = Math.min(a.length, b.length);
  compareChunk(state, a.subarray(0, n), b.subarray(0, n), maxRanges);
  return finishCompare(state, a.length, b.length);
}

export interface HexRow {
  offset: number;
  a: (number | null)[];
  b: (number | null)[];
}

/**
 * Rows of 16 bytes from both files around `offset`; `startOffset` is the
 * first row's offset. Bytes past a file's end are null.
 */
export function hexRows(a: Uint8Array, b: Uint8Array, startOffset: number, width = 16): HexRow[] {
  const rows: HexRow[] = [];
  const n = Math.max(a.length, b.length);
  for (let r = 0; r < n; r += width) {
    const row: HexRow = { offset: startOffset + r, a: [], b: [] };
    for (let i = r; i < r + width; i++) {
      row.a.push(i < a.length ? a[i]! : null);
      row.b.push(i < b.length ? b[i]! : null);
    }
    rows.push(row);
  }
  return rows;
}

/** Start of the context window shown around a difference: a row before it. */
export const contextStart = (offset: number, width = 16) => Math.max(0, Math.floor(offset / width) * width - width);

export const hex2 = (n: number) => n.toString(16).padStart(2, "0");
export const hexOffset = (n: number) => n.toString(16).padStart(8, "0");

/** A CSV list of difference ranges (offsets in decimal and hex). */
export function rangesCsv(ranges: DiffRange[]): string {
  const lines = ["start,start_hex,length"];
  for (const r of ranges) lines.push(`${r.start},0x${r.start.toString(16)},${r.length}`);
  return lines.join("\n") + "\n";
}
