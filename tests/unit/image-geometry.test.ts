import { describe, expect, it } from "vitest";
import {
  dragRect,
  rectBetween,
  capLongestSide,
  centredRect,
  clampRect,
  fitsCanvas,
  outputFileName,
  resizeTarget,
  withAspect,
} from "@/tools/image/shared/geometry";

const photo = { width: 4000, height: 3000 };

describe("resizeTarget", () => {
  it("scales by percent, width, height and box, keeping the ratio", () => {
    expect(resizeTarget(photo, { mode: "percent", percent: 50 })).toEqual({ width: 2000, height: 1500 });
    expect(resizeTarget(photo, { mode: "width", width: 1000 })).toEqual({ width: 1000, height: 750 });
    expect(resizeTarget(photo, { mode: "height", height: 600 })).toEqual({ width: 800, height: 600 });
    expect(resizeTarget(photo, { mode: "fit", width: 1920, height: 1080 })).toEqual({ width: 1440, height: 1080 });
    expect(resizeTarget({ width: 3000, height: 4000 }, { mode: "fit", width: 1920, height: 1080 })).toEqual({ width: 810, height: 1080 });
  });

  it("stretches only for an exact size and never returns zero", () => {
    expect(resizeTarget(photo, { mode: "exact", width: 500, height: 500 })).toEqual({ width: 500, height: 500 });
    expect(resizeTarget({ width: 1000, height: 3 }, { mode: "percent", percent: 10 })).toEqual({ width: 100, height: 1 });
  });

  it("allows enlarging when asked", () => {
    expect(resizeTarget({ width: 100, height: 50 }, { mode: "percent", percent: 200 })).toEqual({ width: 200, height: 100 });
  });
});

describe("limits", () => {
  it("caps the longest side without enlarging", () => {
    expect(capLongestSide(photo, 1920)).toEqual({ width: 1920, height: 1440 });
    expect(capLongestSide({ width: 800, height: 600 }, 1920)).toEqual({ width: 800, height: 600 });
  });

  it("knows the canvas limits every browser supports", () => {
    expect(fitsCanvas({ width: 4096, height: 4096 })).toBe(true);
    expect(fitsCanvas({ width: 4097, height: 4096 })).toBe(false); // > 16.7 MP
    expect(fitsCanvas({ width: 16385, height: 10 })).toBe(false); // > 16 384 px side
  });
});

describe("crop rectangles", () => {
  const bounds = { width: 400, height: 300 };

  it("clamps into the image with whole pixels", () => {
    expect(clampRect({ x: -10, y: 290.4, width: 50.6, height: 20 }, bounds)).toEqual({ x: 0, y: 280, width: 51, height: 20 });
    expect(clampRect({ x: 0, y: 0, width: 999, height: 0 }, bounds)).toEqual({ x: 0, y: 0, width: 400, height: 1 });
  });

  it("centres the largest rectangle of a ratio", () => {
    expect(centredRect(bounds, null)).toEqual({ x: 0, y: 0, width: 400, height: 300 });
    expect(centredRect(bounds, 1)).toEqual({ x: 50, y: 0, width: 300, height: 300 });
    expect(centredRect(bounds, 16 / 9)).toEqual({ x: 0, y: 38, width: 400, height: 225 });
  });

  it("resizes around the centre keeping a ratio", () => {
    expect(withAspect({ x: 100, y: 100, width: 100, height: 10 }, 1, bounds)).toEqual({ x: 100, y: 55, width: 100, height: 100 });
    expect(withAspect({ x: 0, y: 0, width: 1000, height: 1 }, 1, bounds)).toEqual({ x: 100, y: 0, width: 300, height: 300 });
  });
});

describe("area rectangles", () => {
  const bounds = { width: 100, height: 50 };
  const r = { x: 10, y: 10, width: 20, height: 10 };
  it("moves and resizes from a corner, inside the image", () => {
    expect(dragRect(r, "move", 5, -3, bounds)).toEqual({ x: 15, y: 7, width: 20, height: 10 });
    expect(dragRect(r, "move", 500, 500, bounds)).toEqual({ x: 80, y: 40, width: 20, height: 10 });
    expect(dragRect(r, "se", 5, 5, bounds)).toEqual({ x: 10, y: 10, width: 25, height: 15 });
    expect(dragRect(r, "nw", -20, -20, bounds)).toEqual({ x: 0, y: 0, width: 30, height: 20 });
    // Dragged past the opposite corner, a rectangle stays one pixel wide.
    expect(dragRect(r, "ne", -50, 30, bounds)).toEqual({ x: 10, y: 19, width: 1, height: 1 });
    expect(dragRect(r, "sw", 3, 500, bounds)).toEqual({ x: 13, y: 10, width: 17, height: 40 });
  });
  it("spans two points in either order, clipped to the image", () => {
    expect(rectBetween(30, 40, 10.4, 5.6, bounds)).toEqual({ x: 10, y: 6, width: 20, height: 34 });
    expect(rectBetween(-10, -10, 200, 200, bounds)).toEqual({ x: 0, y: 0, width: 100, height: 50 });
    expect(rectBetween(5, 5, 5, 5, bounds)).toEqual({ x: 5, y: 5, width: 1, height: 1 });
  });
});

describe("outputFileName", () => {
  it("swaps the extension and adds a suffix", () => {
    expect(outputFileName("holiday.jpeg", "png")).toBe("holiday.png");
    expect(outputFileName("scan.final.PNG", "jpeg", "-compressed")).toBe("scan.final-compressed.jpg");
    expect(outputFileName(".jpg", "webp")).toBe("image.webp");
  });
});
