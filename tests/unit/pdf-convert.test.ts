import { describe, expect, it } from "vitest";
import { MAX_CANVAS_PIXELS, MAX_CANVAS_SIDE, pageFileName, planRender } from "@/tools/pdf/convert/render-scale";
import { hasNoText, joinPages, pageText } from "@/tools/pdf/convert/text";

describe("planRender", () => {
  it("renders an A4 page at the requested DPI", () => {
    const p = planRender(595.28, 841.89, 150);
    expect(p.downscaled).toBe(false);
    expect(p.scale).toBeCloseTo(150 / 72, 9);
    expect([p.width, p.height]).toEqual([1240, 1754]);
    expect(planRender(595.28, 841.89, 300)).toMatchObject({ width: 2480, height: 3508, downscaled: false });
  });

  it("scales oversized pages down to what browsers can allocate", () => {
    const a0 = planRender(2383.94, 3370.39, 300); // A0 at 300 DPI would be ~140 MP
    expect(a0.downscaled).toBe(true);
    expect(a0.width * a0.height).toBeLessThanOrEqual(MAX_CANVAS_PIXELS);
    const strip = planRender(20000, 100, 72); // a 278-inch banner
    expect(strip.downscaled).toBe(true);
    expect(strip.width).toBeLessThanOrEqual(MAX_CANVAS_SIDE);
  });
});

describe("pageFileName", () => {
  it("pads page numbers so files sort in page order", () => {
    expect(pageFileName("report", 7, 12, ".png")).toBe("report-07.png");
    expect(pageFileName("report", 7, 9, ".png")).toBe("report-7.png");
    expect(pageFileName("report", 42, 100, ".png")).toBe("report-042.png");
  });
});

describe("pageText", () => {
  it("joins runs, breaking lines where PDF.js marks an end of line", () => {
    const runs = [
      { str: "Hello", hasEOL: false },
      { str: " ", hasEOL: false },
      { str: "world  ", hasEOL: true },
      { str: "Second line", hasEOL: true },
    ];
    expect(pageText(runs)).toBe("Hello world\nSecond line");
  });

  it("drops control characters and blank edges but keeps inner blank lines", () => {
    expect(pageText([{ str: "\n\nA\u0001", hasEOL: true }, { str: "", hasEOL: true }, { str: "B\r\nC" }])).toBe("A\n\nB\nC");
  });
});

describe("joinPages", () => {
  const pages = [
    { page: 1, text: "One" },
    { page: 3, text: "Three\n" },
  ];

  it("separates pages with a blank line", () => {
    expect(joinPages(pages)).toBe("One\n\nThree\n");
  });

  it("adds localized page markers when asked", () => {
    expect(joinPages(pages, (n) => `--- Page ${n} ---`)).toBe("--- Page 1 ---\nOne\n\n--- Page 3 ---\nThree\n");
  });

  it("detects documents without any text", () => {
    expect(hasNoText([{ page: 1, text: " \n" }])).toBe(true);
    expect(hasNoText(pages)).toBe(false);
  });
});
