import { describe, expect, it } from "vitest";
import { electricalPower, formatSI, ledResistor, nextStandard, ohmsLaw, parallelResistance, parseSI, seriesResistance, voltageDivider } from "@/tools/engineering/electrical";

describe("Electrical calculators", () => {
  it("reads SI prefixes and resistor notation", () => {
    expect(parseSI("4.7k")).toBeCloseTo(4700);
    expect(parseSI("4,7 kΩ", "tr")).toBeCloseTo(4700);
    expect(parseSI("4k7")).toBeCloseTo(4700);
    expect(parseSI("2R2")).toBeCloseTo(2.2);
    expect(parseSI("20mA")).toBeCloseTo(0.02);
    expect(parseSI("1M")).toBe(1e6);
    expect(parseSI("470µ")).toBeCloseTo(470e-6);
    expect(parseSI("12 V")).toBe(12);
    expect(parseSI("abc")).toBeNaN();
    expect(parseSI("")).toBeNaN();
  });

  it("formats with the right prefix", () => {
    expect(formatSI(4700, "Ω", "en")).toBe("4.7 kΩ");
    expect(formatSI(0.0125, "A", "en")).toBe("12.5 mA");
    expect(formatSI(0.0125, "A", "tr")).toBe("12,5 mA");
    expect(formatSI(999.99, "Ω", "en")).toBe("1 kΩ");
    expect(formatSI(0, "W", "en")).toBe("0 W");
    expect(formatSI(1.23456e6, "Ω", "en")).toBe("1.235 MΩ");
  });

  it("solves Ohm's law from any pair", () => {
    const ref = { V: 12, I: 0.5, R: 24, P: 6 };
    for (const [pair, a, b] of [["VI", 12, 0.5], ["VR", 12, 24], ["IR", 0.5, 24], ["PV", 6, 12], ["PI", 6, 0.5], ["PR", 6, 24]] as const) {
      const r = ohmsLaw(pair, a, b)!;
      for (const k of ["V", "I", "R", "P"] as const) expect(r[k], `${pair} ${k}`).toBeCloseTo(ref[k]);
    }
    expect(ohmsLaw("VI", 12, 0)).toBeNull();
  });

  it("computes single- and three-phase power", () => {
    expect(electricalPower(230, 10, 1, "single")!.real).toBeCloseTo(2300);
    const t = electricalPower(400, 10, 0.8, "three")!;
    expect(t.apparent).toBeCloseTo(6928.2, 1);
    expect(t.real).toBeCloseTo(5542.6, 1);
    expect(t.reactive).toBeCloseTo(4156.9, 1);
    expect(electricalPower(230, 10, 1.2, "single")).toBeNull();
  });

  it("adds resistors in series and parallel", () => {
    expect(seriesResistance([100, 220, 330])).toBe(650);
    expect(parallelResistance([100, 100])).toBeCloseTo(50);
    expect(parallelResistance([1000, 2000, 2000])).toBeCloseTo(500);
    expect(parallelResistance([100, 0])).toBe(0);
    expect(parallelResistance([])).toBeNull();
  });

  it("divides voltage, with and without a load", () => {
    const d = voltageDivider(12, 10_000, 5_000)!;
    expect(d.vout).toBeCloseTo(4);
    expect(d.current).toBeCloseTo(0.0008);
    expect(d.pR1).toBeCloseTo(0.0064);
    expect(voltageDivider(12, 10_000, 10_000, 10_000)!.vout).toBeCloseTo(4);
  });

  it("picks the next standard value and an LED resistor", () => {
    expect(nextStandard(150, "E12")).toBe(150);
    expect(nextStandard(151, "E12")).toBe(180);
    expect(nextStandard(9500, "E12")).toBe(10_000);
    expect(nextStandard(4.4, "E24")).toBe(4.7);
    const r = ledResistor(5, 2, 0.02, 1)!;
    expect(r).toMatchObject({ standard: 150 });
    if (!("error" in r)) {
      expect(r.exact).toBeCloseTo(150);
      expect(r.power).toBeCloseTo(0.06);
      expect(r.rating).toBe(0.125);
    }
    const s = ledResistor(12, 3.2, 0.02, 3)!;
    if (!("error" in s)) expect(s.standard).toBe(120); // 2.4 V / 20 mA = 120 Ω, an E12 value
    expect(ledResistor(5, 3, 0.02, 2)).toEqual({ error: "supply_too_low", needed: 6 });
  });
});
