import { describe, expect, it } from "vitest";
import { applyAdjustment, applyFilter, cornerRadius, framedSize, frameRects, orientMatrix, rotatedSize, type Rotation } from "@/tools/image/shared/filters";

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

describe("adjustments", () => {
  const img = (px: number[], width: number, height: number) => ({ data: new Uint8ClampedArray(px), width, height });

  it("brightness, contrast and saturation follow the CSS filter formulas", () => {
    const b = img([100, 200, 50, 255], 1, 1);
    applyAdjustment(b, { kind: "brightness", amount: 50 });
    expect([...b.data]).toEqual([150, 255, 75, 255]);
    const c = img([100, 200, 128, 9], 1, 1);
    applyAdjustment(c, { kind: "contrast", amount: -50 });
    expect([...c.data]).toEqual([114, 164, 128, 9]);
    const s = img([255, 0, 0, 255], 1, 1);
    applyAdjustment(s, { kind: "saturation", amount: -100 });
    expect([...s.data]).toEqual([54, 54, 54, 255]);
    const dark = img([10, 20, 30, 255], 1, 1);
    applyAdjustment(dark, { kind: "brightness", amount: -100 });
    expect([...dark.data]).toEqual([0, 0, 0, 255]);
  });

  it("blurs an edge into a smooth ramp and leaves flat areas alone", () => {
    const w = 40;
    const px: number[] = [];
    for (let x = 0; x < w; x++) px.push(...(x < 20 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
    const im = img(px, w, 1);
    applyAdjustment(im, { kind: "blur", radius: 6 });
    const red = (x: number) => im.data[x * 4]!;
    expect(red(0)).toBe(0);
    expect(red(39)).toBe(255);
    expect(red(19)).toBeGreaterThan(60);
    expect(red(20)).toBeLessThan(195);
    for (let x = 1; x < w; x++) expect(red(x)).toBeGreaterThanOrEqual(red(x - 1));
  });

  it("weights blur by alpha, so transparent black doesn't darken an edge", () => {
    const im = img([0, 0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 255, 255, 0, 0, 255], 4, 1);
    applyAdjustment(im, { kind: "blur", radius: 2 });
    for (let x = 0; x < 4; x++) {
      expect(im.data[x * 4]).toBeGreaterThan(250);
      expect(im.data[x * 4 + 1]).toBe(0);
    }
    expect(im.data[3]).toBeLessThan(im.data[15]!);
  });

  it("pixelates into block averages, including partial blocks at the edges", () => {
    const im = img([0, 0, 0, 255, 100, 100, 100, 255, 200, 200, 200, 255], 3, 1);
    applyAdjustment(im, { kind: "pixelate", size: 2 });
    expect([...im.data]).toEqual([50, 50, 50, 255, 50, 50, 50, 255, 200, 200, 200, 255]);
  });
});

describe("adjusting chosen areas", () => {
  /** A 12×8 image with a distinct value in every pixel's red channel. */
  const picture = () => {
    const data = new Uint8ClampedArray(12 * 8 * 4);
    for (let i = 0; i < 12 * 8; i++) data.set([(i * 37) % 256, 0, 0, 255], i * 4);
    return { data, width: 12, height: 8 };
  };
  const red = (img: { data: Uint8ClampedArray; width: number }, x: number, y: number) => img.data[(y * img.width + x) * 4]!;
  const changed = (a: ReturnType<typeof picture>, b: ReturnType<typeof picture>) => {
    const out: string[] = [];
    for (let y = 0; y < 8; y++) for (let x = 0; x < 12; x++) if (red(a, x, y) !== red(b, x, y)) out.push(`${x},${y}`);
    return out;
  };

  it("blurs only inside the areas, taking in the pixels around them as a whole-image blur does", () => {
    const img = picture();
    applyAdjustment(img, { kind: "blur", radius: 2 }, [{ x: 3, y: 2, width: 4, height: 3 }]);
    const inside = changed(picture(), img);
    expect(inside.length).toBeGreaterThan(8);
    expect(inside.every((p) => { const [x, y] = p.split(",").map(Number); return x! >= 3 && x! < 7 && y! >= 2 && y! < 5; })).toBe(true);
    const whole = picture();
    applyAdjustment(whole, { kind: "blur", radius: 2 });
    for (let y = 2; y < 5; y++) for (let x = 3; x < 7; x++) expect(red(img, x, y)).toBe(red(whole, x, y));
  });

  it("pixelates in blocks from each area's corner, clipped to the image", () => {
    const img = picture();
    const p0 = picture();
    applyAdjustment(img, { kind: "pixelate", size: 2 }, [{ x: 9, y: 5, width: 10, height: 10 }, { x: 1, y: 1, width: 2, height: 2 }]);
    const inAreas = (x: number, y: number) => (x >= 9 && y >= 5) || (x >= 1 && x < 3 && y >= 1 && y < 3);
    expect(changed(p0, img).every((p) => inAreas(...(p.split(",").map(Number) as [number, number])))).toBe(true);
    const near = (v: number, ...ps: [number, number][]) => Math.abs(v - ps.reduce((a, [x, y]) => a + red(p0, x, y), 0) / ps.length) <= 1;
    // Blocks start at the area's corner (1, 1), not at the image's.
    for (const [x, y] of [[1, 1], [2, 2]] as const) expect(near(red(img, x, y), [1, 1], [2, 1], [1, 2], [2, 2])).toBe(true);
    // From (9, 5): a block of 2×2, a block cut to 1 column at x = 11, and the image's last row a block of its own.
    expect(near(red(img, 10, 6), [9, 5], [10, 5], [9, 6], [10, 6])).toBe(true);
    expect(near(red(img, 11, 5), [11, 5], [11, 6])).toBe(true);
    expect(near(red(img, 9, 7), [9, 7], [10, 7])).toBe(true);
    expect(red(img, 0, 0)).toBe(red(p0, 0, 0));
  });

  it("ignores areas outside the image and leaves other adjustments to the whole image", () => {
    const img = picture();
    applyAdjustment(img, { kind: "blur", radius: 3 }, [{ x: 20, y: 0, width: 5, height: 5 }, { x: 2, y: 2, width: 0, height: 4 }]);
    expect(changed(picture(), img)).toEqual([]);
    applyAdjustment(img, { kind: "pixelate", size: 4 }, []);
    expect(changed(picture(), img)).toEqual([]);
  });
});

describe("corners and frames", () => {
  it("measures corner radius on the shorter side, at most half of it", () => {
    expect(cornerRadius({ width: 200, height: 100 }, 10)).toBe(10);
    expect(cornerRadius({ width: 200, height: 100 }, 50)).toBe(50);
    expect(cornerRadius({ width: 200, height: 100 }, 80)).toBe(50);
    expect(cornerRadius({ width: 3, height: 3 }, 0)).toBe(0);
  });

  it("frames an image with four rectangles that tile the border exactly", () => {
    expect(framedSize({ width: 10, height: 6 }, 2)).toEqual({ width: 14, height: 10 });
    const rects = frameRects({ width: 10, height: 6 }, 2);
    expect(rects).toEqual([
      [0, 0, 14, 2],
      [0, 8, 14, 2],
      [0, 2, 2, 6],
      [12, 2, 2, 6],
    ]);
    const area = rects.reduce((n, [, , w, h]) => n + w * h, 0);
    expect(area).toBe(14 * 10 - 10 * 6);
  });
});
