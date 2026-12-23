import { describe, expect, it } from "vitest";
import { checkPath, compactPath, svgDocument } from "@/tools/css/svgpath";
import { GRID_DEFAULT, gridCss } from "@/tools/css/playground";
import { dominantColors, MACHADO, simulate } from "@/tools/image/vision";

const px = (...rgb: number[][]) => new Uint8ClampedArray(rgb.flatMap(([r, g, b, a = 255]) => [r!, g!, b!, a]));

describe("colour-vision simulation", () => {
  it("keeps greys and white, and rows of each matrix sum to 1", () => {
    for (const m of Object.values(MACHADO)) for (let r = 0; r < 3; r++) expect(m[r * 3]! + m[r * 3 + 1]! + m[r * 3 + 2]!).toBeCloseTo(1, 4);
    for (const kind of ["protanopia", "deuteranopia", "tritanopia", "achromatopsia"] as const) {
      const d = px([255, 255, 255], [128, 128, 128, 50], [0, 0, 0]);
      simulate(d, kind);
      expect([...d]).toEqual([255, 255, 255, 255, 128, 128, 128, 50, 0, 0, 0, 255]);
    }
  });

  it("makes red and green hard to tell apart for protanopia and deuteranopia", () => {
    for (const kind of ["protanopia", "deuteranopia"] as const) {
      const d = px([220, 40, 40], [40, 160, 40]);
      const before = Math.abs(d[0]! - d[4]!) + Math.abs(d[1]! - d[5]!);
      simulate(d, kind);
      const after = Math.abs(d[0]! - d[4]!) + Math.abs(d[1]! - d[5]!);
      expect(after).toBeLessThan(before / 2);
    }
    const g = px([255, 0, 0]);
    simulate(g, "achromatopsia");
    expect([g[0], g[1], g[2]]).toEqual([127, 127, 127]);
  });
});

describe("dominant colours", () => {
  it("finds the main colours and their shares", () => {
    const data = px(...Array(300).fill([255, 0, 0]), ...Array(100).fill([0, 0, 255]), ...Array(50).fill([0, 0, 0, 0]));
    const out = dominantColors(data, 3);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ r: 255, g: 0, b: 0 });
    expect(out[0]!.share).toBeCloseTo(0.75);
    expect(out[1]).toMatchObject({ r: 0, g: 0, b: 255 });
    expect(dominantColors(px([0, 0, 0, 0]), 4)).toEqual([]);
    expect(dominantColors(data, 3)).toEqual(out);
  });
});

describe("SVG path checker and grid", () => {
  it("accepts valid path data", () => {
    expect(checkPath("M10 10 L 90 90 h-20 v10 Z")).toMatchObject({ ok: true, commands: 5 });
    expect(checkPath("M0,0 10,10 20,0")).toMatchObject({ ok: true, counts: { M: 3 } });
    expect(checkPath("M2 2a1 1 0 011 1")).toMatchObject({ ok: true, counts: { M: 1, A: 1 } });
    expect(checkPath("m1.5.5c1-2 3-4 5-6s1 1 2 2q1 1 2 2t3 3z")).toMatchObject({ ok: true });
  });
  it("rejects broken path data", () => {
    expect(checkPath("  ")).toMatchObject({ ok: false, error: "empty" });
    expect(checkPath("L 10 10")).toMatchObject({ ok: false, error: "start" });
    expect(checkPath("M 10 10 L 5")).toMatchObject({ ok: false, error: "args" });
    expect(checkPath("M 0 0 X 1")).toMatchObject({ ok: false, error: "unknown" });
    expect(checkPath("M0 0 A 1 1 0 2 1 5 5")).toMatchObject({ ok: false, error: "flag" });
    expect(checkPath("M0 0 Z 4")).toMatchObject({ ok: false, error: "args" });
  });
  it("builds an SVG document and grid CSS", () => {
    expect(compactPath("M 0\n  0 L 1 1")).toBe("M 0 0 L 1 1");
    expect(svgDocument("M0 0L10 10", [0, 0, 10, 10], "none", "#000", 1)).toBe('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">\n  <path d="M0 0L10 10" fill="none" stroke="#000" stroke-width="1"/>\n</svg>\n');
    expect(gridCss(GRID_DEFAULT)).toBe(".container {\n  display: grid;\n  grid-template-columns: repeat(3, 1fr);\n  gap: 16px;\n}");
    expect(gridCss({ ...GRID_DEFAULT, mode: "minmax", columnGap: 8, rowGap: 24, alignItems: "center" })).toBe(".container {\n  display: grid;\n  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));\n  gap: 24px 8px;\n  align-items: center;\n}");
  });
});
