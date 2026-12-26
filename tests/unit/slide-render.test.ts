import { describe, expect, it } from "vitest";
import type { PptxParagraph } from "@/tools/office/pptx-writer";
import { arcCurves, outlineBounds, parseOutline, parseSvgPath, PRESET_OF_ODF_TYPE, PRESET_SHAPES, scaleOutline, serializeOutline } from "@/tools/office/shape-geometry";
import { fontStack, layoutText, numberLabel, slidePictures } from "@/tools/office/slide-render";

/** Every character 10 pixels wide at any font. */
const measure = (text: string) => text.length * 10;
/** One EMU per pixel / 12 700: a 10 pt run is 10 pixels tall. */
const scale = 1 / 12_700;
const para = (text: string, extra: Partial<PptxParagraph> = {}): PptxParagraph => ({ runs: [{ text, size: 10 }], ...extra });
const lineTexts = (laid: ReturnType<typeof layoutText>) => laid.lines.map((l) => l.pieces.map((p) => p.text).join(""));

describe("shape outlines", () => {
  it("parses every preset into closed subpaths inside its box", () => {
    for (const [name, [type, path]] of Object.entries(PRESET_SHAPES)) {
      const paths = parseOutline(path);
      expect(paths.length, name).toBeGreaterThan(0);
      const b = outlineBounds(paths);
      // Callouts reach below the box with their pointer, and curves' handles may stick out a little.
      expect(b.x, name).toBeGreaterThanOrEqual(-1);
      expect(b.y, name).toBeGreaterThanOrEqual(-1);
      expect(b.x + b.w, name).toBeLessThanOrEqual(21601);
      expect(b.y + b.h, name).toBeLessThanOrEqual(name.includes("Callout") ? 24301 : 21601);
      expect(PRESET_OF_ODF_TYPE[type], name).toBeDefined();
    }
  });

  it("maps ODF types back to presets, with LibreOffice's other names", () => {
    expect(PRESET_OF_ODF_TYPE["round-rectangle"]).toBe("roundRect");
    expect(PRESET_OF_ODF_TYPE["flowchart-decision"]).toBe("flowChartDecision");
    expect(PRESET_OF_ODF_TYPE.circle).toBe("ellipse");
    expect(PRESET_OF_ODF_TYPE.rectangle).toBe("rect");
    expect(PRESET_OF_ODF_TYPE["ooxml-heptagon"]).toBe("heptagon");
  });

  it("reads quarter ellipses, whole ellipses and subpath flags", () => {
    const [round] = parseOutline("M 0 10 X 10 0 L 20 0 N");
    // X starts across: the first handle runs along the x axis, the second ends straight down onto the point.
    expect(round!.commands[1]).toMatchObject({ op: "C", x1: expect.closeTo(5.52, 2), y1: 10, x2: 10, y2: expect.closeTo(5.52, 2), x: 10, y: 0 });
    const [circle] = parseOutline("U 10 10 10 10 0 360 Z N");
    expect(circle!.commands.filter((c) => c.op === "C")).toHaveLength(4);
    expect(circle!.commands[0]).toMatchObject({ op: "M", x: 20, y: 10 });
    const can = parseOutline(PRESET_SHAPES.can![1]);
    expect(can.map((p) => p.fill)).toEqual([true, false]);
  });

  it("turns SVG paths into lines and curves, arcs and relative moves included", () => {
    const [p] = parseSvgPath("m10 10 h20 v20 H10 z");
    expect(p!.commands).toEqual([{ op: "M", x: 10, y: 10 }, { op: "L", x: 30, y: 10 }, { op: "L", x: 30, y: 30 }, { op: "L", x: 10, y: 30 }, { op: "Z" }]);
    const [arc] = parseSvgPath("M0 50 A50 50 0 0 1 100 50");
    const end = arc!.commands.at(-1)!;
    expect(end).toMatchObject({ op: "C" });
    if (end.op === "C") {
      expect(end.x).toBeCloseTo(100);
      expect(end.y).toBeCloseTo(50);
    }
    // The half circle goes over the top (y = 0), not under.
    expect(outlineBounds([arc!]).y).toBeLessThan(1);
    const [quad] = parseSvgPath("M0 0Q50 100 100 0T200 0");
    expect(quad!.commands).toHaveLength(3);
  });

  it("follows DrawingML arcs from the current point", () => {
    const arc = arcCurves(400, 300, 200, 100, 0, -180);
    expect(arc).toHaveLength(2);
    const last = arc.at(-1)!;
    if (last.op === "C") expect([last.x, last.y].map((v) => Math.round(v))).toEqual([0, 300]);
  });

  it("scales outlines to the 21600 box and writes them back", () => {
    const paths = scaleOutline(parseSvgPath("M0 2000L2000 0 4000 2000Z"), 0, 0, 4000, 2000);
    expect(serializeOutline(paths)).toBe("M 0 21600 L 10800 0 L 21600 21600 Z N");
    expect(serializeOutline(parseOutline("M 0 0 L 5 5 F N"))).toBe("M 0 0 L 5 5 F N");
  });
});

describe("text layout", () => {
  it("wraps words at the width and keeps long words whole where they fit", () => {
    const laid = layoutText([para("one two three four")], measure, { scale, width: 105, defaultFont: "Arial" });
    expect(lineTexts(laid)).toEqual(["one two", "three four"]);
    expect(laid.lines[1]!.baseline).toBeGreaterThan(laid.lines[0]!.baseline);
    expect(laid.height).toBeCloseTo(24);
  });

  it("splits a word wider than the line", () => {
    const laid = layoutText([para("abcdefghij")], measure, { scale, width: 40, defaultFont: "Arial" });
    expect(lineTexts(laid)).toEqual(["abcd", "efgh", "ij"]);
  });

  it("aligns lines and breaks them at line breaks", () => {
    const laid = layoutText([para("ab\ncd", { align: "r" })], measure, { scale, width: 100, defaultFont: "Arial" });
    expect(lineTexts(laid)).toEqual(["ab", "cd"]);
    expect(laid.lines[0]!.pieces[0]!.x).toBe(80);
    const centred = layoutText([para("ab", { align: "ctr" })], measure, { scale, width: 100, defaultFont: "Arial" });
    expect(centred.lines[0]!.pieces[0]!.x).toBe(40);
  });

  it("hangs bullets and counts numbered paragraphs, restarting after a gap in the list", () => {
    const indent = { indent: 30 * 12_700, firstLine: -30 * 12_700 };
    const laid = layoutText(
      [
        para("first", { ...indent, bullet: { numbered: "arabicPeriod" } }),
        para("second", { ...indent, bullet: { numbered: "arabicPeriod" } }),
        para("sub", { ...indent, level: 1, bullet: { numbered: "alphaLcParenR", start: 3 } }),
        para("third", { ...indent, bullet: { numbered: "arabicPeriod" } }),
        para("plain"),
        para("again", { ...indent, bullet: { numbered: "arabicPeriod" } }),
        para("dot", { ...indent, bullet: { char: "•" } }),
      ],
      measure,
      { scale, width: 500, defaultFont: "Arial" },
    );
    expect(laid.lines.map((l) => l.pieces[0]!.text)).toEqual(["1.", "2.", "c)", "3.", "plain", "1.", "•"]);
    // The label sits at the first-line indent and the text at the left indent.
    expect(laid.lines[0]!.pieces.map((p) => p.x)).toEqual([0, 30]);
  });

  it("spaces paragraphs and lines as asked", () => {
    const laid = layoutText([para("a"), para("b", { spaceBefore: 6, lineSpacingPct: 150 })], measure, { scale, width: 100, defaultFont: "Arial" });
    expect(laid.lines[1]!.baseline - laid.lines[0]!.baseline).toBeCloseTo(12 * 0.2 + 6 + 18 * 0.8);
    const exact = layoutText([para("a"), para("b")], measure, { scale, width: 100, defaultFont: "Arial", lineSpacing: 20 });
    expect(exact.height).toBeCloseTo(40);
  });

  it("raises superscript and keeps run looks", () => {
    const laid = layoutText([{ runs: [{ text: "x", size: 10 }, { text: "2", size: 10, baseline: 30, bold: true, color: "FF0000" }] }], measure, { scale, width: 100, defaultFont: "Arial" });
    const sup = laid.lines[0]!.pieces[1]!;
    expect(sup).toMatchObject({ text: "2", color: "FF0000", rise: 3 });
    expect(sup.font).toContain("bold");
  });
});

describe("labels and fonts", () => {
  it("writes numbers in each scheme", () => {
    expect(numberLabel("arabicPeriod", 3)).toBe("3.");
    expect(numberLabel("arabicParenR", 3)).toBe("3)");
    expect(numberLabel("alphaUcPeriod", 28)).toBe("AB.");
    expect(numberLabel("romanLcParenBoth", 14)).toBe("(xiv)");
    expect(numberLabel("romanUcPeriod", 1994)).toBe("MCMXCIV.");
    expect(numberLabel("circleNumDbPlain", 2)).toBe("②");
  });

  it("adds look-alike fonts and a generic family", () => {
    expect(fontStack("Calibri")).toBe('"Calibri", Carlito, sans-serif');
    expect(fontStack("Times New Roman")).toContain("serif");
    expect(fontStack("Consolas")).toMatch(/monospace$/);
    expect(fontStack(undefined)).toBe("sans-serif");
  });

  it("lists the pictures a slide needs", () => {
    expect(slidePictures({ background: "bg.png", shapes: [{ type: "picture", x: 0, y: 0, w: 1, h: 1, media: "a.png" }] })).toEqual(["bg.png", "a.png"]);
  });
});
