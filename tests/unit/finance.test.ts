import { describe, expect, it } from "vitest";
import { amortization, compound, discount, formatMoney, monthlyPayment, roundCents, splitBill, tip, vat } from "@/tools/finance/finance";

describe("finance", () => {
  it("rounds cents half away from zero", () => {
    expect(roundCents(1.005)).toBe(1.01);
    expect(roundCents(-1.005)).toBe(-1.01);
    expect(roundCents(2.344)).toBe(2.34);
    expect(formatMoney(1234.5, "tr")).toBe("1.234,50");
    expect(formatMoney(NaN, "en")).toBe("—");
  });

  it("discounts, including a second discount", () => {
    expect(discount(200, 25)).toEqual({ final: 150, saved: 50, effectivePercent: 25 });
    const two = discount(100, 20, 10);
    expect(two.final).toBeCloseTo(72);
    expect(two.effectivePercent).toBeCloseTo(28);
  });

  it("adds and removes VAT", () => {
    expect(vat(100, 20, "add")).toEqual({ net: 100, tax: 20, gross: 120 });
    const r = vat(120, 20, "remove");
    expect(r.net).toBeCloseTo(100);
    expect(r.tax).toBeCloseTo(20);
  });

  it("tips and rounds up per person", () => {
    const t = tip(84.6, 15, 3, false);
    expect(t.total).toBeCloseTo(97.29);
    expect(t.perPerson).toBeCloseTo(32.43);
    const up = tip(84.6, 15, 3, true);
    expect(up.perPerson).toBe(33);
    expect(up.total).toBe(99);
    expect(up.effectivePercent).toBeCloseTo(17.02, 2);
  });

  it("splits a bill to the exact cent", () => {
    expect(splitBill(100, 3)).toEqual([33.34, 33.33, 33.33]);
    expect(splitBill(10, 4)).toEqual([2.5, 2.5, 2.5, 2.5]);
    expect(splitBill(0.05, 3)).toEqual([0.02, 0.02, 0.01]);
    const shares = splitBill(1234.57, 7);
    expect(Math.round(shares.reduce((a, b) => a + b, 0) * 100)).toBe(123457);
  });

  it("computes loan payments and schedules", () => {
    // 200,000 at 6% over 30 years: a standard textbook value.
    expect(monthlyPayment(200_000, 6, 360)).toBeCloseTo(1199.1, 1);
    expect(monthlyPayment(12_000, 0, 12)).toBe(1000);
    const rows = amortization(10_000, 5, 24);
    expect(rows).toHaveLength(24);
    expect(rows.at(-1)!.balance).toBe(0);
    expect(rows.reduce((s, r) => s + r.principal, 0)).toBeCloseTo(10_000, 6);
    expect(rows[0].interest).toBeCloseTo(41.67, 2);
  });

  it("compounds with contributions", () => {
    // 1,000 at 5% compounded yearly for 10 years, no contributions.
    expect(compound(1000, 5, 10, 1, 0).at(-1)!.balance).toBeCloseTo(1628.89, 2);
    // Monthly compounding.
    expect(compound(1000, 5, 10, 12, 0).at(-1)!.balance).toBeCloseTo(1647.01, 2);
    // 100 a month at 0% for 2 years.
    const flat = compound(0, 0, 2, 12, 100);
    expect(flat.map((r) => r.balance)).toEqual([1200, 2400]);
    // Future value of an ordinary annuity: 100/month, 6% monthly, 10 years ≈ 16,387.93.
    expect(compound(0, 6, 10, 12, 100).at(-1)!.balance).toBeCloseTo(16387.93, 2);
    // Partial years end with the last month.
    expect(compound(1000, 0, 1.5, 12, 0).map((r) => r.year)).toEqual([1, 1.5]);
  });
});
