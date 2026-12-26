import { describe, expect, it } from "vitest";
import { ToolError } from "@/lib/validation/errors";
import { readEpub } from "@/tools/office/epub";
import { closeParagraphs, mobiStats, mobiToEpub, palmdocDecompress, readMobi, trailingSize } from "@/tools/office/mobi";
import { textOf } from "@/tools/office/xml";
import { linked, makeMobi, palmdocCompress, TINY_PNG, type MobiFixture } from "../helpers/mobi-fixtures";

const LONG = "Çağrı ışığı görüp şöyle düşündü: öğle güneşi üşütmez. ".repeat(60);

/** A book with a contents page, three chapters, a link back, an image and a cover. */
function sample(extra: Partial<MobiFixture> = {}) {
  const html = linked(
    `<html><head><guide><reference type="toc" title="Contents" filepos=[[L:toc]] /></guide></head><body>` +
      `<p align="center"><img recindex="00002" /></p><mbp:pagebreak />` +
      `[[T:toc]]<h2>Contents</h2><p><a filepos=[[L:one]]>The first chapter</a></p><p><a filepos=[[L:two]]>Second</a></p><p><a filepos=[[L:three]]>Third</a></p>` +
      `[[T:one]]<mbp:pagebreak /><h1>The first chapter</h1><p width="0pt">${LONG}</p><p height="1em">Second <font size="+1">bigger</font> paragraph.</p>` +
      `<mbp:pagebreak />[[T:two]]<h1>Second</h1><p>See <a filepos=[[L:one]]>the start</a> and <a href="https://example.org/">a site</a>.</p><p>Unclosed<p>paragraphs <b>bold</b></p>` +
      `<mbp:pagebreak />[[T:three]]<h1>Third</h1><blockquote>Quoted &amp; done</blockquote></body></html>`,
  );
  return makeMobi({
    html,
    title: "Full name",
    exth: [
      [100, "Ayşe Yılmaz"],
      [101, "Tulyra Press"],
      [103, "<p>A <b>short</b> description.</p>"],
      [104, "978-3-16-148410-0"],
      [106, "2020-05-01T00:00:00+00:00"],
      [201, 0],
      [503, "Işıklı Kitap"],
      [524, "tr"],
    ],
    images: [TINY_PNG, TINY_PNG],
    extraFlags: 3,
    ...extra,
  });
}

describe("MOBI reading", () => {
  it("decompresses PalmDOC: literals, raw runs, space + character and back references", () => {
    expect(new TextDecoder().decode(palmdocDecompress(Uint8Array.of(0x61, 0x62, 0x63, 0x80, 0x18)))).toBe("abcabc");
    expect(new TextDecoder().decode(palmdocDecompress(Uint8Array.of(0x41, 0xc2)))).toBe("A B");
    expect(Array.from(palmdocDecompress(Uint8Array.of(0x02, 0xe2, 0x82, 0x21)))).toEqual([0xe2, 0x82, 0x21]);
    const text = new TextEncoder().encode(LONG + "\u0000\u0007 x 12345 x 12345");
    expect(palmdocDecompress(palmdocCompress(text))).toEqual(text);
    expect(() => palmdocDecompress(Uint8Array.of(0x61, 0x80, 0x50))).toThrow(ToolError);
  });

  it("finds the trailing entries and a split character's tail at the end of a record", () => {
    // Text, the multibyte tail (two bytes and their count), then an indexing entry of three bytes.
    const rec = Uint8Array.of(0x41, 0x42, 0x82, 0xac, 0x02, 0xaa, 0xbb, 0x83);
    expect(trailingSize(rec, 3)).toBe(6);
    expect(trailingSize(rec.subarray(0, 5), 1)).toBe(3);
    expect(trailingSize(rec, 0)).toBe(0);
  });

  it("closes open paragraphs where a block starts, as HTML parsers do", () => {
    expect(closeParagraphs("<p>a<p>b<div>c</div><p>d</p>")).toBe("<p>a</p><p>b</p><div>c</div><p>d</p>");
    expect(closeParagraphs("<p><b>x</b><br/>y</p><p>z")).toBe("<p><b>x</b><br/>y</p><p>z");
  });

  it("reads metadata, chapters, the contents page, links and images of a PalmDOC book", () => {
    const book = readMobi(sample());
    expect(book.title).toBe("Işıklı Kitap");
    expect(book.authors).toEqual(["Ayşe Yılmaz"]);
    expect(book.language).toBe("tr");
    expect(book.publisher).toBe("Tulyra Press");
    expect(book.description).toBe("A short description.");
    expect(book.date).toBe("2020-05-01");
    expect(book.isbn).toBe("9783161484100");
    expect(book.compression).toBe("palmdoc");
    expect(book.chapters.map((c) => c.title)).toEqual(["", "Contents", "The first chapter", "Second", "Third"]);
    expect(book.toc.map((t) => [t.title, t.file])).toEqual([
      ["The first chapter", "text/ch3.xhtml"],
      ["Second", "text/ch4.xhtml"],
      ["Third", "text/ch5.xhtml"],
    ]);
    const [, contents, one, two, three] = book.chapters;
    // The Turkish text crosses text records, some split inside a character.
    expect(one!.body).toContain(LONG.trim());
    expect(one!.body).toContain('<p style="text-indent:0pt">');
    expect(one!.body).toContain('<p style="margin-top:1em">Second <span style="font-size:large">bigger</span> paragraph.</p>');
    expect(contents!.body).toMatch(/<a href="ch3\.xhtml#filepos\d+">The first chapter<\/a>/);
    expect(two!.body).toMatch(/<a href="ch3\.xhtml#filepos\d+">the start<\/a>/);
    expect(two!.body).toContain('<a href="https://example.org/">a site</a>');
    expect(two!.body).toContain("<p>Unclosed</p><p>paragraphs <b>bold</b></p>");
    expect(three!.body).toContain("<blockquote>Quoted &amp; done</blockquote>");
    // Every link target exists in the file it names.
    for (const ch of book.chapters)
      for (const [, file, id] of ch.body.matchAll(/href="([^"#]*)#([^"]+)"/g)) {
        const target = book.chapters.find((c) => c.file === (file ? `text/${file}` : ch.file))!;
        expect(target.body).toContain(`id="${decodeURIComponent(id!)}"`);
      }
    expect(book.images.map((i) => i.path)).toEqual(["images/img1.png", "images/img2.png"]);
    expect(book.cover).toBe("images/img1.png");
    expect(book.chapters[0]!.body).toContain('<img src="../images/img2.png" alt=""/>');
    expect(book.coverPage).toBe(true);
    expect(mobiStats(book)).toEqual({ chapters: 5, images: 2, words: expect.any(Number) });
  });

  it("writes an EPUB that the EPUB reader opens, with the chapters in order", () => {
    const book = readMobi(sample());
    const epub = mobiToEpub(book, { modified: new Date(Date.UTC(2026, 0, 2)) });
    expect(new TextDecoder().decode(epub.subarray(30, 38))).toBe("mimetype");
    const back = readEpub(epub);
    expect(back.title).toBe("Işıklı Kitap");
    expect(back.authors).toEqual(["Ayşe Yılmaz"]);
    expect(back.language).toBe("tr");
    expect(back.chapters.map((c) => c.path)).toEqual(["OEBPS/text/cover.xhtml", ...book.chapters.map((c) => `OEBPS/${c.file}`)]);
    expect(textOf(back.chapters[3]!.body)).toContain("Çağrı ışığı");
    const opf = new TextDecoder().decode(back.read("OEBPS/content.opf")!);
    expect(opf).toContain('<item id="i_images_img1_png" href="images/img1.png" media-type="image/png" properties="cover-image"/>');
    expect(opf).toContain("<dc:identifier>urn:isbn:9783161484100</dc:identifier>");
    expect(opf).toContain("<dc:date>2020-05-01</dc:date>");
    const nav = new TextDecoder().decode(back.read("OEBPS/nav.xhtml")!);
    expect(nav).toMatch(/<a href="text\/ch4\.xhtml#filepos\d+">Second<\/a>/);
    expect(back.read("OEBPS/images/img2.png")).toEqual(TINY_PNG);
  });

  it("reads HUFF/CDIC compression, phrases inside phrases included", () => {
    const html = "<html><body>" + "<p>one two three four one two</p><mbp:pagebreak/><h1>Next</h1><p>two three two three</p>".repeat(80) + "</body></html>";
    const book = readMobi(makeMobi({ html, compression: "huffcdic", nestedPhrase: true, extraFlags: 2 }));
    expect(book.compression).toBe("huffcdic");
    expect(book.chapters).toHaveLength(81);
    expect(book.chapters[0]!.body).toBe("<p>one two three four one two</p>");
    expect(book.chapters[80]!.body).toBe("<h1>Next</h1><p>two three two three</p>");
  });

  it("reads Windows-1252 text stored without compression, and plain PalmDOC text", () => {
    const book = readMobi(makeMobi({ html: "<html><body><p>Café crème — 5 €</p></body></html>", encoding: 1252, compression: "none", locale: 0x40c }));
    expect(book.chapters[0]!.body).toBe("<p>Café crème — 5 €</p>");
    expect(book.language).toBe("fr");
    const plain = readMobi(makeMobi({ html: "First line\r\n\r\nSecond <line> & more\r\n", palmType: "TEXtREAd" }));
    expect(plain.title).toBe("Test book");
    expect(plain.chapters[0]!.body).toBe("<p>First line</p><p>Second &lt;line&gt; &amp; more</p>");
  });

  it("refuses DRM, KF8-only books and other files; reads the MOBI part of combined files", () => {
    const code = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return e instanceof ToolError ? e.code : String(e);
      }
      return "none";
    };
    expect(code(() => readMobi(sample({ encryption: 2 })))).toBe("encrypted");
    expect(code(() => readMobi(sample({ version: 8 })))).toBe("wrong_format");
    expect(code(() => readMobi(new TextEncoder().encode("PK".padEnd(200, "x"))))).toBe("wrong_format");
    expect(code(() => readMobi(sample().subarray(0, 120)))).toBe("corrupt");
    const combined = readMobi(sample({ exth: [[121, 9]] }));
    expect(combined.combined).toBe(true);
    expect(combined.chapters).toHaveLength(5);
  });

  it("survives thousands of unclosed paragraphs without running out of stack", () => {
    const html = "<html><body>" + "<p>line ".repeat(20000) + "</body></html>";
    const book = readMobi(makeMobi({ html, compression: "none" }));
    expect(book.chapters[0]!.words).toBe(20000);
  });
});
