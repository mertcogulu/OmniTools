import { describe, expect, it } from "vitest";
import { rgbToHsl } from "@/tools/color/color";
import { CSS_NAMED_COLORS, cmykToRgb, namedColor, nearestNamed, palette, rgbToCmyk, tintsAndShades } from "@/tools/color/palette";
import { circleCss, ellipseCss, FLEX_DEFAULT, flexCss, IDENTITY, insetCss, polygonCss, transformCss } from "@/tools/css/playground";

const rgb = (r: number, g: number, b: number) => ({ r, g, b, a: 1 });

describe("colour palette tools", () => {
  it("converts RGB and CMYK both ways", () => {
    expect(rgbToCmyk(rgb(255, 0, 0))).toEqual({ c: 0, m: 100, y: 100, k: 0 });
    expect(rgbToCmyk(rgb(0, 0, 0))).toEqual({ c: 0, m: 0, y: 0, k: 100 });
    const c = rgbToCmyk(rgb(59, 130, 246));
    expect(c.c).toBeCloseTo(76.02, 1);
    expect(c.k).toBeCloseTo(3.53, 1);
    const back = cmykToRgb(c);
    expect([back.r, back.g, back.b].map(Math.round)).toEqual([59, 130, 246]);
  });

  it("builds schemes around the base colour", () => {
    const base = rgb(255, 0, 0);
    const comp = palette(base, "complementary");
    expect(comp).toHaveLength(2);
    expect(comp[0]).toEqual(base);
    expect(rgbToHsl(comp[1]!).h).toBeCloseTo(180);
    expect(palette(base, "triadic").map((c) => Math.round(rgbToHsl(c).h))).toEqual([0, 120, 240]);
    expect(palette(base, "tetradic")).toHaveLength(4);
    const mono = palette(rgb(59, 130, 246), "monochromatic");
    expect(mono.length).toBeGreaterThanOrEqual(5);
    const ls = mono.map((c) => rgbToHsl(c).l);
    expect([...ls].sort((a, b) => a - b)).toEqual(ls);
    const ts = tintsAndShades(rgb(100, 100, 100), 2);
    expect(ts).toHaveLength(5);
    expect(ts[2]).toEqual(rgb(100, 100, 100));
    expect(ts[0]!.r).toBeGreaterThan(ts[1]!.r);
  });

  it("finds CSS named colours", () => {
    expect(Object.keys(CSS_NAMED_COLORS)).toHaveLength(148);
    expect(nearestNamed(rgb(255, 99, 71))[0]).toMatchObject({ name: "tomato", distance: 0 });
    expect(nearestNamed(rgb(100, 149, 238))[0]!.name).toBe("cornflowerblue");
    const top = nearestNamed(rgb(128, 128, 128), 3);
    expect(top[0]!.name).toBe("gray");
    expect(top.map((t) => t.name)).not.toContain("grey");
    expect(namedColor("Rebecca Purple")).toEqual(rgb(102, 51, 153));
    expect(namedColor("notacolour")).toBeNull();
  });
});

describe("CSS playgrounds", () => {
  it("writes transforms without identity parts", () => {
    expect(transformCss(IDENTITY)).toBe("none");
    expect(transformCss({ ...IDENTITY, rotate: 45 })).toBe("rotate(45deg)");
    expect(transformCss({ ...IDENTITY, translateX: 10, translateY: -5, scaleX: 1.5, scaleY: 1.5, skewX: 10 })).toBe("translate(10px, -5px) scale(1.5) skewX(10deg)");
    expect(transformCss({ ...IDENTITY, translateX: 20, scaleX: 2, scaleY: 0.5, skewY: 5 })).toBe("translateX(20px) scale(2, 0.5) skew(0deg, 5deg)");
  });

  it("writes clip paths", () => {
    expect(polygonCss([[50, 0], [100, 100], [0, 100]])).toBe("polygon(50% 0, 100% 100%, 0 100%)");
    expect(circleCss(40)).toBe("circle(40% at 50% 50%)");
    expect(ellipseCss(50, 30, 50, 40)).toBe("ellipse(50% 30% at 50% 40%)");
    expect(insetCss(10, 10, 10, 10, 8)).toBe("inset(10% round 8px)");
    expect(insetCss(10, 20, 10, 20)).toBe("inset(10% 20%)");
  });

  it("writes only non-default flexbox properties", () => {
    expect(flexCss(FLEX_DEFAULT)).toBe(".container {\n  display: flex;\n}");
    expect(flexCss({ ...FLEX_DEFAULT, justify: "space-between", align: "center", gap: 16 })).toBe(".container {\n  display: flex;\n  justify-content: space-between;\n  align-items: center;\n  gap: 16px;\n}");
    expect(flexCss({ ...FLEX_DEFAULT, alignContent: "center" })).not.toContain("align-content");
    expect(flexCss({ ...FLEX_DEFAULT, wrap: "wrap", alignContent: "center" })).toContain("align-content: center;");
  });
});
