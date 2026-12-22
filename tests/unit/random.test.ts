import { describe, expect, it } from "vitest";
import {
  generatePassword,
  makeTeams,
  parseNames,
  passwordEntropy,
  pick,
  PASSWORD_SETS,
  randomBelow,
  randomIntegers,
  shuffled,
  strengthOf,
} from "@/tools/random/random";

describe("randomBelow", () => {
  it("stays in range, including above 2^32", () => {
    for (const n of [1, 2, 6, 1000, 2 ** 32, 2 ** 32 + 1, 2 ** 53]) {
      for (let i = 0; i < 200; i++) {
        const x = randomBelow(n);
        expect(Number.isInteger(x) && x >= 0 && x < n).toBe(true);
      }
    }
    expect(() => randomBelow(0)).toThrow();
    expect(() => randomBelow(2 ** 53 + 2)).toThrow();
  });

  it("is roughly uniform (chi-square on 6 buckets)", () => {
    const counts = new Array(6).fill(0);
    const draws = 60_000;
    for (let i = 0; i < draws; i++) counts[randomBelow(6)]++;
    const expected = draws / 6;
    const chi = counts.reduce((s, c) => s + (c - expected) ** 2 / expected, 0);
    // 5 degrees of freedom: p = 0.0001 at about 25.7.
    expect(chi).toBeLessThan(25.7);
  });

  it("shuffle keeps every item", () => {
    const a = Array.from({ length: 50 }, (_, i) => i);
    expect(shuffled(a).sort((x, y) => x - y)).toEqual(a);
  });
});

describe("randomIntegers", () => {
  it("validates input", () => {
    expect(randomIntegers({ min: 5, max: 1, count: 1, unique: false, sort: false })).toEqual({ error: "bad_range" });
    expect(randomIntegers({ min: 1.5, max: 2, count: 1, unique: false, sort: false })).toEqual({ error: "bad_number" });
    expect(randomIntegers({ min: 1, max: 3, count: 4, unique: true, sort: false })).toEqual({ error: "too_many_unique" });
    expect(randomIntegers({ min: -(2 ** 53 - 1), max: 2 ** 53 - 1, count: 1, unique: false, sort: false })).toEqual({ error: "range_too_large" });
  });

  it("makes unique, sorted numbers in range, dense and sparse", () => {
    for (const [min, max, count] of [
      [1, 10, 10],
      [1, 10, 7],
      [-1000, 1_000_000, 500],
    ]) {
      const r = randomIntegers({ min, max, count, unique: true, sort: true });
      if (!("numbers" in r)) throw new Error("expected numbers");
      expect(r.numbers).toHaveLength(count);
      expect(new Set(r.numbers).size).toBe(count);
      expect(r.numbers.every((x) => x >= min && x <= max)).toBe(true);
      expect(r.numbers).toEqual([...r.numbers].sort((a, b) => a - b));
    }
    const same = randomIntegers({ min: 7, max: 7, count: 3, unique: false, sort: false });
    expect(same).toEqual({ numbers: [7, 7, 7] });
  });
});

describe("names and teams", () => {
  it("parses names by line or by comma", () => {
    expect(parseNames(" Ada \n\nGrace\r\nLinus\n")).toEqual(["Ada", "Grace", "Linus"]);
    expect(parseNames("Ada, Grace ,Linus")).toEqual(["Ada", "Grace", "Linus"]);
    expect(parseNames("Smith, John\nDoe, Jane")).toEqual(["Smith, John", "Doe, Jane"]);
  });

  it("picks distinct entries", () => {
    const names = ["a", "b", "c", "d"];
    const p = pick(names, 3);
    expect(new Set(p).size).toBe(3);
    expect(pick(names, 10)).toHaveLength(4);
  });

  it("makes balanced teams by count or by size", () => {
    const names = Array.from({ length: 10 }, (_, i) => `p${i}`);
    const byCount = makeTeams(names, "teams", 3);
    expect(byCount).toHaveLength(3);
    expect(byCount.map((t) => t.length).sort()).toEqual([3, 3, 4]);
    expect(byCount.flat().sort()).toEqual([...names].sort());
    const bySize = makeTeams(names, "size", 4);
    expect(bySize).toHaveLength(3);
    expect(Math.max(...bySize.map((t) => t.length))).toBeLessThanOrEqual(4);
    expect(makeTeams(names, "teams", 20)).toHaveLength(10);
    expect(makeTeams([], "teams", 2)).toEqual([]);
  });
});

describe("passwords", () => {
  it("has the length and a character from every chosen set", () => {
    for (let i = 0; i < 200; i++) {
      const p = generatePassword({ length: 8, sets: ["lower", "upper", "digits", "symbols"], excludeAmbiguous: false });
      expect([...p]).toHaveLength(8);
      for (const set of Object.values(PASSWORD_SETS)) expect([...p].some((ch) => set.includes(ch))).toBe(true);
    }
  });

  it("respects sets and the ambiguous filter", () => {
    for (let i = 0; i < 100; i++) {
      expect(generatePassword({ length: 30, sets: ["digits"], excludeAmbiguous: true })).toMatch(/^[2-9]{30}$/);
      expect(generatePassword({ length: 40, sets: ["lower", "upper"], excludeAmbiguous: true })).not.toMatch(/[Il1O0o]/);
    }
    expect(generatePassword({ length: 10, sets: [], excludeAmbiguous: false })).toBe("");
    expect(generatePassword({ length: 2, sets: ["lower", "upper", "digits"], excludeAmbiguous: false })).toHaveLength(2);
  });

  it("estimates entropy and strength", () => {
    expect(passwordEntropy({ length: 16, sets: ["lower", "upper", "digits"], excludeAmbiguous: false })).toBeCloseTo(16 * Math.log2(62));
    expect(strengthOf(39)).toBe("weak");
    expect(strengthOf(59)).toBe("fair");
    expect(strengthOf(79)).toBe("strong");
    expect(strengthOf(95)).toBe("veryStrong");
  });
});

import { diceRange, flipCoins, flipStats, rollDice } from "@/tools/random/random";

describe("dice and coins", () => {
  it("rolls fair dice within range", () => {
    const counts = new Array(7).fill(0);
    for (let i = 0; i < 600; i++) for (const v of rollDice(100, 6)) counts[v]++;
    expect(counts[0]).toBe(0);
    // 60,000 rolls: each face expected 10,000; chi-square with 5 d.f. stays far below 30 for a fair die.
    const chi = counts.slice(1).reduce((s, c) => s + (c - 10_000) ** 2 / 10_000, 0);
    expect(chi).toBeLessThan(30);
    expect(rollDice(3, 20).every((v) => v >= 1 && v <= 20)).toBe(true);
    expect(() => rollDice(0, 6)).toThrow(RangeError);
    expect(() => rollDice(101, 6)).toThrow(RangeError);
    expect(() => rollDice(1, 1)).toThrow(RangeError);
    expect(diceRange(2, 6, 3)).toEqual({ min: 5, max: 15, mean: 10 });
  });

  it("flips fair coins and counts streaks", () => {
    const r = flipCoins(10_000);
    expect(r.heads + r.tails).toBe(10_000);
    // Within 5 standard deviations (σ = 50) of 5,000.
    expect(Math.abs(r.heads - 5000)).toBeLessThan(250);
    expect(flipStats([true, true, false, true, true, true, false, false])).toEqual({ heads: 5, tails: 3, longestHeads: 3, longestTails: 2 });
    expect(() => flipCoins(10_001)).toThrow(RangeError);
  });
});
