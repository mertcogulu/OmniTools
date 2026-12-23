import { describe, expect, it } from "vitest";
import { convertKitchen, inflation, niceAmount, parseIngredient, salesTax, scaleRecipe, settle, unitPrice } from "@/tools/finance/daily";

describe("sales tax and inflation", () => {
  it("adds and removes stacked rates", () => {
    expect(salesTax(100, [6.25, 2.5], 1, "add")).toEqual({ rate: 8.75, net: 100, tax: 8.75, gross: 108.75 });
    expect(salesTax(19.99, [7], 3, "add")).toMatchObject({ net: 59.97, tax: 4.2, gross: 64.17 });
    expect(salesTax(108.75, [8.75], 1, "remove")).toMatchObject({ net: 100, tax: 8.75 });
  });
  it("projects prices and purchasing power", () => {
    const rows = inflation(100, 3, 10);
    expect(rows).toHaveLength(11);
    expect(rows[10]!.price).toBeCloseTo(134.39, 2);
    expect(rows[10]!.power).toBeCloseTo(74.41, 2);
    expect(rows[0]).toEqual({ year: 0, price: 100, power: 100 });
  });
});

describe("trip settlement", () => {
  it("settles in as few payments as the greedy method gives", () => {
    const r = settle([120, 30, 0]);
    expect(r.total).toBe(150);
    expect(r.share).toEqual([50, 50, 50]);
    expect(r.payments).toEqual([
      { from: 2, to: 0, amount: 50 },
      { from: 1, to: 0, amount: 20 },
    ]);
  });
  it("splits cents fairly and supports weights", () => {
    const r = settle([100, 0, 0]);
    expect(r.share).toEqual([33.34, 33.33, 33.33]);
    expect(r.payments.reduce((s, p) => s + p.amount, 0)).toBeCloseTo(66.66);
    const w = settle([90, 0], [2, 1]);
    expect(w.share).toEqual([60, 30]);
    expect(w.payments).toEqual([{ from: 1, to: 0, amount: 30 }]);
    expect(settle([10, 10]).payments).toEqual([]);
  });
});

describe("unit prices", () => {
  it("normalises to a base unit", () => {
    expect(unitPrice(3, 1, "kg")).toBeCloseTo(0.003);
    expect(unitPrice(2, 500, "g")).toBeCloseTo(0.004);
    expect(unitPrice(5, 6, "piece", 2)).toBeCloseTo(5 / 12);
    expect(unitPrice(1, 0, "g")).toBeNull();
    expect(unitPrice(1, 1, "parsec")).toBeNull();
  });
});

describe("kitchen", () => {
  it("reads recipe amounts", () => {
    expect(parseIngredient("200 g flour")).toEqual({ amount: 200, rest: "g flour" });
    expect(parseIngredient("1 1/2 cups milk")).toEqual({ amount: 1.5, rest: "cups milk" });
    expect(parseIngredient("1½ tsp salt")).toEqual({ amount: 1.5, rest: "tsp salt" });
    expect(parseIngredient("½ lemon")).toEqual({ amount: 0.5, rest: "lemon" });
    expect(parseIngredient("2,5 dl cream")).toEqual({ amount: 2.5, rest: "dl cream" });
    expect(parseIngredient("2-3 eggs")).toEqual({ amount: 2, amountTo: 3, rest: "eggs" });
    expect(parseIngredient("Salt to taste")).toEqual({ amount: null, rest: "Salt to taste" });
  });
  it("scales recipes with kitchen-friendly amounts", () => {
    expect(niceAmount(1.25)).toBe("1¼");
    expect(niceAmount(0.333)).toBe("⅓");
    expect(niceAmount(2.4, ",")).toBe("2,4");
    expect(scaleRecipe("200 g flour\n1 1/2 cups milk\n2-3 eggs\n\nSalt to taste", 4, 6)).toEqual(["300 g flour", "2¼ cups milk", "3–4½ eggs", "", "Salt to taste"]);
  });
  it("converts kitchen units, using densities for cups ↔ grams", () => {
    expect(convertKitchen(1, "cup", "ml", "water")).toBeCloseTo(236.59, 2);
    expect(convertKitchen(1, "tbsp", "tsp", "water")).toBeCloseTo(3);
    expect(convertKitchen(1, "cup", "g", "flour")).toBeCloseTo(125.4, 1);
    expect(convertKitchen(100, "g", "cup", "sugar")).toBeCloseTo(0.497, 3);
    expect(convertKitchen(1, "lb", "kg", "water")).toBeCloseTo(0.4536, 4);
    expect(convertKitchen(1, "cup", "g", "unknown")).toBeNull();
    expect(convertKitchen(2, "lb", "g", "unknown")).toBeCloseTo(907.18, 2);
  });
});
