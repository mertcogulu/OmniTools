import { describe, expect, it } from "vitest";
import { ToolError } from "@/lib/validation/errors";
import { blocksToEditorHtml, cleanHtml, documentStats, editorHtmlToModel, imageMime, loadDocument } from "@/tools/office/doc-editor";
import type { Block } from "@/tools/office/docx";
import { writeDocx } from "@/tools/office/docx-writer";
import { writeOdt } from "@/tools/office/odt";

// 2×1 PNG.
const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4zwAE/wEHAAH/4iOeWQAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));

const BLOCKS: Block[] = [
  { type: "p", heading: 1, align: "center", runs: [{ text: "Başlık & <plan>" }] },
  {
    type: "p",
    heading: 0,
    runs: [{ text: "Bu " }, { text: "kalın", bold: true }, { text: ", " }, { text: "italik bağlantı", italic: true, href: "https://example.com/?a=1&b=2" }, { text: " ve H" }, { text: "2", sub: true }, { text: "O." }],
  },
  { type: "p", heading: 0, align: "justify", runs: [{ text: "Satır bir\nsatır iki" }] },
  { type: "p", heading: 0, list: { ordered: false, level: 0, numId: "1" }, runs: [{ text: "Elma" }] },
  { type: "p", heading: 0, list: { ordered: true, level: 1, numId: "2" }, runs: [{ text: "Bir" }] },
  { type: "p", heading: 0, list: { ordered: true, level: 1, numId: "2" }, runs: [{ text: "İki" }] },
  { type: "p", heading: 0, list: { ordered: false, level: 0, numId: "1" }, runs: [{ text: "Armut" }] },
  { type: "p", heading: 0, quote: true, runs: [{ text: "Alıntı" }] },
  { type: "p", heading: 0, code: true, runs: [{ text: "  girintili", mono: true }] },
  { type: "p", heading: 0, code: true, runs: [{ text: "    kod", mono: true }] },
  {
    type: "table",
    rows: [
      { cells: [{ blocks: [{ type: "p", heading: 0, runs: [{ text: "Birleşik" }] }], span: 2 }] },
      { cells: [{ blocks: [{ type: "p", heading: 0, runs: [{ text: "A", strike: true }] }], span: 1 }, { blocks: [], span: 1 }] },
    ],
  },
  { type: "p", heading: 0, runs: [{ text: "", image: { path: "word/media/a.png", alt: "Grafik" } }, { text: "", image: { path: "word/media/b.emf", alt: "EMF" } }] },
];
const read = (path: string) => (path === "word/media/a.png" ? PNG : path.endsWith(".emf") ? new Uint8Array([1, 0, 0, 0]) : null);
/** The model without list ids, which the converter numbers afresh. */
const shape = (blocks: Block[]): unknown =>
  blocks.map((b) => (b.type === "p" ? { ...b, list: b.list && { ordered: b.list.ordered, level: b.list.level } } : { ...b, rows: b.rows.map((r) => ({ cells: r.cells.map((c) => ({ span: c.span, blocks: shape(c.blocks) })) })) }));

describe("document editor HTML", () => {
  const html = blocksToEditorHtml(BLOCKS, read);

  it("draws the model as plain HTML", () => {
    expect(html).toContain('<h1 style="text-align: center">Başlık &amp; &lt;plan&gt;</h1>');
    expect(html).toContain('<a href="https://example.com/?a=1&amp;b=2"><i>italik bağlantı</i></a>');
    expect(html).toContain("H<sub>2</sub>O.");
    expect(html).toContain("Satır bir<br>satır iki");
    expect(html).toContain("<ul><li>Elma<ol><li>Bir</li><li>İki</li></ol></li><li>Armut</li></ul>");
    expect(html).toContain("<blockquote><p>Alıntı</p></blockquote>");
    expect(html).toContain("<pre>  girintili\n    kod</pre>");
    expect(html).toContain('<td colspan="2"><p>Birleşik</p></td>');
    expect(html).toContain("<td><br></td>");
    expect(html).toContain('<img src="data:image/png;base64,');
    // Formats the browser can't show (EMF) are left out rather than shown broken.
    expect(html).not.toContain("EMF");
    expect(blocksToEditorHtml([], read)).toBe("<p><br></p>");
  });

  it("reads back the same document", () => {
    const back = editorHtmlToModel(html);
    expect(back.media.size).toBe(1);
    const [path] = [...back.media.keys()];
    expect(back.media.get(path!)).toEqual(PNG);
    const expected = BLOCKS.slice(0, -1).map((b) => (b.type === "p" && b.code ? { ...b, runs: b.runs.map((r) => ({ text: r.text })) } : b));
    const got = back.blocks.slice(0, -1);
    // Code lines come back as one preformatted paragraph with a line break.
    const codeAt = expected.findIndex((b) => b.type === "p" && b.code);
    expected.splice(codeAt, 2, { type: "p", heading: 0, code: true, runs: [{ text: "  girintili\n    kod" }] });
    expect(shape(got)).toEqual(shape(expected));
    expect(back.blocks.at(-1)).toEqual({ type: "p", heading: 0, runs: [{ text: "", image: { path: path!, alt: "Grafik" } }] });
    // A second pass changes nothing.
    expect(blocksToEditorHtml(back.blocks, (p) => back.media.get(p) ?? null)).toBe(blocksToEditorHtml(editorHtmlToModel(blocksToEditorHtml(back.blocks, (p) => back.media.get(p) ?? null)).blocks, (p) => back.media.get(p) ?? null));
  });

  it("reads what browsers produce while editing", () => {
    // Chrome puts an indented list beside its parent item, aligns with a style and makes <b>, <i>, <strike>.
    const back = editorHtmlToModel(
      '<p style="text-align: right;">Sağda <b>kalın</b> <strike>çizik</strike></p><ul><li>a</li><ul><li>b</li></ul><li>c</li></ul><div>düz <span style="font-weight: bold;">span</span></div><p><br></p>',
    );
    expect(shape(back.blocks)).toEqual([
      { type: "p", heading: 0, align: "right", runs: [{ text: "Sağda " }, { text: "kalın", bold: true }, { text: " " }, { text: "çizik", strike: true }] },
      { type: "p", heading: 0, list: { ordered: false, level: 0 }, runs: [{ text: "a" }] },
      { type: "p", heading: 0, list: { ordered: false, level: 1 }, runs: [{ text: "b" }] },
      { type: "p", heading: 0, list: { ordered: false, level: 0 }, runs: [{ text: "c" }] },
      { type: "p", heading: 0, runs: [{ text: "düz " }, { text: "span", bold: true }] },
      // An empty paragraph (a blank line) stays one.
      { type: "p", heading: 0, runs: [] },
    ]);
  });

  it("cleans pasted HTML down to what the document holds", () => {
    const out = cleanHtml(
      '<html><head><style>p{color:red}</style><script>alert(1)</script></head><body><p class="MsoNormal" style="color:red;font-family:Calibri" onclick="alert(1)">Word <b>metni</b></p><a href="javascript:alert(1)">kötü</a> <img src="x" onerror="alert(1)" alt="uzak"><iframe src="https://example.com"></iframe><h2>Başlık</h2></body></html>',
    );
    expect(out).toBe("<p>Word <b>metni</b></p><p>kötü [uzak]</p><h2>Başlık</h2>");
    expect(out).not.toMatch(/script|style|onclick|onerror|javascript|iframe|class/);
  });

  it("knows the picture formats documents carry", () => {
    expect(imageMime(PNG)).toBe("image/png");
    expect(imageMime(new Uint8Array([0xff, 0xd8, 0xff]))).toBe("image/jpeg");
    expect(imageMime(new TextEncoder().encode("GIF89a"))).toBe("image/gif");
    expect(imageMime(new TextEncoder().encode("RIFF....WEBP"))).toBeNull();
  });

  it("counts words and characters", () => {
    expect(documentStats("Merhaba dünya, it's 3.5 km.\nYeni satır")).toEqual({ words: 7, characters: 37 });
    expect(documentStats("")).toEqual({ words: 0, characters: 0 });
    // A table's innerText: cells apart by tabs.
    expect(documentStats("Ad\tNot\n\t\n")).toEqual({ words: 2, characters: 5 });
  });
});

describe("opening documents", () => {
  const model: Block[] = [
    { type: "p", heading: 1, runs: [{ text: "Rapor" }] },
    { type: "p", heading: 0, runs: [{ text: "Gövde " }, { text: "kalın", bold: true }] },
    { type: "p", heading: 0, list: { ordered: true, level: 0, numId: "x" }, runs: [{ text: "Madde" }] },
  ];
  const media = new Map<string, Uint8Array>();

  it("opens DOCX and ODT, also with the wrong extension", () => {
    const docx = writeDocx(model, media, { font: "Arial", size: 11, title: "Başlık" });
    const odt = writeOdt(model, media, { font: "Arial", size: 11, title: "ODT başlık" });
    const expected = "<h1>Rapor</h1><p>Gövde <b>kalın</b></p><ol><li>Madde</li></ol>";
    // The font and size the files were written in are their own, which the editor takes.
    expect(loadDocument(docx, "a.docx")).toEqual({ html: expected, title: "Başlık", size: 11, font: "Arial" });
    expect(loadDocument(odt, "a.odt")).toEqual({ html: expected, title: "ODT başlık", size: 11, font: "Arial" });
    expect(loadDocument(odt, "a.docx").html).toBe(expected);
    expect(loadDocument(docx, "a.odt").html).toBe(expected);
  });

  it("opens RTF, HTML, Markdown and text", () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    expect(loadDocument(enc("{\\rtf1\\ansi {\\b Kal\\u305?n} metin\\par ikinci}"), "a.rtf").html).toBe("<p><b>Kalın</b> metin</p><p>ikinci</p>");
    expect(loadDocument(enc("<html><head><title>Sayfa</title></head><body><h2>Bölüm</h2><p onclick=x>Metin</p></body></html>"), "a.html")).toEqual({ html: "<h2>Bölüm</h2><p>Metin</p>", title: "Sayfa" });
    expect(loadDocument(enc("# Başlık\n\n- **bir**\n- iki\n\n[bağ](https://example.com) <script>x</script>"), "notes.md").html).toBe(
      '<h1>Başlık</h1><ul><li><b>bir</b></li><li>iki</li></ul><p><a href="https://example.com">bağ</a> &lt;script&gt;x&lt;/script&gt;</p>',
    );
    expect(loadDocument(enc("\uFEFFbir <b>\r\n\r\niki"), "a.txt")).toEqual({ html: "<p>bir &lt;b&gt;</p><p><br></p><p>iki</p>", title: "" });
  });

  it("refuses files that aren't documents", () => {
    const err = (() => {
      try {
        loadDocument(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]), "a.png");
      } catch (e) {
        return e;
      }
    })();
    expect(err).toBeInstanceOf(ToolError);
    expect((err as ToolError).code).toBe("wrong_format");
    expect(() => loadDocument(new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3]), "a.docx")).toThrow(ToolError);
  });
});
