import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { docxToHtml, docxToText, readDocx } from "@/tools/office/docx";
import { writeDocx } from "@/tools/office/docx-writer";
import { htmlToDocxModel } from "@/tools/office/html-to-docx";

// 2×1 PNG.
const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4zwAE/wEHAAH/4iOeWQAAAABJRU5ErkJggg==";
const HTML = `<!DOCTYPE html><html><head><title>Rapor &amp; Plan</title><style>p{color:red}</style><script>alert(1)</script></head><body>
<h1 style="text-align:center">Başlık</h1>
<p>Bu <b>kalın</b>, <em>italik</em>, <u>altı çizili</u>, <s>çizili</s>, H<sub>2</sub>O ve x<sup>2</sup>.
   Bir <a href="https://example.com/?a=1&amp;b=2">bağlantı</a>, <a href="javascript:alert(1)">kötü</a> ve <code>kod</code>.</p>
<p>Satır bir<br>satır iki</p>
<ul><li>Elma</li><li>Armut<ul><li>Ankara</li></ul></li></ul>
<ol><li>Bir</li><li>İki</li></ol>
<ol><li>Yeniden bir</li></ol>
<blockquote><p>Alıntı metni</p></blockquote>
<pre>  girintili
    kod</pre>
<table><thead><tr><th>Ad</th><th>Not</th></tr></thead><tbody><tr><td colspan="2">Birleşik</td></tr><tr><td>A</td></tr></tbody></table>
<p><img src="data:image/png;base64,${PNG_B64}" alt="Grafik"> <img src="https://example.com/x.png" alt="Uzak"></p>
<div>Div <span style="font-weight:bold">kalın span</span></div>
<form><input value="x"></form>
</body></html>`;

describe("HTML to DOCX", () => {
  const model = htmlToDocxModel(HTML);

  it("builds the document model", () => {
    expect(model.title).toBe("Rapor & Plan");
    expect(model.skippedImages).toBe(1);
    expect(model.media.size).toBe(1);
    const [h1, p1] = model.blocks;
    expect(h1).toEqual({ type: "p", heading: 1, align: "center", runs: [{ text: "Başlık" }] });
    expect(p1).toMatchObject({ type: "p", heading: 0 });
    const runs = (p1 as { runs: { text: string }[] }).runs;
    expect(runs.map((r) => r.text).join("")).toBe("Bu kalın, italik, altı çizili, çizili, H2O ve x2. Bir bağlantı, kötü ve kod.");
    expect(runs).toContainEqual({ text: "bağlantı", href: "https://example.com/?a=1&b=2" });
    expect(runs.find((r) => r.text.includes("kötü"))).not.toHaveProperty("href");
    expect(runs).toContainEqual({ text: "2", sub: true });
    expect(runs).toContainEqual({ text: "kod", mono: true });
  });

  it("writes a DOCX that reads back with the same structure", () => {
    const bytes = writeDocx(model.blocks, model.media, { font: "Calibri", size: 11, title: model.title, lang: "tr-TR" });
    const files = unzipSync(bytes);
    expect(Object.keys(files)).toContain("word/media/image1.png");
    const doc = new TextDecoder().decode(files["word/document.xml"]);
    expect(doc).toContain('<wp:extent cx="19050" cy="9525"/>');
    expect(doc).toContain('<w:pStyle w:val="Quote"/>');
    expect(doc).toContain('<w:pStyle w:val="Code"/>');
    expect(doc).not.toMatch(/alert|javascript|color:red/);
    const back = readDocx(bytes);
    expect(back.title).toBe("Rapor & Plan");
    expect(docxToText(back)).toBe(
      [
        "Başlık",
        "Bu kalın, italik, altı çizili, çizili, H2O ve x2. Bir bağlantı, kötü ve kod.",
        "Satır bir\nsatır iki",
        "• Elma",
        "• Armut",
        "  • Ankara",
        "1. Bir",
        "2. İki",
        "1. Yeniden bir",
        "Alıntı metni",
        "  girintili\n    kod",
        "Ad\tNot",
        "Birleşik",
        "A\t",
        "",
        "[Uzak]",
        "Div kalın span",
      ].join("\n") + "\n",
    );
    const html = docxToHtml(back, { images: true });
    expect(html).toContain('<h1 style="text-align:center">Başlık</h1>');
    expect(html).toContain('<strong>kalın</strong>, <em>italik</em>, <u>altı çizili</u>, <s>çizili</s>, H<sub>2</sub>O ve x<sup>2</sup>');
    expect(html).toContain('<a href="https://example.com/?a=1&amp;b=2">bağlantı</a>');
    expect(html).toContain("<ul><li>Elma</li><li>Armut<ul><li>Ankara</li></ul></li></ul>");
    expect(html).toContain(`<img src="data:image/png;base64,${PNG_B64}" alt="Grafik">`);
    expect(html).toContain('<td colspan="2">');
    expect(html).toContain("<strong>Ad</strong>");
  });

  it("handles plain text, empty input and loose fragments", () => {
    expect(htmlToDocxModel("").blocks).toEqual([]);
    expect(htmlToDocxModel("Just text &lt;3").blocks).toEqual([{ type: "p", heading: 0, runs: [{ text: "Just text <3" }] }]);
    expect(htmlToDocxModel("<li>loose</li><p>a</p>b").blocks.map((b) => (b.type === "p" ? b.runs.map((r) => r.text).join("") : ""))).toEqual(["loose", "a", "b"]);
    const bytes = writeDocx([], new Map(), { font: "Arial", size: 12 });
    expect(readDocx(bytes).blocks).toHaveLength(1);
  });
});
