import { describe, expect, it } from "vitest";
import { MAX_WHEEL_ENTRIES, sliceAt, sliceColor, spin, spinTarget, wheelEntries, wheelLabel, withoutEntry } from "@/tools/random/wheel";

describe("Spin wheel picker", () => {
  it("reads entries one per line and limits them", () => {
    expect(wheelEntries(" Ali \n\nAyşe\r\nBob, Carol\n")).toEqual(["Ali", "Ayşe", "Bob, Carol"]);
    expect(wheelLabel("x".repeat(60))).toHaveLength(40);
    expect(wheelLabel("short")).toBe("short");
    expect(withoutEntry("A\n\n B \nC", 1)).toBe("A\n\nC");
    expect(withoutEntry("A\nB", 5)).toBe("A\nB");
    expect(wheelEntries(Array.from({ length: 150 }, (_, i) => `e${i}`).join("\n"))).toHaveLength(MAX_WHEEL_ENTRIES);
  });

  it("stops with the chosen slice under the pointer, always moving forward", () => {
    for (const n of [1, 2, 3, 7, 12, 100]) {
      let from = 0;
      for (let w = 0; w < n; w++) {
        for (const within of [0, 0.5, 1]) {
          const r = spinTarget(from, n, w, 5, within);
          expect(sliceAt(r, n), `n=${n} w=${w}`).toBe(w);
          expect(r - from).toBeGreaterThanOrEqual(5 * 360);
          expect(r - from).toBeLessThan(6 * 360);
          from = r;
        }
      }
    }
    expect(sliceAt(0, 4)).toBe(0);
    expect(sliceAt(-1, 4)).toBe(0);
    expect(sliceAt(1, 4)).toBe(3);
  });

  it("gives every entry the same chance (chi-square on 40,000 spins)", () => {
    const n = 8;
    const counts = new Array<number>(n).fill(0);
    let from = 0;
    for (let i = 0; i < 40_000; i++) {
      const s = spin(from, n);
      expect(sliceAt(s.rotation, n)).toBe(s.winner);
      counts[s.winner]!++;
      from = s.rotation % 360;
    }
    const expected = 40_000 / n;
    const chi = counts.reduce((sum, c) => sum + (c - expected) ** 2 / expected, 0);
    expect(chi).toBeLessThan(24.3); // p = 0.001, 7 degrees of freedom
  });

  it("never colours neighbouring slices alike", () => {
    for (let n = 2; n <= 40; n++) {
      for (let i = 0; i < n; i++) expect(sliceColor(i, n), `n=${n} i=${i}`).not.toBe(sliceColor((i + 1) % n, n));
    }
  });
});
