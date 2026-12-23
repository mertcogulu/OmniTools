import { describe, expect, it } from "vitest";
import { clampSize, fontSize, placeholderLabel, placeholderSvg, type PlaceholderOptions } from "@/tools/image/placeholder";

const base: PlaceholderOptions = { width: 800, height: 600, background: "#cccccc", foreground: "#333333", text: "" };

describe("placeholder images", () => {
  it("labels with the size by default, or the text given (up to 10 lines)", () => {
    expect(placeholderLabel(base)).toEqual(["800 × 600"]);
    expect(placeholderLabel({ ...base, text: "  Hero\nimage " })).toEqual(["Hero", "image"]);
    expect(placeholderLabel({ ...base, text: Array.from({ length: 12 }, (_, i) => `L${i}`).join("\n") })).toHaveLength(10);
  });

  it("fits the text: limited by width for long labels and by height for wide banners", () => {
    // 9 characters across 800 px: 800 * 0.9 / (9 * 0.6) = 133.
    expect(fontSize(base)).toBe(133);
    // A 728 × 90 banner: half of 90 / 1.2 = 37.
    expect(fontSize({ ...base, width: 728, height: 90 })).toBe(37);
    expect(fontSize({ ...base, width: 1, height: 1 })).toBe(1);
    expect(fontSize({ ...base, width: 8000, height: 8000, text: "x" })).toBe(400);
  });

  it("writes an SVG with the exact size, colours and escaped text", () => {
    const svg = placeholderSvg({ ...base, text: "<Logo & co>" });
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="800" height="600" viewBox="0 0 800 600">/);
    expect(svg).toContain('fill="#cccccc"');
    expect(svg).toContain('fill="#333333"');
    expect(svg).toContain("&lt;Logo &amp; co&gt;");
  });

  it("clamps sizes to whole pixels from 1 to 8000", () => {
    expect(clampSize(0)).toBe(1);
    expect(clampSize(12.6)).toBe(13);
    expect(clampSize(99999)).toBe(8000);
    expect(clampSize(Number.NaN)).toBe(1);
  });
});
