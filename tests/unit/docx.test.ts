import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { docxStats, docxToHtml, docxToText, readDocx } from "@/tools/office/docx";
import { textToDocx } from "@/tools/office/write-docx";
import { parseXml, textOf } from "@/tools/office/xml";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

/** A package shaped like Word's output: styles with headings, numbering, a hyperlink, a table, an image, tracked changes. */
function wordLike(body: string, extra: Record<string, Uint8Array> = {}) {
  return zipSync({
    "[Content_Types].xml": strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
    "_rels/.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    "word/_rels/document.xml.rels": strToU8(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId5" Type="…/hyperlink" Target="https://example.com/a?b=1&amp;c=2" TargetMode="External"/><Relationship Id="rId6" Type="…/image" Target="media/image1.png"/><Relationship Id="rId7" Type="…/hyperlink" Target="javascript:alert(1)" TargetMode="External"/></Relationships>',
    ),
    "word/styles.xml": strToU8(
      `<w:styles ${W}><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style><w:style w:type="paragraph" w:styleId="Baslik2"><w:name w:val="heading 2"/></w:style><w:style w:type="paragraph" w:styleId="MyHead"><w:name w:val="Custom"/><w:basedOn w:val="Heading1"/></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/></w:style></w:styles>`,
    ),
    "word/numbering.xml": strToU8(
      `<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>`,
    ),
    "docProps/core.xml": strToU8('<cp:coreProperties xmlns:cp="x" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Rapor &amp; Notlar</dc:title></cp:coreProperties>'),
    "word/document.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>${body}<w:sectPr/></w:body></w:document>`),
    "word/media/image1.png": PNG,
    ...extra,
  });
}
const p = (inner: string, pPr = "") => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${inner}</w:p>`;
const r = (text: string, rPr = "") => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const li = (text: string, numId: number, lvl = 0) => p(r(text), `<w:numPr><w:ilvl w:val="${lvl}"/><w:numId w:val="${numId}"/></w:numPr>`);

const BODY = [
  p(r("Yıllık Rapor"), '<w:pStyle w:val="Title"/>'),
  p(r("Giriş"), '<w:pStyle w:val="Heading1"/>'),
  p(r("Bu ") + r("kalın", "<w:b/>") + r(" ve ") + r("italik", "<w:i/>") + r(" metin; ") + r("üstü çizili", '<w:strike w:val="1"/>') + r(" ama ") + r("normal", '<w:b w:val="0"/>') + r(".")),
  p(`<w:r><w:t>Satır bir</w:t><w:br/><w:t>satır iki</w:t><w:tab/><w:t>sekme</w:t></w:r>`),
  p(`<w:hyperlink r:id="rId5">${r("bağlantı")}</w:hyperlink>${r(" ve ")}<w:hyperlink r:id="rId7">${r("kötü")}</w:hyperlink>`),
  li("Elma", 1),
  li("Armut", 1),
  li("Ankara", 1, 1),
  li("Kiraz", 1),
  li("Bir", 2),
  li("İki", 2),
  p(r("Alt") + `<w:del><w:r><w:delText>silinen</w:delText></w:r></w:del><w:ins>${r(" eklenen")}</w:ins>`, '<w:pStyle w:val="Baslik2"/>'),
  `<w:tbl><w:tr><w:tc>${p(r("A1 &lt;x&gt;"))}</w:tc><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr>${p(r("B1"))}</w:tc></w:tr><w:tr><w:tc>${p(r("A2"))}</w:tc><w:tc>${p(r("B2"))}</w:tc><w:tc>${p(r("C2"))}</w:tc></w:tr></w:tbl>`,
  p(`<w:r><w:drawing><wp:inline><wp:docPr id="1" name="Resim 1" descr="Grafik &quot;A&quot;"/><a:graphic><a:graphicData><a:blip r:embed="rId6"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`),
  p(r("Özel başlık"), '<w:pStyle w:val="MyHead"/>'),
  p(`<w:sdt><w:sdtContent>${r("içerik denetimi")}</w:sdtContent></w:sdt>`),
].join("");

describe("XML parser", () => {
  it("handles entities, CDATA, comments, attributes and malformed end tags", () => {
    const root = parseXml(`<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e "no">]><a k='1' j="&lt;&#x41;&#66;"><!-- c --><b>x &amp; y &eacute;</b><![CDATA[<raw>]]><c/></a>`);
    const a = root.children[0] as { attrs: Record<string, string> };
    expect(a.attrs).toEqual({ k: "1", j: "<AB" });
    expect(textOf(root)).toBe("x & y é<raw>");
    const html = parseXml("<P>one<br>two<IMG src=x><p>three</div></p>", true);
    expect(textOf(html)).toBe("onetwothree");
  });
});

describe("DOCX reader", () => {
  const doc = readDocx(wordLike(BODY));

  it("converts to plain text with list markers, tables and tracked changes", () => {
    expect(docxToText(doc)).toBe(
      [
        "Yıllık Rapor",
        "Giriş",
        "Bu kalın ve italik metin; üstü çizili ama normal.",
        "Satır bir\nsatır iki\tsekme",
        "bağlantı ve kötü",
        "• Elma",
        "• Armut",
        "  • Ankara",
        "• Kiraz",
        "1. Bir",
        "2. İki",
        "Alt eklenen",
        "A1 <x>\tB1",
        "A2\tB2\tC2",
        "",
        "",
        "Özel başlık",
        "içerik denetimi",
      ].join("\n").replace(/\n{3,}/g, "\n\n") + "\n",
    );
    expect(docxToText(doc, { listMarkers: false })).toContain("\nElma\nArmut\nAnkara\n");
  });

  it("converts to semantic, escaped HTML with nested lists, links, tables and images", () => {
    const html = docxToHtml(doc, { images: true, lang: "tr" });
    expect(html).toContain('<html lang="tr">');
    expect(html).toContain("<title>Rapor &amp; Notlar</title>");
    expect(html).toContain("<h1>Yıllık Rapor</h1>\n<h1>Giriş</h1>");
    expect(html).toContain("<p>Bu <strong>kalın</strong> ve <em>italik</em> metin; <s>üstü çizili</s> ama normal.</p>");
    expect(html).toContain("<p>Satır bir<br>satır iki&emsp;sekme</p>");
    // Only http(s) and mailto links survive.
    expect(html).toContain('<a href="https://example.com/a?b=1&amp;c=2">bağlantı</a> ve kötü');
    expect(html).not.toContain("javascript");
    expect(html).toContain("<ul><li>Elma</li><li>Armut<ul><li>Ankara</li></ul></li><li>Kiraz</li></ul>\n<ol><li>Bir</li><li>İki</li></ol>");
    expect(html).toContain("<h2>Alt eklenen</h2>");
    expect(html).not.toContain("silinen");
    expect(html).toContain('<td>\n<p>A1 &lt;x&gt;</p>\n</td>\n<td colspan="2">');
    expect(html).toContain(`<img src="data:image/png;base64,${Buffer.from(PNG).toString("base64")}" alt="Grafik &quot;A&quot;">`);
    expect(html).toContain("<h1>Özel başlık</h1>");
    expect(docxToHtml(doc, { images: false })).not.toContain("<img");
  });

  it("counts content and lists media", () => {
    expect(docxStats(doc)).toEqual({ paragraphs: 19, tables: 1, images: 1, words: 38 });
    expect(doc.media).toEqual([{ path: "word/media/image1.png", name: "image1.png", size: PNG.length, mime: "image/png" }]);
    expect(doc.read("word/media/image1.png")).toEqual(PNG);
    expect(doc.title).toBe("Rapor & Notlar");
  });

  it("refuses files that are not Word documents", () => {
    expect(() => readDocx(new Uint8Array([1, 2, 3]))).toThrow();
    expect(() => readDocx(zipSync({ "a.txt": strToU8("x") }))).toThrow();
  });
});

describe("TXT to DOCX", () => {
  const read = (bytes: Uint8Array) => {
    const files = unzipSync(bytes);
    return { files, doc: new TextDecoder().decode(files["word/document.xml"]) };
  };

  it("writes a valid package that our reader reads back exactly", () => {
    const text = "Başlık <&> \"tırnak\"\n\tsekme  iki boşluk\n\nYeni paragraf\nikinci satır\n";
    const bytes = textToDocx(text, { font: "Calibri", size: 11, paragraphs: "blocks", title: "Not", lang: "tr-TR" });
    const { files, doc } = read(bytes);
    expect(Object.keys(files)[0]).toBe("[Content_Types].xml");
    expect(doc).toContain('<w:t xml:space="preserve">Başlık &lt;&amp;&gt; &quot;tırnak&quot;</w:t><w:br/><w:tab/>');
    expect(new TextDecoder().decode(files["word/styles.xml"])).toContain('<w:sz w:val="22"/>');
    expect(new TextDecoder().decode(files["word/styles.xml"])).toContain('<w:lang w:val="tr-TR"/>');
    const back = readDocx(bytes);
    expect(back.title).toBe("Not");
    expect(docxToText(back)).toBe('Başlık <&> "tırnak"\n\tsekme  iki boşluk\nYeni paragraf\nikinci satır\n');
  });

  it("makes one paragraph per line, keeps empty lines and strips XML-illegal characters", () => {
    const bytes = textToDocx("a\r\n\r\nb\u0001c\u000bd", { font: "Arial", size: 12.5, paragraphs: "lines" });
    const { doc } = read(bytes);
    expect(doc).toContain('<w:p><w:r><w:t xml:space="preserve">a</w:t></w:r></w:p><w:p/><w:p><w:r><w:t xml:space="preserve">bcd</w:t></w:r></w:p>');
    expect(readDocx(bytes).blocks).toHaveLength(3);
  });

  it("is reproducible", () => {
    const o = { font: "Calibri", size: 11, paragraphs: "blocks" as const };
    expect(textToDocx("x", o)).toEqual(textToDocx("x", o));
  });
});
