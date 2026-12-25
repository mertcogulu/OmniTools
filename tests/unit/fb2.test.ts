import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { epubToText, readEpub } from "@/tools/office/epub";
import { fb2Stats, fb2ToEpub, readFb2 } from "@/tools/office/fb2";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4zwAE/wEHAAH/4iOeWQAAAABJRU5ErkJggg==";
const FB2 = `<?xml version="1.0" encoding="UTF-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info><genre>prose</genre><author><first-name>Ayşe</first-name><last-name>Yılmaz</last-name></author><author><nickname>anon</nickname></author>
<book-title>Deniz &amp; Kum</book-title><annotation><p>Kısa bir <emphasis>öykü</emphasis>.</p></annotation><coverpage><image l:href="#cover.png"/></coverpage><lang>tr</lang></title-info>
<document-info><id>abc-123</id></document-info></description>
<body><title><p>Deniz &amp; Kum</p></title><epigraph><p>Her şey denizde başlar.</p><text-author>Bilinmeyen</text-author></epigraph>
<section id="s1"><title><p>Birinci</p><p>Bölüm</p></title><p>Sabah <strong>erken</strong> kalktı<a l:href="#n1" type="note">1</a>.</p><empty-line/><p>Bkz. <a l:href="#s2">ikinci bölüm</a> ve <a l:href="https://example.com/">site</a>.</p>
<section><title><p>Alt başlık</p></title><p>İç içe.</p><image l:href="#pic.png"/></section></section>
<section id="s2"><title><p>İkinci Bölüm</p></title><poem><stanza><v>Dalga gelir</v><v>dalga gider</v></stanza></poem><table><tr><th>A</th><th>B</th></tr><tr><td colspan="2">Birleşik</td></tr></table><subtitle>Son</subtitle><p>H<sub>2</sub>O <strikethrough>silik</strikethrough> <code>kod</code> &lt;etiket&gt;</p></section></body>
<body name="notes"><title><p>Notlar</p></title><section id="n1"><title><p>1</p></title><p>Dipnot metni.</p></section></body>
<binary id="cover.png" content-type="image/png">${PNG}</binary><binary id="pic.png" content-type="image/jpeg">${PNG}</binary><binary id="bad" content-type="image/png">!!!</binary>
</FictionBook>`;

describe("FB2 reader", () => {
  it("reads metadata, bodies and images (also from .fb2.zip and in windows-1251)", () => {
    const book = readFb2(strToU8(FB2));
    expect(book.title).toBe("Deniz & Kum");
    expect(book.authors).toEqual(["Ayşe Yılmaz", "anon"]);
    expect(book.language).toBe("tr");
    expect(book.coverId).toBe("cover.png");
    expect([...book.images.keys()]).toEqual(["cover.png", "pic.png"]);
    expect(book.images.get("pic.png")!.mime).toBe("image/png");
    expect(book.bodies.map((b) => b.name)).toEqual(["", "notes"]);
    expect(fb2Stats(book)).toEqual({ chapters: 2, images: 2, words: 35, notes: 1 });
    expect(readFb2(zipSync({ "book.fb2": strToU8(FB2) })).title).toBe("Deniz & Kum");
    const cp1251 = new Uint8Array([...strToU8('<?xml version="1.0" encoding="windows-1251"?><FictionBook><description><title-info><book-title>'), 0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2, ...strToU8("</book-title></title-info></description><body><p>x</p></body></FictionBook>")]);
    expect(readFb2(cp1251).title).toBe("Привет");
    expect(() => readFb2(strToU8("<html><body/></html>"))).toThrow(/wrong_format/);
    expect(() => readFb2(zipSync({ "a.txt": strToU8("x") }))).toThrow(/wrong_format/);
  });
});

describe("FB2 to EPUB", () => {
  const book = readFb2(strToU8(FB2));
  const bytes = fb2ToEpub(book, { modified: new Date(Date.UTC(2025, 0, 2, 3, 4, 5)) });
  const files = unzipSync(bytes);

  it("writes an EPUB 3 package with nav, NCX, cover and notes", () => {
    expect(Object.keys(files)[0]).toBe("mimetype");
    expect(strFromU8(bytes.subarray(38, 58))).toBe("application/epub+zip");
    const opf = strFromU8(files["OEBPS/content.opf"]!);
    expect(opf).toContain('<dc:identifier id="uid">urn:uuid:');
    expect(opf).toContain("<dc:title>Deniz &amp; Kum</dc:title><dc:creator>Ayşe Yılmaz</dc:creator><dc:creator>anon</dc:creator><dc:language>tr</dc:language>");
    expect(opf).toContain('<meta property="dcterms:modified">2025-01-02T03:04:05Z</meta>');
    expect(opf).toContain('properties="cover-image"');
    expect(opf).toContain('<spine toc="ncx"><itemref idref="cover"/><itemref idref="titlepage"/><itemref idref="ch1"/><itemref idref="ch2"/><itemref idref="ch3"/><itemref idref="ch4"/></spine>');
    const nav = strFromU8(files["OEBPS/nav.xhtml"]!);
    expect(nav).toContain('<ol><li><a href="text/ch1.xhtml#t1">Deniz &amp; Kum</a></li><li><a href="text/ch2.xhtml#t2">Birinci Bölüm</a><ol><li><a href="text/ch2.xhtml#t3">Alt başlık</a></li></ol></li><li><a href="text/ch3.xhtml#t4">İkinci Bölüm</a></li><li><a href="text/ch4.xhtml">Notlar</a></li></ol>');
    expect(strFromU8(files["OEBPS/toc.ncx"]!)).toContain('<navPoint id="np2" playOrder="2"><navLabel><text>Birinci Bölüm</text></navLabel><content src="text/ch2.xhtml#t2"/><navPoint id="np3" playOrder="3">');
    const ch2 = strFromU8(files["OEBPS/text/ch2.xhtml"]!);
    expect(ch2).toContain('<h2 id="t2">Birinci<br/>Bölüm</h2>');
    expect(ch2).toContain('<a href="../text/ch4.xhtml#n1" epub:type="noteref"><sup>1</sup></a>');
    expect(ch2).toContain('<a href="../text/ch3.xhtml#s2">ikinci bölüm</a>');
    expect(ch2).toContain('<h3 id="t3">Alt başlık</h3>');
    expect(ch2).toContain('<img src="../images/img2.png" alt=""/>');
    const ch3 = strFromU8(files["OEBPS/text/ch3.xhtml"]!);
    expect(ch3).toContain('<td colspan="2">Birleşik</td>');
    expect(ch3).toContain("&lt;etiket&gt;");
    expect(strFromU8(files["OEBPS/text/ch4.xhtml"]!)).toContain('<aside epub:type="endnote" id="n1"><p class="note-mark"><strong>1</strong></p><p>Dipnot metni.</p></aside>');
    expect(files["OEBPS/images/img1.png"]).toHaveLength(70);
  });

  it("reads back with the EPUB reader", () => {
    const epub = readEpub(bytes);
    expect(epub.title).toBe("Deniz & Kum");
    expect(epub.authors).toEqual(["Ayşe Yılmaz", "anon"]);
    expect(epub.language).toBe("tr");
    const text = epubToText(epub);
    expect(text).toContain("Sabah erken kalktı1.");
    expect(text).toContain("Dalga gelir\n\ndalga gider");
    expect(text).toContain("Dipnot metni.");
    expect(text.indexOf("Her şey denizde başlar.")).toBeLessThan(text.indexOf("Birinci"));
  });

  it("keeps heading ids apart from the book's own ids", () => {
    const fb2 = `<FictionBook xmlns:l="http://www.w3.org/1999/xlink"><description><title-info><book-title>B</book-title></title-info></description><body><section id="t1"><title><p>Bir</p></title><p>Bkz.<a l:href="#not 2" type="note">[2]</a></p></section></body><body name="notes"><section id="not 2"><p>N</p></section></body></FictionBook>`;
    const out = unzipSync(fb2ToEpub(readFb2(strToU8(fb2))));
    const ch1 = strFromU8(out["OEBPS/text/ch1.xhtml"]!);
    expect(ch1).toContain('<section id="t1"><h2 id="t2">Bir</h2><p>Bkz.<a href="../text/ch2.xhtml#not_2" epub:type="noteref">[2]</a></p></section>');
    expect(strFromU8(out["OEBPS/text/ch2.xhtml"]!)).toContain('<aside epub:type="endnote" id="not_2"><p>N</p></aside>');
    expect(out["OEBPS/text/cover.xhtml"]).toBeUndefined();
  });

  it("keeps the same identifier for the same book", () => {
    const again = unzipSync(fb2ToEpub(readFb2(strToU8(FB2)), { modified: new Date(0) }));
    const id = (f: Record<string, Uint8Array>) => /urn:uuid:[0-9a-f-]+/.exec(strFromU8(f["OEBPS/content.opf"]!))![0];
    expect(id(again)).toBe(id(files));
    expect(id(files)).toMatch(/^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
