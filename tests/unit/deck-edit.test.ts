import { describe, expect, it } from "vitest";
import type { PptxParagraph, PptxSlide, PptxTable, PptxTextBox } from "@/tools/office/pptx-writer";
import { cellAt, tableLayout } from "@/tools/office/slide-render";
import {
  addShape,
  alignBox,
  boxHas,
  boxSize,
  cellOf,
  colorBox,
  copySlide,
  deleteSlide,
  freeMediaKey,
  htmlToParagraphs,
  replaceCell,
  insertSlide,
  layoutSlide,
  mainFont,
  MIN_BOX,
  moveBy,
  moveSlide,
  newDeck,
  paragraphsToHtml,
  pictureAt,
  plainText,
  resize,
  restack,
  shapeAt,
  stepSize,
  toggleBox,
  toggleBullets,
  visibleShapes,
  WIDE,
} from "@/tools/office/slides/deck-edit";

const text = (paragraphs: PptxParagraph[], extra: Partial<PptxTextBox> = {}): PptxTextBox => ({ type: "text", x: 100, y: 200, w: 3000, h: 1000, paragraphs, ...extra });
const PARAS: PptxParagraph[] = [
  { runs: [{ text: "Quarterly ", size: 28, bold: true, font: "Georgia" }, { text: "results & <plans>", size: 28, color: "C00000" }], align: "ctr" },
  { runs: [{ text: "Revenue\nup", size: 20 }], bullet: { char: "\u2022" }, indent: 342900, firstLine: -342900 },
  { runs: [{ text: "First", size: 20 }], bullet: { numbered: "arabicPeriod" } },
  { runs: [{ text: "Second", size: 20, italic: true }], bullet: { numbered: "arabicPeriod" } },
  { runs: [], size: 20 },
];
/** Pixels per EMU at which 1 pt is 2 px. */
const SCALE = 2 / 12_700;

describe("deck edits", () => {
  it("makes new slides from layouts, proportionate to the slide", () => {
    const deck = newDeck();
    expect(deck).toMatchObject({ width: WIDE.width, height: WIDE.height });
    expect(deck.slides).toHaveLength(1);
    const [title, subtitle] = deck.slides[0]!.shapes as PptxTextBox[];
    expect(title).toMatchObject({ type: "text", title: true, anchor: "b", wrap: true, paragraphs: [{ runs: [], size: 54, align: "ctr" }] });
    expect(subtitle!.paragraphs[0]!.size).toBe(24);
    const content = layoutSlide({ width: 9_144_000, height: 6_858_000 }, "content");
    expect((content.shapes[1] as PptxTextBox).paragraphs[0]).toMatchObject({ bullet: { char: "\u2022" }, size: 24 });
    // A small portrait deck gets smaller text.
    expect((layoutSlide({ width: 3_429_000, height: 3_429_000 }, "content").shapes[0] as PptxTextBox).paragraphs[0]!.size).toBe(20);
    expect(layoutSlide(WIDE, "blank").shapes).toEqual([]);
  });

  it("adds, copies, moves and deletes slides without changing the old deck", () => {
    const deck = { ...WIDE, media: new Map(), slides: ["a", "b", "c"].map((t): PptxSlide => ({ shapes: [text([{ runs: [{ text: t, size: 18 }] }])] })) };
    const names = (d: typeof deck) => d.slides.map((s) => plainText((s.shapes[0] as PptxTextBox).paragraphs));
    expect(names(moveSlide(deck, 0, 2))).toEqual(["b", "c", "a"]);
    expect(names(moveSlide(deck, 2, 0))).toEqual(["c", "a", "b"]);
    expect(moveSlide(deck, 1, 5)).toBe(deck);
    expect(names(deleteSlide(deck, 1))).toEqual(["a", "c"]);
    const copy = copySlide(deck.slides[0]!);
    (copy.shapes[0] as PptxTextBox).paragraphs[0]!.runs[0]!.text = "changed";
    expect(names(insertSlide(deck, 1, copy))).toEqual(["a", "changed", "b", "c"]);
    expect(names(deck)).toEqual(["a", "b", "c"]);
  });

  it("restacks shapes", () => {
    const slide: PptxSlide = { shapes: [text([], { x: 1 }), text([], { x: 2 }), text([], { x: 3 })] };
    const r = restack(slide, 0, 1);
    expect(r.index).toBe(1);
    expect(r.slide.shapes.map((s) => s.x)).toEqual([2, 1, 3]);
    expect(restack(slide, 2, 1)).toEqual({ slide, index: 2 });
    expect(addShape(slide, text([], { x: 4 })).shapes).toHaveLength(4);
  });

  it("moves and resizes shapes from every handle", () => {
    const s = text([], { x: 1000, y: 2000, w: 400_000, h: 200_000 });
    expect(moveBy(s, 10.4, -20.6)).toMatchObject({ x: 1010, y: 1979, w: 400_000 });
    expect(resize(s, "e", 100_000, 50)).toMatchObject({ x: 1000, w: 500_000, h: 200_000 });
    expect(resize(s, "w", 100_000, 0)).toMatchObject({ x: 101_000, w: 300_000 });
    expect(resize(s, "n", 0, -50_000)).toMatchObject({ y: -48_000, h: 250_000 });
    expect(resize(s, "se", 100_000, 100_000)).toMatchObject({ w: 500_000, h: 300_000 });
    // Edges never cross.
    expect(resize(s, "w", 1_000_000, 0)).toMatchObject({ x: 1000 + 400_000 - MIN_BOX, w: MIN_BOX });
    // From a corner with the ratio kept, the larger change wins.
    expect(resize(s, "nw", -200_000, -10_000, true)).toMatchObject({ x: -199_000, y: -98_000, w: 600_000, h: 300_000 });
    const table: PptxTable = { type: "table", x: 0, y: 0, w: 300_000, h: 200_000, columns: [100_000, 200_000], rows: [{ height: 200_000, cells: [] }] };
    expect(resize(table, "se", 300_000, 200_000)).toMatchObject({ w: 600_000, h: 400_000, columns: [200_000, 400_000], rows: [{ height: 400_000 }] });
    expect(resize({ type: "line", x: 0, y: 0, w: 500_000, h: 0, color: "000000", width: 12700 }, "s", 0, -100)).toMatchObject({ h: 0 });
  });

  it("places new pictures and shapes in the middle", () => {
    const deck = newDeck();
    const p = pictureAt(deck, "k", 2000, 1000, deck.width / 2, deck.height / 2, "chart");
    expect(p.w).toBeLessThanOrEqual(deck.width * 0.6);
    expect(p.w / p.h).toBeCloseTo(2, 3);
    expect(p.x + p.w / 2).toBeCloseTo(deck.width / 2, -1);
    // Small pictures stay their size (96 dpi), not blown up.
    expect(pictureAt(deck, "k", 100, 50, 0, 0)).toMatchObject({ w: 952_500, h: 476_250 });
    expect(shapeAt(deck, "ellipse", 0, 0)).toMatchObject({ geometry: "ellipse", fill: "4472C4", anchor: "ct\u0072" });
    const media = new Map([["ppt/media/edit1.png", new Uint8Array()]]);
    expect(freeMediaKey(media, "png")).toBe("ppt/media/edit2.png");
  });

  it("formats whole text boxes", () => {
    const box = text(PARAS);
    expect(boxSize(box)).toBe(28);
    expect(boxHas(box, "bold")).toBe(false);
    const bold = toggleBox(box, "bold");
    expect(boxHas(bold, "bold")).toBe(true);
    expect(boxHas(toggleBox(bold, "bold"), "bold")).toBe(false);
    expect(stepSize(box, 1).paragraphs.map((p) => p.runs[0]?.size ?? p.size)).toEqual([32, 24, 24, 24, 24]);
    expect(stepSize(box, -1).paragraphs[0]!.runs[0]!.size).toBe(24);
    expect(colorBox(box, "00B050").paragraphs.flatMap((p) => p.runs.map((r) => r.color))).toEqual(Array(5).fill("00B050"));
    expect(alignBox(box, "r").paragraphs.every((p) => p.align === "r")).toBe(true);
    const plain = text([{ runs: [{ text: "a", size: 18 }] }, { runs: [{ text: "b", size: 18 }] }]);
    const bulleted = toggleBullets(plain, false);
    expect(bulleted.paragraphs.every((p) => p.bullet && "char" in p.bullet && p.firstLine === -342_900)).toBe(true);
    expect(toggleBullets(bulleted, false).paragraphs.every((p) => !p.bullet && !p.indent)).toBe(true);
    expect(toggleBullets(bulleted, true).paragraphs.every((p) => p.bullet && "numbered" in p.bullet)).toBe(true);
  });

  it("leaves out boxes that show nothing when saving", () => {
    const slide: PptxSlide = { shapes: [text([{ runs: [], size: 18 }]), text([{ runs: [{ text: " ", size: 18 }] }], { fill: "FF0000" }), text(PARAS)] };
    expect(visibleShapes(slide).shapes).toHaveLength(2);
    const kept: PptxSlide = { shapes: [text(PARAS)] };
    expect(visibleShapes(kept)).toBe(kept);
  });

  it("finds the deck's main font", () => {
    expect(mainFont([{ shapes: [text(PARAS)] }])).toBe("Georgia");
    expect(mainFont([])).toBe("Calibri");
  });
});

describe("editing text in place", () => {
  const html = paragraphsToHtml(PARAS, SCALE, "Calibri");

  it("draws paragraphs and runs as HTML", () => {
    expect(html).toContain('<div data-p="0" style="text-align:center;font-size:56px">');
    expect(html).toContain(`<span data-r="0:0" style="font-size:56px;font-family:'Georgia', sans-serif;font-weight:700">Quarterly </span>`);
    expect(html).toContain(`style="font-size:56px;font-family:'Calibri', sans-serif;color:#C00000">results &amp; &lt;plans&gt;</span>`);
    expect(html).toContain('data-bullet="\u2022 "');
    expect(html).toContain("padding-left:54px;text-indent:-54px");
    expect(html).toContain(">Revenue<br>up</span>");
    expect(html).toContain('data-bullet="1. "');
    expect(html).toContain('data-bullet="2. "');
    expect(html).toContain('<div data-p="4" style="text-align:left;font-size:40px"><br></div>');
    // Colours and fonts that aren't plain values never reach the style.
    const odd = paragraphsToHtml([{ runs: [{ text: "x", size: 10, color: "red;background:url(x)", font: "A;b:c" }] }], SCALE, "Calibri");
    expect(odd).not.toMatch(/red|url|A;b/);
  });

  it("reads back what it drew unchanged", () => {
    expect(htmlToParagraphs(html, PARAS, SCALE)).toEqual(PARAS);
  });

  it("reads typing, new paragraphs and formatting done in the page", () => {
    // What Chrome leaves after typing in the first run, pressing Enter in the middle of the
    // second (the paragraph and span are cloned), making a word bold, unbolding one and colouring
    // another, and joining two lines (a span without data-r, styled inline).
    const edited =
      '<div data-p="0" style="text-align:center;font-size:56px"><span data-r="0:0" style="font-weight:700">Yearly </span><span data-r="0:1" style="color:#C00000">results</span></div>' +
      '<div data-p="0" style="text-align:center;font-size:56px"><span data-r="0:1">&amp; <b>bold</b> <span style="font-weight: normal;">plans</span></span></div>' +
      '<div data-p="1"><span data-r="1:0">Revenue<br>up <font color="#00b050">green</font></span><span style="font-size: 40px; font-weight: 700;">joined</span><br></div>' +
      "loose&nbsp;&nbsp;text";
    expect(htmlToParagraphs(edited, PARAS, SCALE)).toEqual([
      { align: "ctr", runs: [{ text: "Yearly ", size: 28, bold: true, font: "Georgia" }, { text: "results", size: 28, color: "C00000" }] },
      { align: "ctr", runs: [{ text: "& ", size: 28, color: "C00000" }, { text: "bold", size: 28, color: "C00000", bold: true }, { text: " plans", size: 28, color: "C00000" }] },
      {
        bullet: { char: "\u2022" },
        indent: 342900,
        firstLine: -342900,
        runs: [{ text: "Revenue\nup ", size: 20 }, { text: "green", size: 20, color: "00B050" }, { text: "joined", size: 20, bold: true }],
      },
      { bullet: { char: "\u2022" }, indent: 342900, firstLine: -342900, runs: [{ text: "loose  text", size: 20 }] },
    ]);
  });

  it("keeps an emptied box as one empty paragraph", () => {
    expect(htmlToParagraphs("<br>", PARAS, SCALE)).toEqual([{ align: "ctr", runs: [], size: 28 }]);
    expect(htmlToParagraphs("", [], SCALE)).toEqual([{ runs: [], size: 18 }]);
  });

  it("finds, replaces and places table cells, merged ones included", () => {
    const p = (text: string): PptxParagraph[] => [{ runs: [{ text, size: 18 }] }];
    // Row 0: a cell spanning two columns, then one; row 1: three cells.
    const t: PptxTable = {
      type: "table",
      x: 0,
      y: 0,
      w: 3_000_000,
      h: 800_000,
      columns: [1_000_000, 1_000_000, 1_000_000],
      rows: [
        { height: 400_000, cells: [{ paragraphs: p("Wide"), span: 2 }, { paragraphs: [], merged: true }, { paragraphs: p("C") }] },
        { height: 400_000, cells: [{ paragraphs: p("A") }, { paragraphs: p("B") }, { paragraphs: [] }] },
      ],
    };
    // One cell per grid column; the one covered by the wide cell is marked merged.
    expect([cellAt(t, 0, 0), cellAt(t, 0, 1), cellAt(t, 0, 2), cellAt(t, 1, 2), cellAt(t, 2, 0)]).toEqual([0, -1, 2, 2, -1]);
    expect(cellOf(t, 0, 2)!.paragraphs).toEqual(p("C"));
    expect(cellOf(t, 0, 1)).toBeNull();
    const changed = replaceCell(t, 1, 2, (c) => ({ ...c, paragraphs: p("New") }));
    expect(changed.rows[1]!.cells[2]!.paragraphs).toEqual(p("New"));
    expect(changed.rows[0]).toBe(t.rows[0]);
    expect(t.rows[1]!.cells[2]!.paragraphs).toEqual([]);
    expect(replaceCell(t, 0, 1, (c) => c)).toBe(t);
    // At 1 px per 10 000 EMU, with a measure that never wraps: rows keep their heights.
    const boxes = tableLayout(t, 1e-4, () => 1, "Calibri");
    expect(boxes.map((b) => [b.row, b.col, b.x, b.y, b.w, b.h].map(Math.round))).toEqual([
      [0, 0, 0, 0, 200, 40],
      [0, 2, 200, 0, 100, 40],
      [1, 0, 0, 40, 100, 40],
      [1, 1, 100, 40, 100, 40],
      [1, 2, 200, 40, 100, 40],
    ]);
  });
});
