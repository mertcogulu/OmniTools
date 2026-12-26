import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { blocksToEditorHtml, editorHtmlToModel } from "@/tools/office/doc-editor";
import { docxToHtml, readDocx, type Paragraph } from "@/tools/office/docx";
import { writeDocx } from "@/tools/office/docx-writer";
import { htmlToDocxModel } from "@/tools/office/html-to-docx";
import { readOdt, writeOdt } from "@/tools/office/odt";
import { cssColor, hexColor, styleColors } from "@/tools/office/text-color";

const para = (runs: Paragraph["runs"]): Paragraph => ({ type: "p", heading: 0, runs });
const runsOf = (blocks: unknown[]) => (blocks as Paragraph[]).filter((b) => b.type === "p").flatMap((p) => p.runs);

describe("text colours", () => {
  it("reads CSS and DOCX colours as six hex digits", () => {
    expect(hexColor("c00000")).toBe("C00000");
    expect(hexColor("#1f4e79")).toBe("1F4E79");
    expect(hexColor("auto")).toBeNull();
    expect(cssColor("#c00")).toBe("CC0000");
    expect(cssColor("rgb(192, 0, 0)")).toBe("C00000");
    expect(cssColor("rgba(0, 128, 255, 0.5)")).toBe("0080FF");
    expect(cssColor("rgb(100% 0% 0%)")).toBe("FF0000");
    expect(cssColor("rgba(0, 0, 0, 0)")).toBeNull();
    expect(cssColor("transparent")).toBeNull();
    expect(cssColor("Red")).toBe("FF0000");
    expect(cssColor("windowtext")).toBeNull();
    expect(styleColors("font-weight: bold; color: #1f4e79; background-color: rgb(255, 255, 0)")).toEqual({ color: "1F4E79", highlight: "FFFF00" });
    expect(styleColors("background: url(x.png) no-repeat; mso-highlight: yellow")).toEqual({ highlight: "FFFF00" });
  });

  it("keeps colours and highlights through DOCX and ODT", () => {
    const blocks = [para([{ text: "Red ", color: "C00000" }, { text: "marked", highlight: "FFFF00" }, { text: " both", bold: true, color: "1F4E79", highlight: "92D050" }])];
    const docx = readDocx(writeDocx(blocks, new Map(), { title: "", font: "Calibri", size: 11, lang: "en-US" }));
    expect(runsOf(docx.blocks)).toMatchObject([{ text: "Red ", color: "C00000" }, { text: "marked", highlight: "FFFF00" }, { text: " both", bold: true, color: "1F4E79", highlight: "92D050" }]);
    expect(docxToHtml(docx, { images: false })).toContain('<span style="color: #C00000">Red </span>');
    const odt = readOdt(writeOdt(blocks, new Map(), { title: "", font: "Liberation Sans", size: 11, lang: "en-US" }));
    expect(runsOf(odt.blocks)).toMatchObject([{ text: "Red ", color: "C00000" }, { text: "marked", highlight: "FFFF00" }, { text: " both", bold: true, color: "1F4E79", highlight: "92D050" }]);
  });

  it("reads Word's named highlights and shading, but not the colours of tracked changes", () => {
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    const xml = `<w:document ${W}><w:body><w:p><w:r><w:rPr><w:highlight w:val="darkBlue"/></w:rPr><w:t>a</w:t></w:r><w:r><w:rPr><w:shd w:val="clear" w:color="auto" w:fill="FFC000"/></w:rPr><w:t>b</w:t></w:r><w:r><w:rPr><w:color w:val="auto"/><w:rPrChange w:id="1" w:author="x"><w:rPr><w:color w:val="FF0000"/></w:rPr></w:rPrChange></w:rPr><w:t>c</w:t></w:r></w:p></w:body></w:document>`;
    const file = zipSync({
      "[Content_Types].xml": strToU8("<Types/>"),
      "_rels/.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
      "word/document.xml": strToU8(xml),
    });
    const runs = runsOf(readDocx(file).blocks);
    expect(runs.map((r) => [r.text, r.color, r.highlight])).toEqual([
      ["a", undefined, "000080"],
      ["b", undefined, "FFC000"],
      ["c", undefined, undefined],
    ]);
  });

  it("reads colours from pasted HTML and from the editor's own markup, black being the automatic colour", () => {
    const html = '<p><font color="#c00000">red</font> <span style="color: rgb(31, 78, 121); background-color: rgb(255, 255, 0);">both</span> <mark>marked</mark> <span style="color: black">auto</span> <span style="background-color: yellow"><span style="background-color: transparent">plain</span></span></p>';
    const runs = runsOf(htmlToDocxModel(html).blocks);
    expect(runs.map((r) => [r.text, r.color, r.highlight])).toEqual([
      ["red", "C00000", undefined],
      [" ", undefined, undefined],
      ["both", "1F4E79", "FFFF00"],
      [" ", undefined, undefined],
      ["marked", undefined, "FFFF00"],
      // Black and a cleared highlight are plain text, so they join the space before them.
      [" auto plain", undefined, undefined],
    ]);
    // The editor draws colours as spans and reads them back unchanged.
    const blocks = [para([{ text: "x", color: "C00000", highlight: "FFFF00" }, { text: "y" }])];
    const shown = blocksToEditorHtml(blocks, () => null);
    expect(shown).toContain('<span style="color: #C00000; background-color: #FFFF00">x</span>');
    expect(runsOf(editorHtmlToModel(shown).blocks)).toEqual([{ text: "x", color: "C00000", highlight: "FFFF00" }, { text: "y" }]);
  });
});
