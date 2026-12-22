import { describe, expect, it } from "vitest";
import { belowAbsoluteZero, convert, formatNumber, parseNumber, plainNumber, unitIds, UNITS, type Quantity } from "@/tools/units/units";

const close = (a: number, b: number, digits = 10) => expect(Number(a.toPrecision(digits))).toBe(Number(b.toPrecision(digits)));

describe("unit conversion", () => {
  it("matches exact definitions and reference values", () => {
    close(convert("length", 1, "mi", "km"), 1.609344);
    close(convert("length", 1, "ft", "in"), 12);
    close(convert("length", 1, "nmi", "m"), 1852);
    close(convert("area", 1, "acre", "ft2"), 43560);
    close(convert("area", 1, "ha", "daa"), 10);
    close(convert("volume", 1, "usgal", "l"), 3.785411784);
    close(convert("volume", 1, "impgal", "l"), 4.54609);
    close(convert("volume", 1, "uscup", "usfloz"), 8);
    close(convert("volume", 1, "tbsp", "tsp"), 3);
    close(convert("mass", 1, "lb", "kg"), 0.45359237);
    close(convert("mass", 1, "st", "lb"), 14);
    close(convert("mass", 1, "oz", "g"), 28.349523125);
    close(convert("speed", 100, "kmh", "ms"), 27.7777777778);
    close(convert("speed", 1, "kn", "kmh"), 1.852);
    close(convert("pressure", 1, "atm", "psi"), 14.6959487755, 9);
    close(convert("pressure", 760, "torr", "atm"), 1);
    close(convert("pressure", 1, "psi", "pa"), 6894.75729317, 9);
    close(convert("energy", 1, "kwh", "mj"), 3.6);
    close(convert("energy", 1, "kcal", "kj"), 4.184);
    close(convert("energy", 1, "btu", "j"), 1055.05585262);
    close(convert("power", 1, "hp", "w"), 745.699871582, 9);
    close(convert("power", 1, "ps", "w"), 735.49875);
    close(convert("angle", Math.PI, "rad", "deg"), 180);
    close(convert("angle", 1, "turn", "grad"), 400);
    close(convert("data", 1, "gib", "mb"), 1073.741824);
    close(convert("data", 1, "byte", "bit"), 8);
    close(convert("data", 100, "mbit", "mb"), 12.5);
  });

  it("converts temperature through kelvin", () => {
    close(convert("temperature", 100, "c", "f"), 212);
    close(convert("temperature", -40, "f", "c"), -40);
    close(convert("temperature", 0, "c", "k"), 273.15);
    close(convert("temperature", 491.67, "r", "c"), 0);
    expect(belowAbsoluteZero("temperature", -274, "c")).toBe(true);
    expect(belowAbsoluteZero("temperature", 0, "k")).toBe(false);
    expect(belowAbsoluteZero("length", -5, "m")).toBe(false);
  });

  it("round-trips every unit and has positive factors", () => {
    for (const q of Object.keys(UNITS) as Quantity[]) {
      for (const id of unitIds(q)) {
        expect(UNITS[q as Exclude<Quantity, "temperature">][id]).toBeGreaterThan(0);
        for (const other of unitIds(q)) close(convert(q, convert(q, 123.456, id, other), other, id), 123.456);
      }
    }
  });
});

describe("number input and output", () => {
  it("parses numbers typed in any locale", () => {
    expect(parseNumber("1,5")).toBe(1.5);
    expect(parseNumber("1.5")).toBe(1.5);
    expect(parseNumber("1 234,5")).toBe(1234.5);
    expect(parseNumber("1.234,5")).toBe(1234.5);
    expect(parseNumber("1,234.5")).toBe(1234.5);
    expect(parseNumber("−2e3")).toBe(-2000);
    expect(parseNumber(".5")).toBe(0.5);
    for (const bad of ["", "abc", "1..2", "1e", "--1", "1-2"]) expect(parseNumber(bad), bad).toBeNaN();
    // A lone separator is a thousands separator only where the locale uses it so, in groups of three.
    expect(parseNumber("1.180", "tr")).toBe(1180);
    expect(parseNumber("1.234.567", "tr")).toBe(1234567);
    expect(parseNumber("1.5", "tr")).toBe(1.5);
    expect(parseNumber("1,180", "tr")).toBe(1.18);
    expect(parseNumber("1,180", "en")).toBe(1180);
    expect(parseNumber("1.180", "en")).toBe(1.18);
    expect(parseNumber("1,5", "en")).toBe(1.5);
    expect(parseNumber("1.500", "ru")).toBe(1.5);
    expect(parseNumber("1 500,25", "ru")).toBe(1500.25);
  });

  it("formats for people and for copying", () => {
    expect(formatNumber(12.000000000000002, "en")).toBe("12");
    expect(formatNumber(1234.5, "tr")).toBe("1.234,5");
    expect(formatNumber(1.602176634e-19, "en")).toBe("1.602176634E-19");
    expect(formatNumber(8e15, "en")).toBe("8E15");
    expect(formatNumber(0, "en")).toBe("0");
    expect(plainNumber(12.000000000000002)).toBe("12");
    expect(plainNumber(1 / 3)).toBe("0.333333333333");
    expect(plainNumber(1.602176634e-19)).toBe("1.602176634e-19");
  });
});

describe("unit names", () => {
  it("every unit has a name in every locale, and nothing extra", async () => {
    for (const locale of ["en", "tr", "ru"]) {
      const names = (await import(`@/messages/${locale}.json`)).default.common.units as Record<string, Record<string, string>>;
      for (const q of [...Object.keys(UNITS), "temperature"] as Quantity[]) expect(Object.keys(names[q]), `${locale} ${q}`).toEqual(unitIds(q));
    }
  });
});
