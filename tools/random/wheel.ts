/**
 * Spin wheel picker (unit-tested). The winner is drawn first with randomBelow
 * (crypto.getRandomValues, rejection sampling), so every entry has exactly the
 * same chance; the animation then only shows where that draw lands. The point
 * inside the winning slice is random too, so the stop position reveals nothing.
 *
 * Geometry: slice i covers [i, i + 1) × 360 / n degrees clockwise from the top.
 * The wheel is turned clockwise by `rotation` degrees; the pointer sits at the top.
 */
import { randomBelow } from "./random";

export const MAX_WHEEL_ENTRIES = 100;
export const MAX_LABEL = 40;

/** Entries from text: one per line, trimmed, blanks dropped, at most MAX_WHEEL_ENTRIES. */
export function wheelEntries(text: string): string[] {
  return text
    .split(/\r\n|\r|\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, MAX_WHEEL_ENTRIES);
}

/** Text as drawn on a slice: long entries are shortened with an ellipsis. */
export const wheelLabel = (entry: string, max = MAX_LABEL) => (entry.length > max ? `${entry.slice(0, max - 1)}…` : entry);

/** The text without the entry at `index` (counting non-blank lines), other lines kept as typed. */
export function withoutEntry(text: string, index: number): string {
  const lines = text.split(/\r\n|\r|\n/);
  let k = -1;
  const at = lines.findIndex((l) => l.trim() && ++k === index);
  return at < 0 ? text : [...lines.slice(0, at), ...lines.slice(at + 1)].join("\n");
}

/** The slice under the pointer for a wheel turned by `rotation` degrees. */
export function sliceAt(rotation: number, n: number): number {
  const a = (((-rotation % 360) + 360) % 360) / (360 / n);
  return Math.min(n - 1, Math.floor(a));
}

/**
 * The rotation that ends a spin with `winner` under the pointer: at least
 * `turns` full turns past `from`, stopping between 10% and 90% of the slice.
 */
export function spinTarget(from: number, n: number, winner: number, turns: number, within: number): number {
  const slice = 360 / n;
  const pointAt = (winner + 0.1 + 0.8 * within) * slice; // wheel angle that should be at the top
  const want = (((360 - pointAt) % 360) + 360) % 360; // rotation (mod 360) that puts it there
  const base = from + turns * 360;
  const now = ((base % 360) + 360) % 360;
  return base + ((want - now + 360) % 360);
}

/** One fair spin: the winner and the rotation that shows it. */
export function spin(from: number, n: number): { winner: number; rotation: number } {
  if (!Number.isInteger(n) || n < 1) throw new RangeError(`spin: ${n}`);
  const winner = randomBelow(n);
  const within = randomBelow(1000) / 1000;
  return { winner, rotation: spinTarget(from, n, winner, 5 + randomBelow(3), within) };
}

/** Light slice colours that dark text reads on (contrast ≥ 7:1 with #0f172a). */
export const WHEEL_COLORS = ["#fde68a", "#a7f3d0", "#bfdbfe", "#fecaca", "#ddd6fe", "#fed7aa", "#99f6e4", "#fbcfe8"];

/** Colour of slice i; the last slice never repeats the first one's colour. */
export function sliceColor(i: number, n: number): string {
  const k = WHEEL_COLORS.length;
  if (n > 1 && i === n - 1 && i % k === 0) return WHEEL_COLORS[(i + 2) % k]!;
  return WHEEL_COLORS[i % k]!;
}
