import { describe as group, expect, it } from "vitest";
import { combinations, combinationsWithRepetition, permutations, permutationsWithRepetition, scientific } from "@/tools/math/combinatorics";
import { describe, parseNumberList, quantile, sum } from "@/tools/math/stats";

group("number lists", () => {
  it("parses by locale", () => {
    expect(parseNumberList("1, 2; 3\n4\t5", "en").values).toEqual([1, 2, 3, 4, 5]);
    expect(parseNumberList("1,5 2,25; -3", "tr").values).toEqual([1.5, 2.25, -3]);
    expect(parseNumberList("1, 2, 3", "ru").values).toEqual([1, 2, 3]);
    const r = parseNumberList("1 two 3 x", "en");
    expect(r.values).toEqual([1, 3]);
    expect(r.bad).toEqual(["two", "x"]);
  });
});

group("descriptive statistics", () => {
  it("matches Python's statistics module", () => {
    // Python: statistics.mean/median/pstdev/stdev, numpy percentile (linear) for quartiles.
    const s = describe([2, 4, 4, 4, 5, 5, 7, 9]);
    expect(s.mean).toBe(5);
    expect(s.median).toBe(4.5);
    expect(s.populationSD).toBe(2);
    expect(s.sampleSD).toBeCloseTo(2.138089935299395, 12);
    expect(s.modes).toEqual([4]);
    expect(s.modeCount).toBe(3);
    expect([s.q1, s.q3, s.iqr]).toEqual([4, 5.5, 1.5]);
    expect(s.range).toBe(7);
    expect(s.standardError).toBeCloseTo(0.7559289460184544, 12);
    expect(s.geometricMean).toBeCloseTo(4.603215596046737, 12);
  });

  it("handles single values, ties and no mode", () => {
    const one = describe([42]);
    expect([one.mean, one.median, one.populationSD]).toEqual([42, 42, 0]);
    expect(Number.isNaN(one.sampleSD)).toBe(true);
    expect(describe([1, 2, 3]).modes).toEqual([]);
    expect(describe([1, 1, 2, 2, 3]).modes).toEqual([1, 2]);
    expect(Number.isNaN(describe([-1, 2]).geometricMean)).toBe(true);
  });

  it("stays accurate with a large offset (naive formulas fail here)", () => {
    const base = 1e9;
    const s = describe([base + 4, base + 7, base + 13, base + 16]);
    expect(s.mean).toBe(base + 10);
    expect(s.sampleVariance).toBe(30);
    expect(sum([1e16, 1, -1e16])).toBe(1);
    expect(quantile([1, 2, 3, 4], 0.25)).toBe(1.75);
  });
});

group("combinatorics", () => {
  it("counts exactly", () => {
    expect(combinations(49, 6)).toBe(BigInt(13_983_816));
    expect(combinations(5, 0)).toBe(BigInt(1));
    expect(combinations(5, 6)).toBe(BigInt(0));
    expect(permutations(10, 3)).toBe(BigInt(720));
    expect(permutationsWithRepetition(10, 4)).toBe(BigInt(10_000));
    expect(combinationsWithRepetition(3, 2)).toBe(BigInt(6));
    // Python: math.comb(1000, 500) has 300 digits and starts 27028824094543656951...
    const big = combinations(1000, 500).toString();
    expect(big.length).toBe(300);
    expect(big.startsWith("27028824094543656951")).toBe(true);
    expect(scientific(combinations(1000, 500))).toEqual({ mantissa: "2.702", exponent: 299 });
    expect(scientific(BigInt(13_983_816))).toBeNull();
  });
});
