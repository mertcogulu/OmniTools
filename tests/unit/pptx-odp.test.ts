import { strFromU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { writeCfb } from "@/tools/office/cfb";
import { ODP_MIME, odfLength, readOdp, writeOdp } from "@/tools/office/odp";
import { pictureFormat, readPptx, type Presentation } from "@/tools/office/pptx";
import { writePptx, type PptxCell, type PptxLine, type PptxPicture, type PptxShape, type PptxTable, type PptxTextBox } from "@/tools/office/pptx-writer";
import { buildSampleOdp } from "./odp-builder";
import { buildSamplePptx, RED_PNG } from "./pptx-builder";

const text = (s: PptxShape | undefined) => s as PptxTextBox;
const plain = (s: PptxShape | undefined) => text(s).paragraphs.map((p) => p.runs.map((r) => r.text).join("")).join("|");
const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return "none";
};

/** Compares two decks field by field: lengths to 40 EMU (ODF keeps 4 decimals of a centimetre), the rest exactly. */
function sameDeck(a: unknown, b: unknown, path = ""): string[] {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= (Math.abs(a) > 1000 ? 40 : 0.05) ? [] : [`${path}: ${a} → ${b}`];
  if (a && b && typeof a === "object" && typeof b === "object") {
    const out: string[] = [];
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      // Picture keys are part names, which differ between the formats.
      if (k === "media" || k === "background") continue;
      out.push(...sameDeck((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`));
    }
    return out;
  }
  return a === b ? [] : [`${path}: ${JSON.stringify(a)} → ${JSON.stringify(b)}`];
}
/**
 * A covered table cell holds nothing in ODF, where PowerPoint keeps an empty paragraph and a fill;
 * text without a colour is drawn black in both.
 */
const comparable = (p: Presentation) =>
  JSON.parse(JSON.stringify(p.slides, (k, v) => (v && typeof v === "object" && "runs" in v ? { ...v, runs: v.runs.map((r: { color?: string }) => ({ color: "000000", ...r })) } : v && typeof v === "object" && v.merged ? { merged: true, paragraphs: [] } : v))) as unknown;

describe("readPptx", () => {
  const deck = readPptx(buildSamplePptx());

  it("reads the deck's size, title, slides and what it leaves out", () => {
    expect([deck.width, deck.height]).toEqual([9144000, 6858000]);
    expect(deck.title).toBe("Orchard & Co review");
    expect(deck.slides).toHaveLength(4);
    expect(deck.skipped).toEqual({ charts: 1, media: 0, objects: 0, pictures: 0 });
    expect([...deck.media.keys()]).toEqual(["ppt/media/image1.png"]);
  });

  it("draws the master's own shapes first and places placeholders from the layout and master", () => {
    const [bar, title, subtitle] = deck.slides[0]!.shapes;
    expect(bar).toMatchObject({ type: "text", x: 0, y: 6400800, w: 9144000, h: 457200, fill: "4F81BD" });
    expect(title).toMatchObject({ x: 685800, y: 2130425, w: 7772400, h: 1470025, title: true });
    expect(text(title).paragraphs[0]).toMatchObject({ align: "ctr", runs: [{ text: "Quarterly review", size: 44, font: "Calibri Light", color: "1F497D" }] });
    // The layout's subtitle: centred, no bullet, the text colour tinted to 75 %.
    expect(text(subtitle).paragraphs[0]).toMatchObject({ align: "ctr", runs: [{ text: "Prepared by the orchard team", size: 32, font: "Calibri", color: "898989" }] }); // black tinted 75% in linear light
    expect(text(subtitle).paragraphs[0]!.bullet).toBeUndefined();
    expect(deck.slides[1]!.shapes[1]).toMatchObject({ x: 457200, y: 274638, w: 8229600, h: 1143000, title: true });
  });

  it("takes bullets, levels, spacing, links and numbering from the master's text styles", () => {
    const body = text(deck.slides[1]!.shapes[2]);
    expect(deck.slides[1]!.shapes).toHaveLength(3); // the empty placeholder is left out
    const [first, second, third, fourth] = body.paragraphs;
    expect(first).toMatchObject({ indent: 342900, firstLine: -342900, bullet: { char: "•", font: "Arial" }, runs: [{ text: "Revenue rose 12%", bold: true, size: 32, color: "000000" }] });
    expect(first!.spaceBefore).toBeCloseTo(7.7, 1);
    expect(second!.runs.map((r) => r.text).join("")).toBe("İki yeni pazar: details");
    expect(second!.runs[1]!.link).toBe("https://example.com/details");
    expect(third).toMatchObject({ level: 1, indent: 742950, firstLine: -285750, bullet: { char: "–" }, runs: [{ size: 28 }] });
    expect(fourth!.bullet).toEqual({ numbered: "arabicPeriod" });
    expect(deck.slides[1]!.notes?.map((p) => p.runs.map((r) => r.text).join(""))).toEqual(["Mention the new office in İzmir", "Then take questions"]);
    expect(deck.slides[1]!.notes?.[1]!.runs[0]!.italic).toBe(true);
  });

  it("reads tables with the default table style, shape styles, groups, connectors and cropped pictures", () => {
    const slide = deck.slides[2]!;
    expect(slide.backgroundColor).toBe("DCE6F2");
    const table = slide.shapes.find((s) => s.type === "table") as PptxTable;
    expect(table.columns).toEqual([3048000, 1524000]);
    expect(table.border).toEqual({ color: "FFFFFF", width: 12700 });
    const cell = (r: number, c: number) => table.rows[r]!.cells[c] as PptxCell;
    expect(cell(0, 0)).toMatchObject({ span: 2, fill: "4F81BD", paragraphs: [{ runs: [{ text: "Harvest", color: "FFFFFF", bold: true }] }] });
    expect(cell(0, 1).merged).toBe(true);
    expect([cell(1, 0).fill, cell(2, 0).fill]).toEqual(["D0D8E8", "E9EDF4"]); // banded rows, PowerPoint's own colours
    expect(cell(1, 1).paragraphs[0]!.runs[0]).toMatchObject({ text: "120", color: "000000" });

    const badge = text(slide.shapes.find((s) => s.type === "text" && plain(s) === "Ahead of plan"));
    expect(badge).toMatchObject({ rotation: 90, geometry: "roundRect", anchor: "ctr", fill: "C0504D", line: { color: "8C3836", width: 25400 } });
    expect(badge.paragraphs[0]!.runs[0]!.color).toBe("FFFFFF");

    const dot = text(slide.shapes.find((s) => s.type === "text" && s.geometry === "ellipse"));
    // The group doubles its children: 457200 across its own space becomes 914400 on the slide.
    expect(dot).toMatchObject({ x: 1371600, y: 3200400, w: 914400, h: 914400, fill: "9BBB59", line: { color: "000000", dash: true } });

    expect(slide.shapes.find((s) => s.type === "line") as PptxLine).toMatchObject({ x: 2743200, y: 3200400, w: 1828800, h: 457200, flipV: true, color: "333333", width: 19050, endArrow: true });
    expect(slide.shapes.find((s) => s.type === "picture") as PptxPicture).toMatchObject({ media: "ppt/media/image1.png", crop: [0.1, 0, 0.1, 0.2], descr: "A red square" });
  });

  it("keeps hidden slides, leaves the master's shapes off where asked, and draws SmartArt from its saved drawing", () => {
    const slide = deck.slides[3]!;
    expect(slide.hidden).toBe(true);
    expect(slide.shapes.map(plain)).toEqual(["Plan", "Grow", ""]);
    expect(slide.shapes.map((s) => s.x)).toEqual([914400, 3962400, 5486400]);
    // A freeform keeps its outline: the half ellipse becomes two quarter curves.
    expect(text(slide.shapes[2]).outline).toBe("M 0 21600 L 10800 0 C 16200 0 21600 10800 21600 21600 C 21600 17623.5 16764.7 14400 10800 14400 C 4835.3 14400 0 17623.5 0 21600 Z N");
    expect(slide.shapes[2]).toMatchObject({ fill: "C0504D" });
    expect(text(slide.shapes[0]).paragraphs[0]!.runs[0]!.color).toBe("FFFFFF");
  });

  it("counts pictures in formats it does not keep", () => {
    const files = unzipSync(buildSamplePptx());
    files["ppt/media/image1.png"] = new Uint8Array([1, 0, 0, 0, 0x6c, 0, 0, 0]);
    const p = readPptx(zipSync(files));
    expect(p.skipped.pictures).toBe(1);
    expect(p.slides[2]!.shapes.some((s) => s.type === "picture")).toBe(false);
  });

  it("tells wrong, damaged and password-protected files apart", () => {
    expect(codeOf(() => readPptx(new TextEncoder().encode("not a zip")))).toBe("wrong_format");
    expect(codeOf(() => readPptx(buildSamplePptx({ encryptedLike: true })))).toBe("corrupt");
    expect(codeOf(() => readPptx(zipSync({ "word/document.xml": new Uint8Array(4) })))).toBe("wrong_format");
    expect(codeOf(() => readPptx(buildSampleOdp()))).toBe("wrong_format");
    const stream = new Uint8Array(600);
    expect(codeOf(() => readPptx(writeCfb([{ name: "EncryptionInfo", data: stream }, { name: "EncryptedPackage", data: stream }])))).toBe("encrypted");
    expect(codeOf(() => readPptx(writeCfb([{ name: "PowerPoint Document", data: stream }])))).toBe("wrong_format");
  });
});

describe("pictureFormat and odfLength", () => {
  it("knows the kept picture formats by signature", () => {
    expect(pictureFormat(RED_PNG)).toBe("png");
    expect(pictureFormat(new Uint8Array([0xff, 0xd8, 0xff]))).toBe("jpg");
    expect(pictureFormat(new TextEncoder().encode("GIF89a"))).toBe("gif");
    expect(pictureFormat(new Uint8Array([1, 0, 0, 0]))).toBeNull();
  });

  it("reads ODF lengths in any unit as EMU", () => {
    expect(["2.54cm", "25.4mm", "1in", "72pt", "6pc", "96px"].map(odfLength)).toEqual([914400, 914400, 914400, 914400, 914400, 914400]);
    expect(odfLength("-0.5cm")).toBe(-180000);
    expect(odfLength("wide")).toBeUndefined();
  });
});

describe("writeOdp", () => {
  const deck = readPptx(buildSamplePptx());
  const odp = writeOdp(deck.slides, deck.media, { width: deck.width, height: deck.height, font: "Calibri", title: deck.title, lang: "en-US" });
  const files = unzipSync(odp);

  it("writes a package whose mimetype comes first, stored", () => {
    expect(strFromU8(odp.subarray(30, 38))).toBe("mimetype");
    expect(odp[8]).toBe(0); // stored, not deflated
    expect(strFromU8(odp.subarray(38, 38 + ODP_MIME.length))).toBe(ODP_MIME);
    expect(Object.keys(files).sort()).toEqual(["META-INF/manifest.xml", "Pictures/image1.png", "content.xml", "meta.xml", "mimetype", "styles.xml"]);
    expect(strFromU8(files["META-INF/manifest.xml"]!)).toContain('manifest:full-path="Pictures/image1.png" manifest:media-type="image/png"');
    expect(strFromU8(files["meta.xml"]!)).toContain("<dc:title>Orchard &amp; Co review</dc:title>");
  });

  it("writes titles, notes, hidden pages, merged cells and rotation as Impress does", () => {
    const content = strFromU8(files["content.xml"]!);
    expect(content).toContain('presentation:class="title"');
    expect(content).toContain('presentation:class="notes"');
    expect(content).toContain('presentation:visibility="hidden"');
    expect(content).toContain("<table:covered-table-cell/>");
    expect(content).toContain('draw:transform="rotate (-1.570796) translate (20.32cm 1.905cm)"');
    expect(content).toContain('draw:type="round-rectangle"');
    expect(content).not.toContain("presentation-page-layout-name");
  });

  it("reads back what it wrote", () => {
    const back = readOdp(odp);
    expect([back.width, back.height, back.title]).toEqual([deck.width, deck.height, deck.title]);
    expect(sameDeck(comparable(deck), comparable(back))).toEqual([]);
    expect(back.slides[2]!.shapes.find((s) => s.type === "picture")).toMatchObject({ media: "Pictures/image1.png", crop: [0.1, 0, 0.1, 0.2] });
  });
});

describe("writePptx with the full model", () => {
  it("reads back a deck read from PowerPoint", () => {
    const deck = readPptx(buildSamplePptx());
    const again = readPptx(writePptx(deck.slides, deck.media, { width: deck.width, height: deck.height, font: "Calibri", title: deck.title }));
    expect(again.title).toBe(deck.title);
    expect(sameDeck(deck.slides, again.slides)).toEqual([]);
  });

  it("reads back a deck read from Impress", () => {
    const deck = readOdp(buildSampleOdp());
    const again = readPptx(writePptx(deck.slides, deck.media, { width: deck.width, height: deck.height, font: "Liberation Sans", title: deck.title }));
    expect(sameDeck(comparable(deck), comparable(again))).toEqual([]);
    expect(again.slides[2]!.background).toMatch(/^ppt\/media\/image\d\.png$/);
  });
});

describe("readOdp", () => {
  const deck = readOdp(buildSampleOdp());

  it("reads the size from the master's page layout and the title from the metadata", () => {
    expect([deck.width, deck.height]).toEqual([10080000, 5670000]);
    expect(deck.title).toBe("Harbour & quay");
    expect(deck.slides).toHaveLength(3);
    // The chart's replacement picture is a LibreOffice metafile and the formula has none.
    expect(deck.skipped).toEqual({ charts: 1, media: 0, objects: 1, pictures: 0 });
  });

  it("styles titles and outlines from the presentation styles, with the outline's bullets", () => {
    const [bar, title, outline] = deck.slides[0]!.shapes;
    expect(bar).toMatchObject({ y: 5490000, fill: "268BD2" });
    expect(title).toMatchObject({ title: true, anchor: "ctr", x: 504000, y: 226080 });
    expect(text(title).paragraphs[0]).toMatchObject({ align: "ctr", runs: [{ text: "Harbour plan", size: 44, bold: true, font: "DejaVu Sans", color: "073642" }] });
    const [one, two, three] = text(outline).paragraphs;
    // OpenSymbol is LibreOffice's own font; the bullet keeps its character and colour.
    expect(one).toMatchObject({ bullet: { char: "●", color: "DC322F" }, indent: 324000, firstLine: -324000 });
    expect(one!.bullet).not.toHaveProperty("font");
    expect(one!.spaceBefore).toBeCloseTo(14.2, 1);
    expect(one!.runs.map((r) => r.text).join("")).toBe("Dredge the east basin  first");
    expect(one!.runs[1]).toMatchObject({ italic: true, underline: true, color: "D33682", size: 32 });
    expect(two).toMatchObject({ level: 1, bullet: { char: "–" }, indent: 864000, firstLine: -288000, runs: [{ size: 28 }, { text: "1", baseline: 33 }] });
    expect(three!.runs.map((r) => r.text).join("")).toBe("See the plan\nand the map");
    expect(three!.runs[1]!.link).toBe("https://example.org/plan");
    expect(deck.slides[0]!.shapes).toHaveLength(3); // the empty placeholder is left out
    expect(deck.slides[0]!.notes).toMatchObject([{ runs: [{ text: "Ask the port authority first", size: 20 }] }]);
  });

  it("reads rotated shapes, groups, connectors, pictures and numbered lists", () => {
    const shapes = deck.slides[1]!.shapes;
    expect(shapes[1]).toMatchObject({ rotation: 330, x: 1925307, y: 2267654, w: 2160000, h: 1080000, geometry: "hexagon", fill: "2AA198", line: { color: "002B36", width: 36000 } });
    expect(text(shapes[1]).paragraphs[0]).toMatchObject({ align: "r", runs: [{ text: "Berth 4", size: 27 }] });
    expect(shapes[2]).toMatchObject({ geometry: "ellipse", x: 5040000 });
    // An unstyled shape gets LibreOffice's defaults.
    expect(shapes[3]).toMatchObject({ x: 6120000, fill: "729FCF", line: { color: "3465A4" } });
    expect(shapes[4]).toMatchObject({ type: "line", x: 720000, y: 4320000, w: 2880000, h: 720000, dash: true, endArrow: true, color: "CB4B16", width: 18000 });
    expect(shapes[5]).toMatchObject({ type: "picture", media: "Pictures/red.png", descr: "Red tile", flipH: true });
    // An SVG saved with a PNG beside it: the PNG.
    expect(shapes[6]).toMatchObject({ type: "picture", media: "Pictures/logo.png", x: 8640000 });
    expect(text(shapes[7]).insets?.[0]).toBe(72000);
    expect(text(shapes[7]).paragraphs[0]).toMatchObject({ bullet: { numbered: "alphaLcParenR", start: 3 }, indent: 540000, firstLine: -324000 });
    // Freeforms: an SVG path and a polygon, each in its view box.
    expect(shapes[8]).toMatchObject({ x: 720000, y: 5400000, w: 1440000, outline: "M 0 21600 L 10800 0 L 21600 21600 C 14400 14400 7200 14400 0 21600 Z N", fill: "2AA198" });
    expect(text(shapes[9]).outline).toBe("M 10800 0 L 21600 21600 L 0 21600 Z N");
  });

  it("reads hidden pages, picture backgrounds and tables, without another master's shapes", () => {
    const slide = deck.slides[2]!;
    expect(slide.hidden).toBe(true);
    expect(slide.background).toBe("Pictures/paper.png");
    expect(slide.shapes).toHaveLength(1);
    const table = slide.shapes[0] as PptxTable;
    expect(table.rows[0]!.cells[0]).toMatchObject({ span: 2, paragraphs: [{ runs: [{ text: "Tide table" }] }] });
    expect(table.rows[0]!.cells[1]!.merged).toBe(true);
    expect(table.rows[1]!.cells.map((c) => c.paragraphs[0]!.runs[0]!.text)).toEqual(["High", "06:12"]);
  });

  it("tells wrong, damaged and encrypted files apart", () => {
    expect(codeOf(() => readOdp(buildSampleOdp({ encrypted: true })))).toBe("encrypted");
    expect(codeOf(() => readOdp(buildSampleOdp({ mimetype: "application/vnd.oasis.opendocument.text" })))).toBe("wrong_format");
    expect(codeOf(() => readOdp(buildSamplePptx()))).toBe("wrong_format");
    expect(codeOf(() => readOdp(new TextEncoder().encode("plain text")))).toBe("wrong_format");
    expect(codeOf(() => readOdp(zipSync({ "other.txt": new Uint8Array(1) })))).toBe("corrupt");
  });
});
