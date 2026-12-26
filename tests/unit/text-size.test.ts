import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { blocksToEditorHtml, editorHtmlToModel } from "@/tools/office/doc-editor";
import { readDocx, type Block, type Paragraph } from "@/tools/office/docx";
import { writeDocx } from "@/tools/office/docx-writer";
import { htmlToDocxModel } from "@/tools/office/html-to-docx";
import { readOdt, writeOdt } from "@/tools/office/odt";
import { readRtf } from "@/tools/office/rtf";
import { cssFontSize, halfPoints, lengthPt, liftBodySize, tidySize } from "@/tools/office/text-size";

const runs = (b: Block | undefined) => (b as Paragraph).runs.map(({ text, size }) => (size ? { text, size } : { text }));

describe("text sizes", () => {
  it("reads sizes in half points, lengths and CSS points", () => {
    expect(tidySize(10.3)).toBe(10.5);
    expect(tidySize(0.2)).toBeUndefined();
    expect(tidySize(2000)).toBeUndefined();
    expect(halfPoints("21")).toBe(10.5);
    expect(halfPoints("x")).toBeUndefined();
    expect(lengthPt("14pt")).toBe(14);
    expect(lengthPt("0.5cm")).toBe(14);
    expect(lengthPt("4.233mm")).toBe(12);
    expect(lengthPt("130%")).toBeUndefined();
    expect(cssFontSize("color: red; font-size: 14.0pt")).toBe(14);
    expect(cssFontSize("font-size:11pt;font-size:16pt")).toBe(16);
    // Web pages' pixels and names are about the screen.
    expect(cssFontSize("font-size: 16px")).toBeUndefined();
    expect(cssFontSize("font-size: large")).toBeUndefined();
  });

  it("makes the size most text has the document's, leaving headings and other sizes alone", () => {
    const blocks: Block[] = [
      { type: "p", heading: 1, runs: [{ text: "Title", size: 11 }] },
      { type: "p", heading: 0, runs: [{ text: "Body text that is long", size: 11 }, { text: "big", size: 20 }] },
      { type: "table", rows: [{ cells: [{ span: 1, blocks: [{ type: "p", heading: 0, runs: [{ text: "small print", size: 8 }] }] }] }] },
    ];
    expect(liftBodySize(blocks)).toBe(11);
    expect(runs(blocks[0])).toEqual([{ text: "Title", size: 11 }]);
    expect(runs(blocks[1])).toEqual([{ text: "Body text that is long" }, { text: "big", size: 20 }]);
    // Text without a size is in `base`: when the body is another size, it gets `base`.
    const other: Block[] = [{ type: "p", heading: 0, runs: [{ text: "mostly ten points", size: 10 }, { text: "plain" }] }];
    expect(liftBodySize(other, 12)).toBe(10);
    expect(runs(other[0])).toEqual([{ text: "mostly ten points" }, { text: "plain", size: 12 }]);
    expect(liftBodySize([], 12)).toBe(12);
  });
});

describe("text sizes in files", () => {
  const model: Block[] = [
    { type: "p", heading: 1, runs: [{ text: "Heading" }] },
    { type: "p", heading: 0, runs: [{ text: "A body paragraph in the document's size, " }, { text: "a big word", size: 20, bold: true }, { text: " and " }, { text: "small print", size: 8 }] },
    { type: "p", heading: 0, runs: [{ text: "Another body paragraph." }] },
  ];

  it("keeps them in DOCX, the body in the size chosen when saving", () => {
    const docx = writeDocx(model, new Map(), { font: "Calibri", size: 12 });
    const xml = new TextDecoder().decode(unzipSync(docx)["word/document.xml"]!);
    expect(xml).toContain('<w:b/><w:sz w:val="40"/><w:szCs w:val="40"/>');
    const doc = readDocx(docx);
    expect(doc.size).toBe(12);
    expect(doc.blocks.map(runs)).toEqual(model.map(runs));
  });

  it("reads Word's paragraph style sizes and its default size", () => {
    const docx = writeDocx(model, new Map(), { font: "Calibri", size: 11 });
    const files = unzipSync(docx);
    const styles = new TextDecoder()
      .decode(files["word/styles.xml"]!)
      .replace('<w:sz w:val="22"/><w:szCs w:val="22"/><w:lang', "<w:lang")
      .replace("</w:styles>", '<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/><w:basedOn w:val="Normal"/><w:rPr><w:sz w:val="18"/></w:rPr></w:style></w:styles>');
    files["word/styles.xml"] = strToU8(styles);
    files["word/document.xml"] = strToU8(new TextDecoder().decode(files["word/document.xml"]!).replace("<w:p><w:r><w:t xml:space=\"preserve\">Another", '<w:p><w:pPr><w:pStyle w:val="Caption"/></w:pPr><w:r><w:t xml:space="preserve">Another'));
    const doc = readDocx(zipSync(files));
    // No default size in the file: 10 points, as in Word; the caption style's 9 points stay.
    expect(doc.size).toBe(10);
    expect(runs(doc.blocks[2])).toEqual([{ text: "Another body paragraph.", size: 9 }]);
  });

  it("keeps them in ODT", () => {
    const odt = writeOdt(model, new Map(), { font: "Liberation Serif", size: 12 });
    expect(new TextDecoder().decode(unzipSync(odt)["content.xml"]!)).toContain('fo:font-size="20pt"');
    const doc = readOdt(odt);
    expect(doc.size).toBe(12);
    expect(doc.blocks.map(runs)).toEqual(model.map(runs));
  });

  it("reads RTF sizes, with 12 points for text without one", () => {
    const doc = readRtf(strToU8("{\\rtf1\\ansi {\\fonttbl{\\f0 Arial;}}\\pard\\plain\\fs20 Ten point body text here {\\fs36 Big} end\\par\\pard\\plain Twelve\\par}"));
    expect(doc.size).toBe(10);
    expect(runs(doc.blocks[0])).toEqual([{ text: "Ten point body text here " }, { text: "Big", size: 18 }, { text: " end" }]);
    expect(runs(doc.blocks[1])).toEqual([{ text: "Twelve", size: 12 }]);
  });

  it("reads pasted sizes in points and <font size>, and draws and reads them back on the editor's page", () => {
    const { blocks } = htmlToDocxModel(
      '<p><span style="font-size:14pt">fourteen <font size="3">document</font></span> <font size="6">large</font> <span style="font-size:20px">pixels</span></p>',
    );
    expect(runs(blocks[0])).toEqual([{ text: "fourteen ", size: 14 }, { text: "document " }, { text: "large", size: 24 }, { text: " pixels" }]);
    const page = blocksToEditorHtml(model, () => null);
    expect(page).toContain('<span style="font-size: 20pt"><b>a big word</b></span>');
    expect(editorHtmlToModel(page).blocks.map(runs)).toEqual(model.map(runs));
  });
});
