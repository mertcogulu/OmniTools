import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { epubToHtml, epubToText, epubWords, readEpub } from "@/tools/office/epub";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7]);
const xhtml = (body: string) => strToU8(`<?xml version="1.0" encoding="utf-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>x</title><style>p{color:red}</style><script>alert(1)</script></head><body>${body}</body></html>`);

function epub(extra: Record<string, Uint8Array> = {}, spine = '<itemref idref="c1"/><itemref idref="nav" linear="no"/><itemref idref="c2"/>') {
  return zipSync({
    mimetype: [strToU8("application/epub+zip"), { level: 0 }],
    "META-INF/container.xml": strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    "OEBPS/content.opf": strToU8(
      `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Küçük &amp; Kitap</dc:title><dc:creator>Ayşe Yazar</dc:creator><dc:creator>B. Writer</dc:creator><dc:language>tr</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="text/ch%201.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/><item id="img" href="images/pic.png" media-type="image/png"/><item id="css" href="style.css" media-type="text/css"/></manifest><spine>${spine}</spine></package>`,
    ),
    "OEBPS/nav.xhtml": xhtml('<nav epub:type="toc"><ol><li><a href="text/ch%201.xhtml">Bir</a></li></ol></nav>'),
    "OEBPS/text/ch 1.xhtml": xhtml(
      '<h1 class="c" style="x" onclick="evil()">Birinci Bölüm</h1><p>Bir  <em>gün</em>\n  bir <a href="ch2.xhtml#n1">not</a> ve <a href="https://example.com/">site</a> ve <a href="javascript:alert(1)">kötü</a>.</p><div><p>İç&nbsp;içe<br/>satır</p></div><ul><li>Elma</li><li>Armut<ul><li>Ankara</li></ul></li></ul><p><img src="../images/pic.png" alt="Resim"/></p><form><input value="x"/></form><table><tr><td colspan="2">A</td></tr><tr><td>B</td><td>C</td></tr></table>',
    ),
    "OEBPS/text/ch2.xhtml": xhtml('<h2>İkinci</h2><p id="n1">Dipnot <b>metni</b>.</p><pre>  kod\n    girinti</pre><svg><text>gizli</text></svg>'),
    "OEBPS/images/pic.png": PNG,
    ...extra,
  });
}

describe("EPUB reader", () => {
  const book = readEpub(epub());

  it("reads metadata and the spine in order", () => {
    expect(book.title).toBe("Küçük & Kitap");
    expect(book.authors).toEqual(["Ayşe Yazar", "B. Writer"]);
    expect(book.language).toBe("tr");
    expect(book.chapters.map((c) => c.path)).toEqual(["OEBPS/text/ch 1.xhtml", "OEBPS/nav.xhtml", "OEBPS/text/ch2.xhtml"]);
  });

  it("converts to plain text", () => {
    const text = epubToText(book);
    expect(text).toBe(
      "Küçük & Kitap\nAyşe Yazar, B. Writer\n\n\nBirinci Bölüm\n\nBir gün bir not ve site ve kötü.\n\nİç içe\nsatır\n\n• Elma\n• Armut\n  • Ankara\n\n[Resim]\n\nA\nB\tC\n\n\n• Bir\n\n\nİkinci\n\nDipnot metni.\n\n  kod\n    girinti\n",
    );
    expect(epubWords(text)).toBe(32);
  });

  it("converts to one clean HTML file with chapters, internal links and images", () => {
    const html = epubToHtml(book, { images: true });
    expect(html).toContain('<html lang="tr">');
    expect(html).toContain("<title>Küçük &amp; Kitap</title>");
    expect(html).toContain('<p class="byline">Ayşe Yazar, B. Writer</p>');
    expect(html).toContain('<section id="c1">\n<h1>Birinci Bölüm</h1>');
    expect(html).toContain('<p>Bir  <em>gün</em>\n  bir <a href="#c3-n1">not</a> ve <a href="https://example.com/">site</a> ve kötü.</p>');
    expect(html).toContain('<p id="c3-n1">Dipnot <b>metni</b>.</p>');
    expect(html).toContain('<ul><li>Elma</li><li>Armut<ul><li>Ankara</li></ul></li></ul>');
    expect(html).toContain(`<img src="data:image/png;base64,${Buffer.from(PNG).toString("base64")}" alt="Resim">`);
    expect(html).toContain('<td colspan="2">A</td>');
    expect(html).toContain('<a href="#c1">Bir</a>');
    for (const bad of ["onclick", "script", "javascript", "<form", "<input", "style=", "class=\"c\"", "gizli", "color:red"]) expect(html).not.toContain(bad);
    expect(epubToHtml(book, { images: false })).not.toContain("<img");
  });

  it("refuses non-EPUB files and DRM, but accepts font obfuscation", () => {
    expect(() => readEpub(new Uint8Array([1, 2]))).toThrow();
    expect(() => readEpub(zipSync({ "a.txt": strToU8("x") }))).toThrow();
    const drm = '<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/><enc:CipherData><enc:CipherReference URI="OEBPS/text/ch2.xhtml"/></enc:CipherData></enc:EncryptedData></encryption>';
    expect(() => readEpub(epub({ "META-INF/encryption.xml": strToU8(drm) }))).toThrow(/encrypted/);
    const fonts = '<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/><enc:CipherData><enc:CipherReference URI="OEBPS/fonts/a.otf"/></enc:CipherData></enc:EncryptedData></encryption>';
    expect(readEpub(epub({ "META-INF/encryption.xml": strToU8(fonts) })).chapters).toHaveLength(3);
  });
});
