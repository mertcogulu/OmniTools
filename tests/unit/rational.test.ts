import { describe, expect, it } from "vitest";
import { exactRoots, solveQuadratic, vertex } from "@/tools/math/quadratic";
import { add, decimalExpansion, div, fraction, fractionText, mixed, mul, parseFraction, simplifyRatio, solveProportion, sub } from "@/tools/math/rational";

const F = (s: string) => parseFraction(s)!;
const B = (n: number) => BigInt(n);

describe("fractions", () => {
  it("parses fractions, mixed numbers and decimals exactly", () => {
    expect(F("6/8")).toEqual({ n: B(3), d: B(4) });
    expect(F("-1 1/2")).toEqual({ n: B(-3), d: B(2) });
    expect(F("0.75")).toEqual({ n: B(3), d: B(4) });
    expect(F("0,1")).toEqual({ n: B(1), d: B(10) });
    expect(F("1.5/2")).toEqual({ n: B(3), d: B(4) });
    expect(F("−7")).toEqual({ n: B(-7), d: B(1) });
    for (const bad of ["", "1/0", "a/b", "1/2/3", "1 1/0", "."]) expect(parseFraction(bad), bad).toBeNull();
  });

  it("does exact arithmetic", () => {
    expect(fractionText(add(F("1/3"), F("1/6")))).toBe("1/2");
    expect(fractionText(sub(F("1/4"), F("3/4")))).toBe("−1/2");
    expect(fractionText(mul(F("2/3"), F("9/4")))).toBe("3/2");
    expect(fractionText(div(F("1/2"), F("1/4")))).toBe("2");
    // 0.1 + 0.2 is exactly 3/10 here (unlike floating point).
    expect(fractionText(add(F("0.1"), F("0.2")))).toBe("3/10");
    expect(() => div(F("1"), F("0"))).toThrow(RangeError);
    expect(mixed(F("-7/3"))).toEqual({ sign: "−", whole: B(2), n: B(1), d: B(3) });
  });

  it("finds repeating decimals", () => {
    expect(decimalExpansion(F("1/3"))).toMatchObject({ int: "0", fixed: "", repeat: "3" });
    expect(decimalExpansion(F("1/6"))).toMatchObject({ int: "0", fixed: "1", repeat: "6" });
    expect(decimalExpansion(F("22/7"))).toMatchObject({ int: "3", fixed: "", repeat: "142857" });
    expect(decimalExpansion(F("-5/4"))).toMatchObject({ sign: "−", int: "1", fixed: "25", repeat: "" });
    expect(decimalExpansion(fraction(B(1), B(97)), 20).truncated).toBe(true);
  });
});

describe("ratios", () => {
  it("simplifies and solves proportions", () => {
    expect(simplifyRatio(F("1.5"), F("2"))).toEqual([B(3), B(4)]);
    expect(simplifyRatio(F("12"), F("18"))).toEqual([B(2), B(3)]);
    expect(fractionText(solveProportion(F("3"), F("4"), F("9")))).toBe("12");
    expect(fractionText(solveProportion(F("16"), F("9"), F("1920")))).toBe("1080");
    expect(fractionText(solveProportion(F("3"), F("2"), F("1")))).toBe("2/3");
  });
});

describe("quadratic equations", () => {
  it("solves the main cases", () => {
    expect(solveQuadratic(1, -3, 2)).toMatchObject({ kind: "two", x1: 1, x2: 2, discriminant: 1 });
    expect(solveQuadratic(1, 2, 1)).toMatchObject({ kind: "double", x: -1 });
    expect(solveQuadratic(1, 0, 1)).toMatchObject({ kind: "complex", re: 0, im: 1 });
    expect(solveQuadratic(0, 2, -4)).toMatchObject({ kind: "linear", x: 2 });
    expect(solveQuadratic(0, 0, 1).kind).toBe("none");
    expect(solveQuadratic(0, 0, 0).kind).toBe("all");
    expect(vertex(1, -4, 3)).toEqual({ x: 2, y: -1 });
  });

  it("is accurate when b is much larger than a·c (naive formula loses the small root)", () => {
    const r = solveQuadratic(1, 1e8, 1);
    if (r.kind !== "two") throw new Error(r.kind);
    expect(r.x2).toBeCloseTo(-1e-8, 20);
    expect(Math.abs(r.x2 * r.x2 + 1e8 * r.x2 + 1)).toBeLessThan(1e-9);
  });

  it("gives exact surd forms for integer coefficients", () => {
    // 2x² + 3x − 1 = 0 → (−3 ± √17) / 4
    expect(exactRoots(2, 3, -1)).toEqual({ p: -3, q: 1, r: 17, s: 4 });
    // x² − 2x − 7 = 0 → D = 32 = 16·2 → (2 ± 4√2)/2 = 1 ± 2√2
    expect(exactRoots(1, -2, -7)).toEqual({ p: 1, q: 2, r: 2, s: 1 });
    // x² + 1 = 0 → ± i
    expect(exactRoots(1, 0, 1)).toEqual({ p: 0, q: 1, r: -1, s: 1 });
    expect(exactRoots(1.5, 2, 1)).toBeNull();
  });
});
