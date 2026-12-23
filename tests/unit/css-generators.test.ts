import { describe, expect, it } from "vitest";
import { aspectRatio, borderRadius, boxShadow, cssNum, gradient, pxToRem, remToPx, resizeToRatio, scaleCss, typeScale } from "@/tools/css/css";

describe("CSS generators", () => {
  it("writes gradients with sorted stops", () => {
    const stops = [
      { color: "#ff0000", at: 100 },
      { color: "#0000ff", at: 0 },
    ];
    expect(gradient("linear", 90, stops)).toBe("linear-gradient(90deg, #0000ff 0%, #ff0000 100%)");
    expect(gradient("linear", -90, stops)).toBe("linear-gradient(270deg, #0000ff 0%, #ff0000 100%)");
    expect(gradient("radial", 0, stops, "ellipse")).toBe("radial-gradient(ellipse, #0000ff 0%, #ff0000 100%)");
    expect(gradient("conic", 45, [{ color: "red", at: 33.333 }])).toBe("conic-gradient(from 45deg, red 33.3%)");
  });

  it("writes box shadows and radius shorthands", () => {
    expect(boxShadow([])).toBe("none");
    expect(boxShadow([{ x: 0, y: 4, blur: 12, spread: 0, color: "rgb(0 0 0 / 0.2)", inset: false }])).toBe("0 4px 12px rgb(0 0 0 / 0.2)");
    expect(boxShadow([{ x: -2, y: 2, blur: 0, spread: 1, color: "#000", inset: true }, { x: 1, y: 1, blur: 2.5, spread: 0, color: "red", inset: false }])).toBe("inset -2px 2px 0 1px #000, 1px 1px 2.5px red");
    expect(borderRadius(8, 8, 8, 8)).toBe("8px");
    expect(borderRadius(8, 0, 8, 0)).toBe("8px 0");
    expect(borderRadius(8, 4, 2, 4)).toBe("8px 4px 2px");
    expect(borderRadius(1, 2, 3, 4, "rem")).toBe("1rem 2rem 3rem 4rem");
    expect(borderRadius(50, 50, 50, 50, "%")).toBe("50%");
    expect(cssNum(-0.0001)).toBe("0");
  });

  it("reduces aspect ratios and resizes", () => {
    expect(aspectRatio(1920, 1080)).toMatchObject({ w: 16, h: 9 });
    expect(aspectRatio(1.85, 1)).toMatchObject({ w: 37, h: 20 });
    expect(aspectRatio(1080, 1350)).toMatchObject({ w: 4, h: 5 });
    expect(aspectRatio(0, 5)).toBeNull();
    expect(resizeToRatio(16, 9, "width", 1280)).toEqual({ width: 1280, height: 720 });
    expect(resizeToRatio(4, 3, "height", 600)).toEqual({ width: 800, height: 600 });
  });

  it("converts px and rem and builds type scales", () => {
    expect(pxToRem(24)).toBe(1.5);
    expect(pxToRem(20, 10)).toBe(2);
    expect(remToPx(0.875)).toBe(14);
    const s = typeScale(16, 1.25, 2, 1)!;
    expect(s.map((x) => x.step)).toEqual([2, 1, 0, -1]);
    expect(s[0]!.px).toBeCloseTo(25);
    expect(s[3]!.px).toBeCloseTo(12.8);
    expect(scaleCss(s, "rem")).toBe(":root {\n  --step-2: 1.5625rem;\n  --step-1: 1.25rem;\n  --step-0: 1rem;\n  --step--1: 0.8rem;\n}");
    expect(typeScale(16, 1, 2, 1)).toBeNull();
  });
});
