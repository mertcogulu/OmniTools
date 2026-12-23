import { describe, expect, it } from "vitest";
import { applyFilter, orientMatrix, rotatedSize, type Rotation } from "@/tools/image/shared/filters";

/** Where the matrix sends a point. */
const apply = (m: number[], x: number, y: number) => [m[0]! * x + m[2]! * y + m[4]!, m[1]! * x + m[3]! * y + m[5]!].map((v) => Math.round(v * 1e9) / 1e9 + 0);

describe("rotation and flipping", () => {
  const size = { width: 4, height: 2 };

  it("swaps the sides for quarter turns", () => {
    expect(rotatedSize(size, 90)).toEqual({ width: 2, height: 4 });
    expect(rotatedSize(size, 180)).toEqual(size);
    expect(rotatedSize(size, 270)).toEqual({ width: 2, height: 4 });
  });

  it("maps the image's corners onto the output's corners", () => {
    const corners = (r: Rotation, fx = false, fy = false) => {
      const m = orientMatrix(size, r, fx, fy);
      // Top-left and top-right corners of the source.
      return [apply(m, 0, 0), apply(m, 4, 0)];
    };
    expect(corners(0)).toEqual([[0, 0], [4, 0]]);
    // Clockwise: the top edge becomes the right edge, running downwards.
    expect(corners(90)).toEqual([[2, 0], [2, 4]]);
    expect(corners(180)).toEqual([[4, 2], [0, 2]]);
    expect(corners(270)).toEqual([[0, 4], [0, 0]]);
    expect(corners(0, true)).toEqual([[4, 0], [0, 0]]);
    expect(corners(0, false, true)).toEqual([[0, 2], [4, 2]]);
    expect(corners(0, true, true)).toEqual(corners(180));
  });
});

describe("colour filters", () => {
  it("inverts colours and keeps alpha", () => {
    const px = new Uint8ClampedArray([255, 0, 10, 128, 0, 0, 0, 255]);
    applyFilter(px, "invert");
    expect([...px]).toEqual([0, 255, 245, 128, 255, 255, 255, 255]);
  });

  it("turns colours into Rec. 709 gray and keeps alpha", () => {
    const px = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 10, 0, 0, 255, 0, 200, 200, 200, 255]);
    applyFilter(px, "grayscale");
    expect([...px]).toEqual([54, 54, 54, 255, 182, 182, 182, 10, 18, 18, 18, 0, 200, 200, 200, 255]);
  });
});
