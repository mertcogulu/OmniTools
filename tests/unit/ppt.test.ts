import { describe, expect, it } from "vitest";
import { writeCfb } from "@/tools/office/cfb";
import { readPpt } from "@/tools/office/ppt";
import { readPptx } from "@/tools/office/pptx";
import { writePptx, type PptxLine, type PptxPicture, type PptxShape, type PptxTextBox } from "@/tools/office/pptx-writer";
import { buildSamplePpt } from "./ppt-builder";
import { RED_PNG } from "./pptx-builder";

const EMU = 1587.5;
const texts = (s: PptxShape) => (s.type === "text" ? s.paragraphs.map((p) => p.runs.map((r) => r.text).join("")) : []);
const box = (s: PptxShape) => [s.x, s.y, s.w, s.h];
const code = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return "none";
};

describe("PowerPoint 97–2003 reader", () => {
  const deck = readPpt(buildSamplePpt());
  const [title, content, hidden] = deck.slides;

  it("reads the slide size and every slide, hidden ones marked", () => {
    expect([deck.width, deck.height]).toEqual([9144000, 6858000]);
    expect(deck.slides).toHaveLength(3);
    expect(deck.slides.map((s) => !!s.hidden)).toEqual([false, false, true]);
    expect(deck.skipped).toEqual({ charts: 0, media: 0, objects: 0, pictures: 0 });
  });

  it("takes placeholder text from the outline, styled by the master", () => {
    const [bar, heading, subtitle] = title!.shapes as PptxTextBox[];
    // The master's footer bar, filled with the scheme's fill colour.
    expect(bar).toMatchObject({ x: 0, y: 4032 * EMU, w: 9144000, h: 288 * EMU, fill: "4F81BD", paragraphs: [] });
    expect(heading).toMatchObject({ title: true, x: 432 * EMU, y: 1344 * EMU });
    expect(heading!.fill).toBeUndefined();
    expect(heading!.line).toBeUndefined();
    expect(heading!.paragraphs).toEqual([{ runs: [{ text: "Quarterly review", size: 44, font: "Arial", color: "1F497D" }], align: "ctr" }]);
    // A subtitle has no bullet, though the body style it derives from does.
    expect(subtitle!.paragraphs).toEqual([{ runs: [{ text: "Prepared by the orchard team", size: 32, italic: true, font: "Arial", color: "000000" }] }]);
    expect(title!.backgroundColor).toBe("FFFFFF");
  });

  it("reads character and paragraph runs, fonts, superscript and links", () => {
    const styled = content!.shapes[1] as PptxTextBox;
    expect(texts(styled)).toEqual(["Revenue rose 12%", "İki yeni pazar: details"]);
    const [first, second] = styled.paragraphs;
    expect(first!.runs).toEqual([
      { text: "Revenue ", size: 28, bold: true, font: "Arial", color: "C0504D" },
      { text: "rose 12%", size: 18, italic: true, font: "Georgia", color: "000000" },
    ]);
    expect(second!.align).toBe("r");
    expect(second!.runs[0]).toMatchObject({ text: "İki yeni pazar: ", underline: true, font: "Georgia" });
    expect(second!.runs[1]).toMatchObject({ text: "details", baseline: 30, link: "https://example.com/details" });
  });

  it("reads numbering from the 2000 extension and bytes text", () => {
    const numbered = content!.shapes[2] as PptxTextBox;
    expect(texts(numbered)).toEqual(["Plan", "Build"]);
    for (const p of numbered.paragraphs) {
      expect(p.bullet).toEqual({ numbered: "arabicPeriod", start: 2 });
      expect([p.indent, p.firstLine]).toEqual([288 * EMU, -288 * EMU]);
    }
  });

  it("reads shapes with scheme colours, lines, anchors and rotation", () => {
    const [, , , badge, ellipse] = content!.shapes as PptxTextBox[];
    expect(badge).toMatchObject({ geometry: "roundRect", fill: "C0504D", line: { color: "000000", width: 25400 }, anchor: "ctr" });
    expect(badge!.paragraphs[0]!.runs[0]).toMatchObject({ text: "Ahead", color: "FFFFFF" });
    // Stored turned by 90°: the box comes back upright, rotated about the same centre.
    expect(ellipse).toMatchObject({ geometry: "ellipse", rotation: 90, fill: "9BBB59" });
    expect(box(ellipse!)).toEqual([3744 * EMU, 2592 * EMU, 576 * EMU, 288 * EMU]);
  });

  it("reads pictures with their crop, lines with arrows, groups and freeforms", () => {
    const shapes = content!.shapes;
    const picture = shapes[5] as PptxPicture;
    expect(picture).toMatchObject({ type: "picture", crop: [0, 0.25, 0.125, 0] });
    expect(deck.media.get(picture.media)).toEqual(RED_PNG);
    const arrow = shapes[6] as PptxLine;
    expect(arrow).toMatchObject({ type: "line", flipV: true, endArrow: true, color: "000000", width: 12700 });
    // The group's two children, stretched from the group's own coordinates over its box.
    const [a, b] = [shapes[7] as PptxTextBox, shapes[8] as PptxTextBox];
    expect([a.fill, b.fill, b.geometry]).toEqual(["F79646", "4BACC6", "ellipse"]);
    expect(box(a)).toEqual([288 * EMU, 2880 * EMU, 576 * EMU, 576 * EMU]);
    expect(box(b)).toEqual([864 * EMU, 2880 * EMU, 576 * EMU, 576 * EMU]);
    const freeform = shapes[9] as PptxTextBox;
    expect(freeform.outline).toBe("M 0 21600 L 10800 0 C 16200 0 21600 10800 21600 21600 Z N");
    expect(freeform.fill).toBe("C0504D");
  });

  it("reads speaker notes, master shapes per slide and a slide's own background", () => {
    expect(content!.notes!.map((p) => p.runs.map((r) => r.text).join(""))).toEqual(["Mention the new office in İzmir"]);
    expect(title!.notes).toBeUndefined();
    // Slide 3 doesn't follow the master's objects and has its own background.
    expect(hidden!.shapes.map(texts)).toEqual([["Backup"]]);
    // Indents from the box's own ruler.
    expect((hidden!.shapes[0] as PptxTextBox).paragraphs[0]).toMatchObject({ indent: 144 * EMU, firstLine: -144 * EMU });
    expect(hidden!.backgroundColor).toBe("DCE6F2");
  });

  it("follows later saves through the persist directories", () => {
    const later = readPpt(buildSamplePpt({ incremental: true }));
    expect(later.slides[2]!.shapes.map(texts)).toEqual([["Backup, revised"]]);
    expect(later.slides[1]!.shapes).toHaveLength(content!.shapes.length);
  });

  it("writes a PPTX that reads back with the same text, pictures and notes", () => {
    const pptx = readPptx(writePptx(deck.slides, deck.media, { width: deck.width, height: deck.height, font: "Arial" }));
    expect(pptx.slides.map((s) => s.shapes.flatMap(texts))).toEqual(deck.slides.map((s) => s.shapes.flatMap(texts)));
    expect(pptx.slides.map((s) => !!s.hidden)).toEqual([false, false, true]);
    expect(pptx.slides[1]!.notes?.[0]?.runs[0]?.text).toBe("Mention the new office in İzmir");
    expect([...pptx.media.values()]).toContainEqual(RED_PNG);
  });

  it("refuses encrypted decks and files of other kinds", () => {
    expect(code(() => readPpt(buildSamplePpt({ encrypted: true })))).toBe("encrypted");
    expect(code(() => readPpt(new TextEncoder().encode("not a deck")))).toBe("wrong_format");
    expect(code(() => readPpt(writeCfb([{ name: "WordDocument", data: new Uint8Array(64) }])))).toBe("wrong_format");
    expect(code(() => readPpt(writeCfb([{ name: "PowerPoint Document", data: new Uint8Array(64) }])))).toBe("corrupt");
  });
});
