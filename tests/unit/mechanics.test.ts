import { describe, expect, it } from "vitest";
import { circle, density, gearPair, scaleModel, torque, triangle } from "@/tools/engineering/mechanics";

describe("Geometry and mechanics calculators", () => {
  it("solves a circle from any one measure", () => {
    const ref = circle("radius", 2)!;
    expect(ref.area).toBeCloseTo(4 * Math.PI);
    for (const k of ["diameter", "circumference", "area"] as const) {
      const r = circle(k, ref[k])!;
      expect(r.radius, k).toBeCloseTo(2);
    }
    expect(circle("area", 0)).toBeNull();
  });

  it("solves triangles from three sides", () => {
    const r = triangle(3, 4, 5)!;
    if ("error" in r) throw new Error("expected a triangle");
    expect(r.C).toBeCloseTo(90);
    expect(r.area).toBeCloseTo(6);
    expect(r.perimeter).toBe(12);
    expect(r.angles).toBe("right");
    expect(r.sides).toBe("scalene");
    const e = triangle(2, 2, 2)!;
    if ("error" in e) throw new Error("expected a triangle");
    expect(e.A).toBeCloseTo(60);
    expect(e.sides).toBe("equilateral");
    expect(e.angles).toBe("acute");
    const o = triangle(2, 2, 3.5)!;
    if (!("error" in o)) expect([o.sides, o.angles]).toEqual(["isosceles", "obtuse"]);
    expect(triangle(1, 2, 3)).toEqual({ error: "not_a_triangle" });
    expect(triangle(1, 2, 10)).toEqual({ error: "not_a_triangle" });
  });

  it("works out gear trains, torque, density and scale", () => {
    expect(gearPair(12, 36, 1500, 10)).toEqual({ ratio: 3, outputRpm: 500, outputTorque: 30 });
    expect(gearPair(12, 36, 1500, 10, 90)!.outputTorque).toBeCloseTo(27);
    expect(gearPair(0, 36, 1500, 10)).toBeNull();
    expect(torque(100, 0.5)!.nm).toBeCloseTo(50);
    expect(torque(100, 0.5, 30)!.nm).toBeCloseTo(25);
    expect(torque(100, 0.5, 180)!.nm).toBe(0);
    expect(torque(100, 0.5)!.lbfFt).toBeCloseTo(36.878, 3);
    expect(density("density", 7850, 1)!.density).toBe(7850);
    expect(density("mass", 1000, 0.002)!.mass).toBeCloseTo(2);
    expect(density("volume", 1000, 3)!.volume).toBeCloseTo(0.003);
    expect(scaleModel("toModel", 4.5, 87)!.result).toBeCloseTo(0.0517, 4);
    expect(scaleModel("toReal", 0.1, 24)!.result).toBeCloseTo(2.4);
  });
});
