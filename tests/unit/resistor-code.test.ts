import { describe, expect, it } from "vitest";
import { bandRoles, colorsFor, isStandard, readBands, reversedReading, rkmCode, SERIES, seriesOf, significantDigits, valueToBands, type BandColor } from "@/tools/engineering/resistor-code";

describe("resistor colour code", () => {
  it("names each band's role for 3 to 6 bands", () => {
    expect(bandRoles(3)).toEqual(["digit", "digit", "multiplier"]);
    expect(bandRoles(4)).toEqual(["digit", "digit", "multiplier", "tolerance"]);
    expect(bandRoles(5)).toEqual(["digit", "digit", "digit", "multiplier", "tolerance"]);
    expect(bandRoles(6)).toEqual(["digit", "digit", "digit", "multiplier", "tolerance", "tcr"]);
    expect(colorsFor("digit")).toHaveLength(10);
    expect(colorsFor("multiplier")).toEqual(["pink", "silver", "gold", "black", "brown", "red", "orange", "yellow", "green", "blue", "violet", "grey", "white"]);
    expect(colorsFor("tolerance")).not.toContain("black");
    expect(colorsFor("tcr")).not.toContain("gold");
  });

  it("reads 3-, 4-, 5- and 6-band codes", () => {
    expect(readBands(["yellow", "violet", "red", "gold"])).toEqual({ ohms: 4700, tolerance: 5, toleranceLetter: "J", min: 4465, max: 4935, tcr: undefined });
    expect(readBands(["brown", "black", "orange"])).toMatchObject({ ohms: 10000, tolerance: 20, toleranceLetter: "M", min: 8000, max: 12000 });
    expect(readBands(["orange", "orange", "black", "brown", "brown"])).toMatchObject({ ohms: 3300, tolerance: 1, min: 3267, max: 3333 });
    expect(readBands(["brown", "black", "black", "silver", "brown", "red"])).toMatchObject({ ohms: 1, tolerance: 1, tcr: 50 });
    // Gold and pink multipliers: exact decimals, no binary noise.
    expect(readBands(["yellow", "violet", "gold", "gold"])!.ohms).toBe(4.7);
    expect(readBands(["red", "red", "pink", "brown"])!.ohms).toBe(0.022);
    expect(readBands(["white", "white", "white", "grey"])).toMatchObject({ ohms: 99e9, tolerance: 0.01, toleranceLetter: "L" });
    expect(readBands(["green", "blue", "black", "black", "violet"])).toMatchObject({ ohms: 560, tolerance: 0.1, min: 559.44, max: 560.56 });
  });

  it("refuses colours a band can't have", () => {
    expect(readBands(["gold", "violet", "red", "gold"])).toBeNull();
    expect(readBands(["yellow", "violet", "red", "black"])).toBeNull();
    expect(readBands(["brown", "black", "black", "brown", "brown", "white"])).toBeNull();
    expect(readBands(["yellow", "violet"] as BandColor[])).toBeNull();
  });

  it("writes values as bands", () => {
    expect(valueToBands(4700, 4)).toEqual({ bands: ["yellow", "violet", "red", "gold"] });
    expect(valueToBands(4700, 3)).toEqual({ bands: ["yellow", "violet", "red"] });
    expect(valueToBands(4700, 5, "brown")).toEqual({ bands: ["yellow", "violet", "black", "brown", "brown"] });
    expect(valueToBands(4750, 6, "violet", "red")).toEqual({ bands: ["yellow", "violet", "green", "brown", "violet", "red"] });
    expect(valueToBands(1, 4)).toEqual({ bands: ["brown", "black", "gold", "gold"] });
    expect(valueToBands(0.47, 4)).toEqual({ bands: ["yellow", "violet", "silver", "gold"] });
    expect(valueToBands(0.047, 4)).toEqual({ bands: ["yellow", "violet", "pink", "gold"] });
    expect(valueToBands(1e6, 4)).toEqual({ bands: ["brown", "black", "green", "gold"] });
    expect(valueToBands(0, 4)).toEqual({ bands: ["black"] });
  });

  it("explains values the bands can't hold", () => {
    expect(valueToBands(4750, 4)).toEqual({ error: "too_many_digits", digits: 3 });
    expect(valueToBands(4752, 5)).toEqual({ error: "too_many_digits", digits: 4 });
    expect(valueToBands(0.0047, 4)).toEqual({ error: "too_small" });
    expect(valueToBands(0.047, 5)).toEqual({ error: "too_small" });
    expect(valueToBands(1e11, 4)).toEqual({ error: "too_large" });
    expect(valueToBands(1e11, 5)).toEqual({ bands: ["brown", "black", "black", "white", "gold"] });
    expect(valueToBands(NaN, 4)).toEqual({ error: "invalid" });
    expect(valueToBands(-10, 4)).toEqual({ error: "invalid" });
  });

  it("round-trips every 4- and 5-band code of the E24 and E96 series", () => {
    for (const exp of [-2, -1, 0, 3, 6]) {
      for (const v of SERIES.E24) {
        const ohms = Number(`${v}e${exp}`);
        const coded = valueToBands(ohms, 4);
        expect("bands" in coded && readBands(coded.bands)!.ohms).toBe(ohms);
      }
      for (const v of SERIES.E96) {
        const ohms = Number(`${v}e${exp - 1}`);
        const coded = valueToBands(ohms, 5);
        expect("bands" in coded && readBands(coded.bands)!.ohms).toBe(ohms);
      }
    }
  });

  it("counts significant digits", () => {
    expect([4700, 4750, 1, 0.47, 100e6, 4752, 0.1 + 0.2].map(significantDigits)).toEqual([2, 3, 1, 2, 1, 4, 1]);
  });

  it("writes the letter and digit code", () => {
    expect([0.47, 0.047, 4.7, 1, 470, 4700, 47000, 47300, 1e6, 4.7e6, 2.2e9, 0].map(rkmCode)).toEqual(["R47", "R047", "4R7", "1R0", "470R", "4K7", "47K", "47K3", "1M0", "4M7", "2G2", "0R"]);
  });

  it("knows the IEC 60063 series", () => {
    expect(SERIES.E6).toEqual([10, 15, 22, 33, 47, 68]);
    expect(SERIES.E12).toEqual([10, 12, 15, 18, 22, 27, 33, 39, 47, 56, 68, 82]);
    expect(SERIES.E96).toHaveLength(96);
    expect(SERIES.E96.slice(0, 8)).toEqual([100, 102, 105, 107, 110, 113, 115, 118]);
    expect(SERIES.E96.slice(-6)).toEqual([866, 887, 909, 931, 953, 976]);
    expect(SERIES.E48).toContain(487);
    expect(SERIES.E48).not.toContain(499);
    expect(seriesOf(4700)).toEqual(["E6", "E12", "E24"]);
    expect(seriesOf(5100)).toEqual(["E24"]);
    expect(seriesOf(4990)).toEqual(["E96"]);
    expect(seriesOf(4870)).toEqual(["E48", "E96"]);
    expect(seriesOf(4750)).toEqual(["E96"]);
    expect(seriesOf(1)).toEqual(["E6", "E12", "E24", "E48", "E96"]);
    expect(seriesOf(4800)).toEqual([]);
    expect(seriesOf(0)).toEqual([]);
  });

  it("offers the reading from the other end when that is a standard value", () => {
    // Red–brown–blue–green is 21 MΩ, not a standard value; backwards it is 560 Ω ±2 %.
    expect(isStandard(readBands(["red", "brown", "blue", "green"])!.ohms, 4)).toBe(false);
    expect(reversedReading(["red", "brown", "blue", "green"])).toMatchObject({ ohms: 560, tolerance: 2 });
    expect(reversedReading(["yellow", "violet", "red", "gold"])).toBeNull();
    expect(reversedReading(["brown", "black", "red"])).toBeNull();
    expect([isStandard(21e6, 4), isStandard(21e6, 5), isStandard(4750, 5), isStandard(4800, 5)]).toEqual([false, true, true, false]);
  });
});
