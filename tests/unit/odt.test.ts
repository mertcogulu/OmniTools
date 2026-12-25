import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { docxToText, readDocx } from "@/tools/office/docx";
import { writeDocx } from "@/tools/office/docx-writer";
import { htmlToDocxModel } from "@/tools/office/html-to-docx";
import { mediaMap, readOdt, writeOdt } from "@/tools/office/odt";

const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4zwAE/wEHAAH/4iOeWQAAAABJRU5ErkJggg==";
const PNG = Uint8Array.from(atob(PNG_B64), (c) => c.charCodeAt(0));
const NS =
  'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"';

/** An ODT written the way LibreOffice writes one: automatic styles, list styles on lists, a caption frame. */
function libreOfficeOdt() {
  const content = `<?xml version="1.0" encoding="UTF-8"?><office:document-content ${NS}><office:automatic-styles>
<style:style style:name="P1" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:text-align="center"/></style:style>
<style:style style:name="T1" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style>
<style:style style:name="T2" style:family="text"><style:text-properties fo:font-style="italic" style:text-underline-style="solid"/></style:style>
<style:style style:name="T3" style:family="text"><style:text-properties style:text-position="super 58%"/></style:style>
<text:list-style style:name="L1"><text:list-level-style-bullet text:level="1" text:bullet-char="•"/><text:list-level-style-number text:level="2" style:num-format="1"/></text:list-style>
<text:list-style style:name="L2"><text:list-level-style-number text:level="1" style:num-format="1"/></text:list-style>
</office:automatic-styles><office:body><office:text><text:sequence-decls><text:sequence-decl text:name="Figure"/></text:sequence-decls>
<text:h text:style-name="Heading_20_1" text:outline-level="1">Rapor <text:bookmark text:name="x"/>başlığı</text:h>
<text:p text:style-name="P1">Ortalı <text:span text:style-name="T1">kalın</text:span> ve <text:span text:style-name="T2">italik</text:span> metin<text:span text:style-name="T3">2</text:span>.</text:p>
<text:p text:style-name="Standard">İki<text:s text:c="2"/>boşluk,<text:tab/>sekme<text:line-break/>yeni satır ve <text:a xlink:type="simple" xlink:href="https://example.com/">bağlantı</text:a><text:note text:note-class="footnote"><text:note-citation>1</text:note-citation><text:note-body><text:p>Dipnot metni</text:p></text:note-body></text:note>.</text:p>
<text:list text:style-name="L1"><text:list-item><text:p>Elma</text:p></text:list-item><text:list-item><text:p>Armut</text:p><text:list><text:list-item><text:p>Ankara</text:p></text:list-item></text:list></text:list-item></text:list>
<text:list text:style-name="L2"><text:list-item><text:p>Bir</text:p></text:list-item><text:list-item><text:p>İki</text:p></text:list-item></text:list>
<table:table table:name="T"><table:table-column table:number-columns-repeated="2"/><table:table-header-rows><table:table-row><table:table-cell><text:p>Ad</text:p></table:table-cell><table:table-cell><text:p>Not</text:p></table:table-cell></table:table-row></table:table-header-rows><table:table-row><table:table-cell table:number-columns-spanned="2"><text:p>Birleşik</text:p></table:table-cell><table:covered-table-cell/></table:table-row></table:table>
<text:p><draw:frame draw:name="Frame1" text:anchor-type="as-char"><draw:text-box><text:p><draw:frame draw:name="Image1"><draw:image xlink:href="Pictures/chart.png"/><svg:title>Grafik</svg:title></draw:frame> Şekil 1: Satışlar</text:p></draw:text-box></draw:frame></text:p>
<text:section text:name="S1"><text:p>Bölüm içi</text:p></text:section>
<office:annotation><text:p>Yorum</text:p></office:annotation>
</office:text></office:body></office:document-content>`;
  return zipSync({
    mimetype: [strToU8("application/vnd.oasis.opendocument.text"), { level: 0 }],
    "META-INF/manifest.xml": strToU8('<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>'),
    "content.xml": strToU8(content),
    "meta.xml": strToU8(`<office:document-meta ${NS}><office:meta><dc:title>Yıllık rapor</dc:title></office:meta></office:document-meta>`),
    "Pictures/chart.png": PNG,
  });
}

describe("ODT reader", () => {
  it("reads structure, formatting, lists, tables, frames and metadata", () => {
    const doc = readOdt(libreOfficeOdt());
    expect(doc.title).toBe("Yıllık rapor");
    expect(doc.media).toEqual([{ path: "Pictures/chart.png", name: "chart.png", size: 70, mime: "image/png" }]);
    expect(doc.blocks[0]).toEqual({ type: "p", heading: 1, runs: [{ text: "Rapor başlığı" }] });
    expect(doc.blocks[1]).toEqual({
      type: "p",
      heading: 0,
      align: "center",
      runs: [{ text: "Ortalı " }, { text: "kalın", bold: true }, { text: " ve " }, { text: "italik", italic: true, underline: true }, { text: " metin" }, { text: "2", sup: true }, { text: "." }],
    });
    expect(docxToText(doc)).toBe(
      [
        "Rapor başlığı",
        "Ortalı kalın ve italik metin2.",
        "İki  boşluk,\tsekme\nyeni satır ve bağlantı1.",
        "• Elma",
        "• Armut",
        "  1. Ankara",
        "1. Bir",
        "2. İki",
        "Ad\tNot",
        "Birleşik",
        "",
        " Şekil 1: Satışlar",
        "Bölüm içi",
      ].join("\n") + "\n",
    );
    const third = doc.blocks[2] as { runs: { text: string; href?: string }[] };
    expect(third.runs).toContainEqual({ text: "bağlantı", href: "https://example.com/" });
    expect(JSON.stringify(doc.blocks)).not.toMatch(/Dipnot|Yorum/);
  });

  it("rejects other files and encrypted documents", () => {
    expect(() => readOdt(strToU8("not a zip"))).toThrow(/wrong_format/);
    expect(() => readOdt(zipSync({ mimetype: strToU8("application/vnd.oasis.opendocument.spreadsheet"), "content.xml": strToU8("<x/>") }))).toThrow(/wrong_format/);
    expect(() =>
      readOdt(
        zipSync({
          mimetype: strToU8("application/vnd.oasis.opendocument.text"),
          "META-INF/manifest.xml": strToU8('<manifest:manifest><manifest:file-entry manifest:full-path="content.xml"><manifest:encryption-data/></manifest:file-entry></manifest:manifest>'),
          "content.xml": strToU8("garbage"),
        }),
      ),
    ).toThrow(/encrypted/);
  });
});

describe("ODT writer", () => {
  const model = htmlToDocxModel(`<title>T</title><h2 style="text-align:center">Başlık</h2><p>A <b>kalın</b>  <i>it</i> <a href="https://e.com/">link</a> x<sup>2</sup></p>
<ol><li>Bir<ul><li>alt</li></ul></li><li>İki</li></ol><ul><li>Ayrı liste</li></ul>
<table><tr><td colspan="2">Birleşik</td></tr><tr><td>a</td></tr></table><pre>  kod  satırı</pre><p><img src="data:image/png;base64,${PNG_B64}" alt="Resim"></p>`);

  it("writes a valid package that reads back the same", () => {
    const bytes = writeOdt(model.blocks, model.media, { font: "Liberation Serif", size: 12, title: "Başlık & alt", lang: "tr-TR" });
    const files = unzipSync(bytes);
    expect(Object.keys(files)[0]).toBe("mimetype");
    expect(strFromU8(files.mimetype!)).toBe("application/vnd.oasis.opendocument.text");
    // Stored, not deflated: the media type is readable at byte 38.
    expect(strFromU8(bytes.subarray(38, 38 + 39))).toBe("application/vnd.oasis.opendocument.text");
    expect(files["Pictures/image1.png"]).toEqual(PNG);
    const manifest = strFromU8(files["META-INF/manifest.xml"]!);
    expect(manifest).toContain('manifest:full-path="Pictures/image1.png" manifest:media-type="image/png"');
    const content = strFromU8(files["content.xml"]!);
    expect(content).toContain('svg:width="0.053cm" svg:height="0.026cm"');
    expect(content).toContain('<text:s text:c="2"/>');
    expect(content).toContain('table:number-columns-spanned="2"');
    expect(content).toContain("<table:covered-table-cell/>");
    expect(strFromU8(files["styles.xml"]!)).toContain('fo:language="tr" fo:country="TR"');
    expect(strFromU8(files["meta.xml"]!)).toContain("<dc:title>Başlık &amp; alt</dc:title>");

    const back = readOdt(bytes);
    expect(back.title).toBe("Başlık & alt");
    expect(back.blocks[0]).toEqual({ type: "p", heading: 2, align: "center", runs: [{ text: "Başlık" }] });
    expect(back.blocks[1]).toEqual({
      type: "p",
      heading: 0,
      runs: [{ text: "A " }, { text: "kalın", bold: true }, { text: " " }, { text: "it", italic: true }, { text: " " }, { text: "link", href: "https://e.com/" }, { text: " x" }, { text: "2", sup: true }],
    });
    expect(docxToText(back)).toBe(["Başlık", "A kalın it link x2", "1. Bir", "  • alt", "2. İki", "• Ayrı liste", "Birleşik", "a", "", "  kod  satırı"].join("\n") + "\n");
    expect(back.blocks[back.blocks.length - 1]).toEqual({ type: "p", heading: 0, runs: [{ text: "", image: { path: "Pictures/image1.png", alt: "Resim" } }] });
    expect(mediaMap(back).get("Pictures/image1.png")).toEqual(PNG);
  });

  it("converts ODT to DOCX and DOCX to ODT without losing text", () => {
    const odt = readOdt(libreOfficeOdt());
    const docx = readDocx(writeDocx(odt.blocks, mediaMap(odt), { font: "Calibri", size: 11, title: odt.title }));
    expect(docxToText(docx)).toBe(docxToText(odt));
    expect(docx.media).toHaveLength(1);
    const again = readOdt(writeOdt(docx.blocks, mediaMap(docx), { font: "Calibri", size: 11, title: docx.title }));
    expect(docxToText(again)).toBe(docxToText(odt));
    expect(again.title).toBe("Yıllık rapor");
  });
});
