import { describe, expect, it } from "vitest";
import { CalcError, clean, displayNumber, evaluate, type CalcOptions } from "@/tools/math/calc";
import { chartSvg, niceTicks, pivot, pivotRows } from "@/tools/data/pivot";

const D: CalcOptions = { angle: "deg", decimalComma: false, ans: 0 };
const ev = (s: string, o: Partial<CalcOptions> = {}) => clean(evaluate(s, { ...D, ...o }));
const err = (s: string, o: Partial<CalcOptions> = {}) => {
  try {
    evaluate(s, { ...D, ...o });
  } catch (e) {
    return (e as CalcError).code;
  }
  return "none";
};

describe("scientific calculator", () => {
  it("follows precedence, associativity and unary minus", () => {
    expect(ev("1 + 2 × 3")).toBe(7);
    expect(ev("2^3^2")).toBe(512);
    expect(ev("-2^2")).toBe(-4);
    expect(ev("2^-1")).toBe(0.5);
    expect(ev("(1+2)(3+4)")).toBe(21);
    expect(ev("2π")).toBe(clean(2 * Math.PI));
    expect(ev("10 mod 3")).toBe(1);
    expect(ev("-7 mod 3")).toBe(2);
    expect(ev("0.1 + 0.2")).toBe(0.3);
    expect(ev("5!")).toBe(120);
    expect(ev("50%")).toBe(0.5);
    expect(ev("2**10")).toBe(1024);
  });

  it("handles functions in degrees and radians, with exact special angles", () => {
    expect(ev("sin(30)")).toBe(0.5);
    expect(ev("sin 180")).toBe(0);
    expect(ev("cos(90)")).toBe(0);
    expect(ev("tan(45)")).toBe(1);
    expect(ev("asin(1)")).toBe(90);
    expect(ev("sin(pi/2)", { angle: "rad" })).toBe(1);
    expect(ev("log(1000)")).toBe(3);
    expect(ev("log(8; 2)")).toBe(3);
    expect(ev("log(8, 2)")).toBe(3);
    expect(ev("ln(e)")).toBe(1);
    expect(ev("√16 + sqrt(9)")).toBe(7);
    expect(ev("root(-27; 3)")).toBe(-3);
    expect(ev("nCr(5;2) + nPr(5;2)")).toBe(30);
    expect(ev("round(2.71828; 2)")).toBe(2.72);
    expect(ev("max(3; 9; 4)")).toBe(9);
    expect(ev("ans × 2", { ans: 21 })).toBe(42);
  });

  it("accepts a decimal comma when asked", () => {
    expect(ev("2,5 × 2", { decimalComma: true })).toBe(5);
    expect(ev("max(1,5; 2)", { decimalComma: true })).toBe(2);
  });

  it("reports errors", () => {
    expect(err("")).toBe("empty");
    expect(err("1/0")).toBe("div_zero");
    expect(err("sqrt(-1)")).toBe("domain");
    expect(err("tan(90)")).toBe("domain");
    expect(err("ln(0)")).toBe("domain");
    expect(err("(1+2")).toBe("parens");
    expect(err("1+2)")).toBe("parens");
    expect(err("2 +* 3")).toBe("syntax");
    expect(err("foo(2)")).toBe("unknown_name");
    expect(err("171!")).toBe("overflow");
    expect(err("10^400")).toBe("overflow");
    expect(err("1.5!")).toBe("domain");
    expect(err("1 $ 2")).toBe("syntax");
  });

  it("formats results", () => {
    expect(displayNumber(1 / 3, false)).toBe("0.333333333333");
    expect(displayNumber(-2.5, true)).toBe("−2,5");
    expect(displayNumber(6.02214076e23, false)).toBe("6.02214076e+23");
    expect(displayNumber(1e-20, false)).toBe("0");
  });
});

const SALES = [
  ["North", "Q1", "Alice", "100"],
  ["North", "Q2", "Alice", "150"],
  ["South", "Q1", "Bob", "80"],
  ["South", "Q1", "Cara", "20"],
  ["North", "Q1", "Bob", "n/a"],
  ["South", "Q2", "Bob", "1.000,5"],
];

describe("pivot", () => {
  it("sums by row and column with totals", () => {
    const p = pivot(SALES, { rows: [0], column: 1, value: 3, aggregate: "sum" });
    expect(p.rowKeys).toEqual([["North"], ["South"]]);
    expect(p.colKeys).toEqual(["Q1", "Q2"]);
    expect(p.cells).toEqual([
      [100, 150],
      [100, 1000.5],
    ]);
    expect(p.rowTotals).toEqual([250, 1100.5]);
    expect(p.colTotals).toEqual([200, 1150.5]);
    expect(p.grand).toBe(1350.5);
    expect(p.nonNumeric).toBe(1);
    expect(pivotRows(p, ["Region"], "Total", (n) => (n === null ? "" : String(n)))).toEqual([
      ["Region", "Q1", "Q2", "Total"],
      ["North", "100", "150", "250"],
      ["South", "100", "1000.5", "1100.5"],
      ["Total", "200", "1150.5", "1350.5"],
    ]);
  });

  it("counts, averages and counts distinct values; nested rows", () => {
    expect(pivot(SALES, { rows: [0], column: null, value: null, aggregate: "count" }).rowTotals).toEqual([3, 3]);
    expect(pivot(SALES, { rows: [0], column: null, value: 2, aggregate: "distinct" }).rowTotals).toEqual([2, 2]);
    const avg = pivot(SALES, { rows: [0, 1], column: null, value: 3, aggregate: "avg" });
    expect(avg.rowKeys).toEqual([["North", "Q1"], ["North", "Q2"], ["South", "Q1"], ["South", "Q2"]]);
    expect(avg.rowTotals).toEqual([100, 150, 50, 1000.5]);
    const capped = pivot(SALES, { rows: [0], column: 2, value: 3, aggregate: "max", maxColumns: 2 });
    expect(capped.colKeys).toEqual(["Alice", "Bob"]);
    expect(capped.droppedColumns).toBe(1);
    expect(capped.cells[0]).toEqual([150, null]);
  });
});

describe("charts", () => {
  it("picks round ticks", () => {
    expect(niceTicks(0, 97)).toEqual([0, 20, 40, 60, 80, 100]);
    expect(niceTicks(-3, 7, 5)).toEqual([-4, -2, 0, 2, 4, 6, 8]);
    expect(niceTicks(5, 5)).toEqual([2, 3, 4, 5, 6, 7, 8]);
  });

  it("draws bar, line, pie and scatter SVGs with escaped text", () => {
    const base = { title: "Sales <2026>", labels: ["A&B", "C"], series: [{ name: "Q1", values: [3, 5] }, { name: "Q2", values: [4, null] }], width: 640, height: 400, fmt: String, background: "#fff", textColor: "#222" };
    const bar = chartSvg({ ...base, type: "bar" });
    expect(bar.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(bar).toContain("Sales &lt;2026&gt;");
    expect(bar).toContain("A&amp;B");
    expect(bar.match(/<rect x=/g)!.length).toBe(3 + 2); // 3 bars + 2 legend swatches
    const line = chartSvg({ ...base, type: "line" });
    expect(line.match(/<path d="M/g)!.length).toBe(2);
    const pie = chartSvg({ ...base, type: "pie" });
    expect(pie.match(/<path d="M/g)!.length).toBe(2);
    expect(pie).toContain("37.5%");
    const sc = chartSvg({ ...base, type: "scatter", x: [1, 2] });
    expect(sc.match(/<circle/g)!.length).toBe(3);
  });
});
