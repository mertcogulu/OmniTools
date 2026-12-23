import { describe, expect, it } from "vitest";
import { containRect, coverCrop, gridColumns, moveItem, planCollage, type CollageSpec } from "@/tools/image/collage";

const spec = (over: Partial<CollageSpec>): CollageSpec => ({ layout: "grid", width: 1000, gap: 10, columns: 0, shape: "square", fit: "cover", ...over });

describe("collage helpers", () => {
  it("picks grid columns", () => {
    expect([1, 2, 3, 4, 5, 9, 10].map((n) => gridColumns(n, 0))).toEqual([1, 2, 2, 2, 3, 3, 4]);
    expect(gridColumns(3, 5)).toBe(3);
    expect(gridColumns(8, 2)).toBe(2);
    expect(gridColumns(0, 0)).toBe(1);
  });

  it("crops to a ratio from the centre", () => {
    expect(coverCrop({ width: 400, height: 200 }, 1)).toEqual({ x: 100, y: 0, width: 200, height: 200 });
    expect(coverCrop({ width: 200, height: 400 }, 1)).toEqual({ x: 0, y: 100, width: 200, height: 200 });
    expect(coverCrop({ width: 160, height: 90 }, 16 / 9)).toEqual({ x: 0, y: 0, width: 160, height: 90 });
  });

  it("fits inside a box, centred", () => {
    expect(containRect({ width: 400, height: 200 }, { x: 10, y: 10, width: 100, height: 100 })).toEqual({ x: 10, y: 35, width: 100, height: 50 });
  });

  it("moves items within bounds", () => {
    expect(moveItem(["a", "b", "c"], 2, -1)).toEqual(["a", "c", "b"]);
    expect(moveItem(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
    expect(moveItem(["a", "b", "c"], 0, -1)).toEqual(["a", "b", "c"]);
    expect(moveItem(["a", "b", "c"], 2, 1)).toEqual(["a", "b", "c"]);
  });
});

describe("planCollage", () => {
  it("lays out a square grid with gaps and centres the last row", () => {
    const sizes = [{ width: 400, height: 200 }, { width: 200, height: 400 }, { width: 300, height: 300 }];
    const plan = planCollage(sizes, spec({ width: 410, gap: 10 }))!;
    // 2 columns: (410 - 30) / 2 = 190 px cells; 2 rows.
    expect(plan.width).toBe(410);
    expect(plan.height).toBe(10 + 2 * 200);
    expect(plan.placements[0]!.dest).toEqual({ x: 10, y: 10, width: 190, height: 190 });
    expect(plan.placements[1]!.dest).toEqual({ x: 210, y: 10, width: 190, height: 190 });
    expect(plan.placements[2]!.dest).toEqual({ x: 110, y: 210, width: 190, height: 190 });
    expect(plan.placements[0]!.source).toEqual({ x: 100, y: 0, width: 200, height: 200 });
  });

  it("fits instead of cropping when asked", () => {
    const plan = planCollage([{ width: 400, height: 200 }], spec({ width: 220, gap: 10, fit: "contain" }))!;
    expect(plan.placements[0]!.source).toEqual({ x: 0, y: 0, width: 400, height: 200 });
    expect(plan.placements[0]!.dest).toEqual({ x: 10, y: 60, width: 200, height: 100 });
    expect(plan.height).toBe(220);
  });

  it("uses the cell shape", () => {
    const plan = planCollage([{ width: 100, height: 100 }, { width: 100, height: 100 }], spec({ width: 830, gap: 10, shape: "16:9" }))!;
    expect(plan.placements[0]!.dest.width).toBe(400);
    expect(plan.placements[0]!.dest.height).toBe(225);
    expect(plan.height).toBe(245);
  });

  it("makes a horizontal strip of equal height", () => {
    const plan = planCollage([{ width: 200, height: 100 }, { width: 100, height: 100 }], spec({ layout: "row", width: 330, gap: 10 }))!;
    // (330 - 30) / (2 + 1) = 100 px high.
    expect(plan.height).toBe(120);
    expect(plan.placements[0]!.dest).toEqual({ x: 10, y: 10, width: 200, height: 100 });
    expect(plan.placements[1]!.dest).toEqual({ x: 220, y: 10, width: 100, height: 100 });
  });

  it("stacks a vertical strip of equal width", () => {
    const plan = planCollage([{ width: 200, height: 100 }, { width: 100, height: 200 }], spec({ layout: "column", width: 220, gap: 10 }))!;
    expect(plan.placements[0]!.dest).toEqual({ x: 10, y: 10, width: 200, height: 100 });
    expect(plan.placements[1]!.dest).toEqual({ x: 10, y: 120, width: 200, height: 400 });
    expect(plan.height).toBe(530);
  });

  it("returns null when there is nothing to place or no room", () => {
    expect(planCollage([], spec({}))).toBeNull();
    expect(planCollage([{ width: 10, height: 10 }], spec({ width: 20, gap: 10 }))).toBeNull();
    expect(planCollage([{ width: 10, height: 10 }], spec({ layout: "row", width: 20, gap: 10 }))).toBeNull();
  });
});
