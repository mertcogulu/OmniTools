import { describe, expect, it } from "vitest";
import {
  divisorCount,
  euclidSteps,
  factorize,
  formatInteger,
  gcd,
  gcdAll,
  isPrime,
  lcmAll,
  nextPrime,
  parseInteger,
  parseIntegerList,
  previousPrime,
} from "@/tools/math/integers";
import { applyPercent, percentChange, percentDifference, percentOf, reversePercent, whatPercent } from "@/tools/math/percent";

const B = (s: string | number) => BigInt(s);

describe("integers", () => {
  it("parses whole numbers and lists", () => {
    expect(parseInteger(" 1 234 567 ")).toBe(B(1234567));
    expect(parseInteger("−42")).toBe(B(-42));
    expect(parseInteger("1_000")).toBe(B(1000));
    for (const bad of ["", "1.5", "1,5", "abc", "1e3", "9".repeat(1001)]) expect(parseInteger(bad), bad).toBeNull();
    expect(parseIntegerList("12, 18;24\n30 x")).toEqual({ numbers: [12, 18, 24, 30].map(B), bad: ["x"] });
  });

  it("computes GCD and LCM of many and huge numbers", () => {
    expect(gcd(B(48), B(-18))).toBe(B(6));
    expect(gcdAll([12, 18, 24].map(B))).toBe(B(6));
    expect(lcmAll([4, 6, 10].map(B))).toBe(B(60));
    expect(lcmAll([B(0), B(5)])).toBe(B(0));
    expect(gcdAll([B(0), B(0)])).toBe(B(0));
    const big = B("123456789012345678901234567890");
    expect(gcd(big * B(7), big * B(11))).toBe(big);
    expect(euclidSteps(B(48), B(18)).map((s) => [s.a, s.b, s.q, s.r].map(Number))).toEqual([
      [48, 18, 2, 12],
      [18, 12, 1, 6],
      [12, 6, 2, 0],
    ]);
  });

  it("tests primality exactly", () => {
    const primes = [2, 3, 5, 97, 7919, 1_000_000_007].map(B);
    for (const p of primes) expect(isPrime(p), String(p)).toBe(true);
    for (const c of [0, 1, 4, 561, 1105, 7917, 1_000_000_008].map(B)) expect(isPrime(c), String(c)).toBe(false);
    expect(isPrime(B("2305843009213693951"))).toBe(true); // 2^61 − 1
    expect(isPrime(B("3825123056546413051"))).toBe(false); // strong pseudoprime to bases 2..23
    expect(isPrime(B("318665857834031151167461"))).toBe(false); // strong pseudoprime to bases 2..37
    expect(isPrime(B("999999999999999999999743"))).toBe(true); // largest prime below 10^24
    expect(isPrime(B("999999999999999999999989"))).toBe(false);
  });

  it("factorizes, including semiprimes with large factors", () => {
    const show = (n: string) => factorize(B(n)).map(({ prime, exp }) => `${prime}^${exp}`).join(" ");
    expect(show("360")).toBe("2^3 3^2 5^1");
    expect(show("97")).toBe("97^1");
    expect(show("1000000016000000063")).toBe("1000000007^1 1000000009^1");
    expect(show("999999999999999999999988")).toBe("2^2 11^1 59^1 7309^1 4502293^1 11705867269^1");
    expect(divisorCount(factorize(B(360)))).toBe(B(24));
    const n = B("600851475143");
    expect(factorize(n).reduce((m, { prime, exp }) => m * prime ** BigInt(exp), B(1))).toBe(n);
  });

  it("finds neighbouring primes and formats", () => {
    expect(nextPrime(B(13))).toBe(B(17));
    expect(nextPrime(B(-5))).toBe(B(2));
    expect(previousPrime(B(13))).toBe(B(11));
    expect(previousPrime(B(2))).toBeNull();
    expect(formatInteger(B(1234567), "en")).toBe("1,234,567");
    expect(formatInteger(B(-1234567), "tr")).toBe("−1.234.567");
  });
});

describe("percentages", () => {
  it("computes the common questions", () => {
    expect(percentOf(15, 200)).toBe(30);
    expect(whatPercent(30, 200)).toBe(15);
    expect(whatPercent(1, 0)).toBeNaN();
    expect(applyPercent(200, -15)).toBe(170);
    expect(percentChange(80, 100)).toBe(25);
    expect(percentChange(-50, -25)).toBe(50);
    expect(percentChange(0, 5)).toBeNaN();
    expect(percentDifference(80, 100)).toBeCloseTo(22.2222222);
    expect(reversePercent(120, 20)).toBe(100);
  });
});
