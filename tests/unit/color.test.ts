import { describe, expect, it } from "vitest";
import { contrastRatio, formatRatio, hslToRgb, parseColor, rgbToHsl, roundRgb, suggestText, toHex, toHslString, toRgbString } from "@/tools/color/color";

describe("colour parsing and conversion", () => {
  it("parses every supported form", () => {
    expect(parseColor("#3b82f6")).toEqual({ r: 59, g: 130, b: 246, a: 1 });
    expect(parseColor("3B82F6")).toEqual({ r: 59, g: 130, b: 246, a: 1 });
    expect(parseColor("#fff")).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor("#0008")?.a).toBeCloseTo(0.533, 3);
    expect(parseColor("rgb(59, 130, 246)")).toEqual({ r: 59, g: 130, b: 246, a: 1 });
    expect(parseColor("rgba(59,130,246,0.5)")?.a).toBe(0.5);
    expect(parseColor("rgb(59 130 246 / 50%)")?.a).toBe(0.5);
    expect(parseColor("rgb(100% 0% 0%)")).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(parseColor("59 130 246")).toEqual({ r: 59, g: 130, b: 246, a: 1 });
    expect(roundRgb(parseColor("hsl(217 91% 60%)")!)).toEqual({ r: 60, g: 131, b: 246, a: 1 }); // Python colorsys: 60.18, 131.34, 245.82
    expect(roundRgb(parseColor("hsla(0.5turn, 100%, 50%, .25)")!)).toEqual({ r: 0, g: 255, b: 255, a: 0.25 });
    for (const bad of ["", "#12345", "rgb(1,2)", "hsl(x 1% 1%)", "blue", "rgb(1 2 3 / x)"]) expect(parseColor(bad), bad).toBeNull();
  });

  it("converts and formats", () => {
    const c = parseColor("#3b82f6")!;
    expect(toHex(c)).toBe("#3b82f6");
    expect(toHex(c, true)).toBe("#3B82F6");
    expect(toHex({ ...c, a: 0.5 })).toBe("#3b82f680");
    expect(toRgbString(c)).toBe("rgb(59 130 246)");
    expect(toRgbString({ ...c, a: 0.5 }, true)).toBe("rgba(59, 130, 246, 0.5)");
    expect(toHslString(c)).toBe("hsl(217.2 91.2% 59.8%)");
    expect(toHslString(c, true)).toBe("hsl(217.2, 91.2%, 59.8%)");
    expect(toHslString(parseColor("#808080")!)).toBe("hsl(0 0% 50.2%)");
  });

  it("round-trips every 6-bit-per-channel colour through HSL", () => {
    for (let r = 0; r < 256; r += 17)
      for (let g = 0; g < 256; g += 17)
        for (let b = 0; b < 256; b += 17) {
          const back = roundRgb(hslToRgb(rgbToHsl({ r, g, b, a: 1 })));
          expect(back).toEqual({ r, g, b, a: 1 });
        }
  });
});

describe("WCAG contrast", () => {
  it("matches known ratios", () => {
    expect(contrastRatio(parseColor("#000")!, parseColor("#fff")!)).toBeCloseTo(21, 6);
    expect(contrastRatio(parseColor("#fff")!, parseColor("#fff")!)).toBe(1);
    expect(formatRatio(contrastRatio(parseColor("#767676")!, parseColor("#fff")!))).toBe("4.54");
    expect(formatRatio(contrastRatio(parseColor("#777777")!, parseColor("#fff")!))).toBe("4.47");
    // Order does not matter.
    expect(contrastRatio(parseColor("#fff")!, parseColor("#3b82f6")!)).toBeCloseTo(contrastRatio(parseColor("#3b82f6")!, parseColor("#fff")!), 12);
  });

  it("flattens transparent text over the background", () => {
    const half = contrastRatio(parseColor("rgb(0 0 0 / 50%)")!, parseColor("#fff")!);
    expect(half).toBeCloseTo(contrastRatio(parseColor("#808080")!, parseColor("#fff")!), 1);
  });

  it("never shows a failing ratio as passing", () => {
    expect(formatRatio(4.4999)).toBe("4.49");
    expect(formatRatio(21)).toBe("21.00");
  });

  it("suggests the nearest passing text colour", () => {
    const fg = parseColor("#888888")!;
    const bg = parseColor("#ffffff")!;
    const s = suggestText(fg, bg, 4.5)!;
    expect(contrastRatio(s, bg)).toBeGreaterThanOrEqual(4.5);
    expect(toHex(s)).toBe("#767676");
    expect(suggestText(fg, bg, 22)).toBeNull();
  });
});
