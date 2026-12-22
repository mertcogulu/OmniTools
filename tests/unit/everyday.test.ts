import { describe, expect, it } from "vitest";
import { balanceAfter, depositForGoal, downloadSeconds, fuelCost, monthsToGoal, payPeriods } from "@/tools/finance/everyday";

describe("savings goal", () => {
  it("without interest", () => {
    expect(monthsToGoal(1200, 0, 100, 0)).toBe(12);
    expect(monthsToGoal(1250, 0, 100, 0)).toBe(13);
    expect(monthsToGoal(100, 200, 0, 5)).toBe(0);
    expect(monthsToGoal(100, 0, 0, 0)).toBe(Infinity);
    expect(depositForGoal(1200, 0, 12, 0)).toBe(100);
  });

  it("with monthly compounding, consistent both ways", () => {
    const n = monthsToGoal(10_000, 1000, 200, 6);
    expect(balanceAfter(1000, 200, n, 6)).toBeGreaterThanOrEqual(10_000);
    expect(balanceAfter(1000, 200, n - 1, 6)).toBeLessThan(10_000);
    // Python: (10000 - 1000*1.005**36) * 0.005 / (1.005**36 - 1) = 223.797
    const d = depositForGoal(10_000, 1000, 36, 6);
    expect(d).toBeCloseTo(223.797, 3);
    expect(balanceAfter(1000, d, 36, 6)).toBeCloseTo(10_000, 6);
    // Interest alone can reach the goal.
    expect(monthsToGoal(2000, 1000, 0, 12)).toBe(70);
  });
});

describe("pay periods", () => {
  it("converts hourly pay", () => {
    const p = payPeriods(25, "hourly", 40, 5, 52);
    expect(p.yearly).toBe(52_000);
    expect(p.weekly).toBe(1000);
    expect(p.daily).toBe(200);
    expect(p.monthly).toBeCloseTo(4333.33, 2);
  });
  it("converts a yearly salary", () => {
    const p = payPeriods(60_000, "yearly", 37.5, 5, 48);
    expect(p.hourly).toBeCloseTo(33.333, 3);
    expect(p.monthly).toBe(5000);
  });
});

describe("fuel cost", () => {
  it("metric and imperial", () => {
    expect(fuelCost(500, 6.5, "l100km", 1.8)).toEqual({ fuel: 32.5, cost: 58.5 });
    expect(fuelCost(300, 15, "kmpl", 2).fuel).toBe(20);
    expect(fuelCost(300, 30, "mpgUs", 3.5)).toEqual({ fuel: 10, cost: 35 });
  });
});

describe("download time", () => {
  it("converts bytes to bits and applies overhead", () => {
    expect(downloadSeconds(1, "GB", 100, "Mbps", 0)).toBe(80);
    expect(downloadSeconds(1, "GiB", 100, "Mbps", 0)).toBeCloseTo(85.899, 3);
    expect(downloadSeconds(1, "GB", 100, "Mbps", 20)).toBe(100);
    expect(downloadSeconds(100, "MB", 10, "MBps", 0)).toBe(10);
    expect(downloadSeconds(1, "MB", 0, "Mbps", 0)).toBe(Infinity);
  });
});
