import { describe, expect, it } from "vitest";
import {
  ANCHORS,
  anchoredCentre,
  contrastColor,
  fontPx,
  logoSize,
  marginPx,
  MAX_TILES,
  overlayFormat,
  rotatedBounds,
  textLines,
  tileCentres,
} from "@/tools/image/overlay";

const IMG = { width: 1000, height: 500 };

describe("overlay sizes", () => {
  it("sizes text and margins from the shorter side", () => {
    expect(fontPx(IMG, 10)).toBe(50);
    expect(fontPx({ width: 500, height: 1000 }, 10)).toBe(50);
    expect(fontPx({ width: 4, height: 4 }, 1)).toBe(1);
    expect(marginPx(IMG, 4)).toBe(20);
    expect(marginPx(IMG, 0)).toBe(0);
  });

  it("sizes a logo by image width and keeps its ratio", () => {
    expect(logoSize(IMG, { width: 200, height: 100 }, 20)).toEqual({ width: 200, height: 100 });
    expect(logoSize(IMG, { width: 100, height: 300 }, 10)).toEqual({ width: 100, height: 300 });
  });

  it("computes rotated bounds", () => {
    const r = rotatedBounds({ width: 100, height: 20 }, 90);
    expect(r.width).toBeCloseTo(20);
    expect(r.height).toBeCloseTo(100);
    const d = rotatedBounds({ width: 100, height: 100 }, 45);
    expect(d.width).toBeCloseTo(141.42, 1);
    expect(rotatedBounds({ width: 100, height: 20 }, 0)).toEqual({ width: 100, height: 20 });
  });
});

describe("anchoredCentre", () => {
  const box = { width: 100, height: 40 };
  it("places the box at each of the nine anchors inside the margin", () => {
    const at = Object.fromEntries(ANCHORS.map((a) => [a, anchoredCentre(IMG, box, a, 10)]));
    expect(at["top-left"]).toEqual({ x: 60, y: 30 });
    expect(at.top).toEqual({ x: 500, y: 30 });
    expect(at["top-right"]).toEqual({ x: 940, y: 30 });
    expect(at.left).toEqual({ x: 60, y: 250 });
    expect(at.center).toEqual({ x: 500, y: 250 });
    expect(at["bottom-right"]).toEqual({ x: 940, y: 470 });
    expect(at.bottom).toEqual({ x: 500, y: 470 });
  });

  it("centres a box that does not fit on that axis", () => {
    expect(anchoredCentre(IMG, { width: 1200, height: 40 }, "bottom-right", 10)).toEqual({ x: 500, y: 470 });
    expect(anchoredCentre(IMG, { width: 100, height: 490 }, "top-left", 10)).toEqual({ x: 60, y: 250 });
  });
});

describe("tileCentres", () => {
  it("covers the whole image with copies that touch it", () => {
    const box = { width: 100, height: 50 };
    const tiles = tileCentres(IMG, box, 20);
    expect(tiles.length).toBeGreaterThan(20);
    for (const t of tiles) {
      expect(t.x + 50).toBeGreaterThan(0);
      expect(t.x - 50).toBeLessThan(IMG.width);
      expect(t.y + 25).toBeGreaterThan(0);
      expect(t.y - 25).toBeLessThan(IMG.height);
    }
    // Every corner is within one step (box + gap) of a copy.
    for (const [px, py] of [[0, 0], [999, 0], [0, 499], [999, 499], [500, 250]] as const) {
      expect(tiles.some((t) => Math.abs(t.x - px) <= 120 && Math.abs(t.y - py) <= 70)).toBe(true);
    }
    // The centre row includes the image centre.
    expect(tiles).toContainEqual({ x: 500, y: 250 });
  });

  it("stops at MAX_TILES", () => {
    expect(tileCentres({ width: 10000, height: 10000 }, { width: 1, height: 1 }, 0)).toHaveLength(MAX_TILES);
  });
});

describe("text and colours", () => {
  it("splits lines and trims the ends", () => {
    expect(textLines("  \n© 2026 Ada  \r\nPhoto\n\n")).toEqual(["© 2026 Ada", "Photo"]);
    expect(textLines("a\n\nb")).toEqual(["a", "", "b"]);
    expect(textLines("   ")).toEqual([]);
  });

  it("picks a contrasting outline", () => {
    expect(contrastColor("#ffffff")).toBe("#000000");
    expect(contrastColor("#ffeb3b")).toBe("#000000");
    expect(contrastColor("#000000")).toBe("#ffffff");
    expect(contrastColor("#1e40af")).toBe("#ffffff");
    expect(contrastColor("bad")).toBe("#000000");
  });

  it("keeps JPG and WebP, turns the rest into PNG", () => {
    expect(overlayFormat("jpeg")).toBe("jpeg");
    expect(overlayFormat("webp")).toBe("webp");
    expect(overlayFormat("png")).toBe("png");
    expect(overlayFormat("gif")).toBe("png");
    expect(overlayFormat("bmp")).toBe("png");
    expect(overlayFormat("avif")).toBe("png");
  });
});
