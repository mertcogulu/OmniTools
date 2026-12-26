import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { blocksToEditorHtml, editorHtmlToModel } from "@/tools/office/doc-editor";
import { readDocx, type Block, type Paragraph } from "@/tools/office/docx";
import { writeDocx } from "@/tools/office/docx-writer";
import { htmlToDocxModel } from "@/tools/office/html-to-docx";
import { readOdt, writeOdt } from "@/tools/office/odt";
import { readRtf } from "@/tools/office/rtf";
import { rFontsFamily, tidyFont } from "@/tools/office/text-font";
import { liftBody } from "@/tools/office/text-size";

const runs = (b: Block | undefined) => (b as Paragraph).runs.map(({ text, font }) => (font ? { text, font } : { text }));
const decode = (b: Uint8Array | undefined) => new TextDecoder().decode(b);

describe("fonts", () => {
  it("reads family names, leaving out generic and system names", () => {
    expect(tidyFont("'Liberation Serif', serif")).toBe("Liberation Serif");
    expect(tidyFont('"Times New Roman"')).toBe("Times New Roman");
    expect(tidyFont("Georgia")).toBe("Georgia");
    expect(tidyFont("sans-serif")).toBeUndefined();
    expect(tidyFont("-apple-system, BlinkMacSystemFont")).toBeUndefined();
    expect(tidyFont("inherit")).toBeUndefined();
    expect(tidyFont("x</font><script>")).toBeUndefined();
    expect(tidyFont("")).toBeUndefined();
  });

  it("takes a DOCX run's Latin font, or the theme font it names", () => {
    const theme = { major: "Calibri Light", minor: "Calibri" };
    expect(rFontsFamily({ "w:ascii": "Georgia", "w:hAnsi": "Georgia" }, theme)).toBe("Georgia");
    expect(rFontsFamily({ "w:asciiTheme": "minorHAnsi" }, theme)).toBe("Calibri");
    expect(rFontsFamily({ "w:hAnsiTheme": "majorHAnsi" }, theme)).toBe("Calibri Light");
    expect(rFontsFamily({ "w:eastAsia": "MS Mincho" }, theme)).toBeUndefined();
    expect(rFontsFamily(undefined, theme)).toBeUndefined();
  });

  it("makes the font most text has the document's", () => {
    const blocks: Block[] = [
      { type: "p", heading: 1, runs: [{ text: "Title", font: "Georgia" }] },
      { type: "p", heading: 0, runs: [{ text: "Mostly Arial text", font: "Arial" }, { text: "plain" }] },
    ];
    expect(liftBody(blocks, "font", "Calibri")).toBe("Arial");
    expect(runs(blocks[0])).toEqual([{ text: "Title", font: "Georgia" }]);
    expect(runs(blocks[1])).toEqual([{ text: "Mostly Arial text" }, { text: "plain", font: "Calibri" }]);
  });
});

describe("fonts in files", () => {
  const model: Block[] = [
    { type: "p", heading: 1, runs: [{ text: "Heading" }] },
    { type: "p", heading: 0, runs: [{ text: "Body text in the document's font, " }, { text: "a quote in Georgia", font: "Georgia" }, { text: " and " }, { text: "code", mono: true }] },
    { type: "p", heading: 0, runs: [{ text: "Another body paragraph." }] },
  ];

  it("keeps them in DOCX, the body in the font chosen when saving", () => {
    const docx = writeDocx(model, new Map(), { font: "Arial", size: 11 });
    expect(decode(unzipSync(docx)["word/document.xml"])).toContain('<w:rFonts w:ascii="Georgia" w:hAnsi="Georgia" w:eastAsia="Georgia" w:cs="Georgia"/>');
    const doc = readDocx(docx);
    expect(doc.font).toBe("Arial");
    expect(doc.blocks.map(runs)).toEqual([[{ text: "Heading" }], [{ text: "Body text in the document's font, " }, { text: "a quote in Georgia", font: "Georgia" }, { text: " and " }, { text: "code", font: "Courier New" }], [{ text: "Another body paragraph." }]]);
  });

  it("reads Word's theme fonts in its default style", () => {
    const files = unzipSync(writeDocx(model, new Map(), { font: "Arial", size: 11 }));
    files["word/styles.xml"] = strToU8(decode(files["word/styles.xml"]).replace(/<w:rFonts [^>]*\/>/, '<w:rFonts w:asciiTheme="minorHAnsi" w:hAnsiTheme="minorHAnsi"/>'));
    files["word/theme/theme1.xml"] = strToU8('<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:fontScheme name="Office"><a:majorFont><a:latin typeface="Aptos Display"/></a:majorFont><a:minorFont><a:latin typeface="Aptos"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>');
    files["word/_rels/document.xml.rels"] = strToU8(decode(files["word/_rels/document.xml.rels"]).replace("</Relationships>", '<Relationship Id="rIdTheme" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/></Relationships>'));
    expect(readDocx(zipSync(files)).font).toBe("Aptos");
  });

  it("keeps them in ODT, declaring each font once", () => {
    const odt = writeOdt(model, new Map(), { font: "Liberation Serif", size: 12 });
    const content = decode(unzipSync(odt)["content.xml"]);
    expect(content.match(/<style:font-face style:name="Georgia"/g)).toHaveLength(1);
    const doc = readOdt(odt);
    expect(doc.font).toBe("Liberation Serif");
    expect(doc.blocks.map(runs)).toEqual(model.map(runs));
  });

  it("reads RTF fonts, text in the default font having none", () => {
    const doc = readRtf(strToU8("{\\rtf1\\ansi\\deff0 {\\fonttbl{\\f0\\fswiss Arial;}{\\f1\\froman Times New Roman;}{\\f2\\fmodern Courier New;}}\\pard\\plain Body text in Arial here {\\f1 Times} and {\\f2 code}\\par}"));
    expect(doc.font).toBe("Arial");
    expect(runs(doc.blocks[0])).toEqual([{ text: "Body text in Arial here " }, { text: "Times", font: "Times New Roman" }, { text: " and " }, { text: "code" }]);
  });

  it("reads <font face> but not fonts from CSS, and draws and reads them back on the editor's page", () => {
    const { blocks } = htmlToDocxModel('<p><font face="Georgia">serif <font face="inherit">document</font></font> <span style="font-family: Inter">site</span></p>');
    expect(runs(blocks[0])).toEqual([{ text: "serif ", font: "Georgia" }, { text: "document site" }]);
    const page = blocksToEditorHtml(model, () => null);
    expect(page).toContain('<font face="Georgia">a quote in Georgia</font>');
    expect(editorHtmlToModel(page).blocks.map(runs)).toEqual(model.map(runs));
  });
});
