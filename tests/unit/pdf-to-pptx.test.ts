import { strFromU8, unzipSync } from "fflate";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { writePptx, type PptxSlide } from "@/tools/office/pptx-writer";
import type { LayoutPage, LayoutRun } from "@/tools/pdf/convert/layout";
import { extractLayoutPage } from "@/tools/pdf/convert/layout-extract";
import { fontFamily, groupLines, pagesToSlides, type Glyph, type PageInput } from "@/tools/pdf/convert/pdf-to-pptx";

const run = (str: string, x: number, y: number, size = 12, extra: Partial<LayoutRun> = {}): LayoutRun => ({ str, x, y, w: str.length * size * 0.5, size, ...extra });
const page = (runs: LayoutRun[], o: Partial<LayoutPage> = {}): LayoutPage => ({ width: 720, height: 540, runs, images: [], ...o });
/** A glyph drawn at the start of each run, in its colour. */
const drawn = (runs: LayoutRun[], color = "000000"): Glyph[] => runs.map((r) => ({ x: r.x + 1, y: r.y, color }));
const texts = (s: PptxSlide) => s.shapes.flatMap((sh) => (sh.type === "text" ? [sh.paragraphs.map((p) => p.runs.map((r) => r.text).join("")).join("\n")] : []));
const unzip = (bytes: Uint8Array) => Object.fromEntries(Object.entries(unzipSync(bytes)).map(([k, v]) => [k, k.endsWith(".xml") || k.endsWith(".rels") ? strFromU8(v) : v]));

describe("PDF to PowerPoint: fonts", () => {
  it("maps PDF font names to families PowerPoint has", () => {
    expect(fontFamily("ABCDEF+TimesNewRomanPS-BoldMT", false, "Arial")).toBe("Times New Roman");
    expect(fontFamily("Helvetica-Oblique", false, "Calibri")).toBe("Arial");
    expect(fontFamily("Calibri-Light", false, "Arial")).toBe("Calibri");
    expect(fontFamily("CourierNewPSMT", false, "Arial")).toBe("Courier New");
    expect(fontFamily("QWERTY+SourceSansPro-Bold", false, "Arial")).toBe("Source Sans Pro");
    expect(fontFamily("g_d0_f1", true, "Arial")).toBe("Courier New");
    expect(fontFamily("g_d0_f1", false, "Arial")).toBe("Arial");
    expect(fontFamily(undefined, false, "Arial")).toBe("Arial");
  });
});

describe("PDF to PowerPoint: text boxes", () => {
  it("groups lines below one another into boxes, and columns and titles into their own", () => {
    const runs = [
      run("Quarterly results", 60, 60, 28, { bold: true }),
      run("Left column one", 60, 120),
      run("Left column two", 60, 135),
      run("Left column three", 60, 150),
      run("Right column one", 400, 120),
      run("Right column two", 400, 135),
      run("Far below", 60, 400),
    ];
    const groups = groupLines(page(runs)).map((g) => g.map((s) => s.text));
    expect(groups).toEqual([["Quarterly results"], ["Left column one", "Left column two", "Left column three"], ["Right column one", "Right column two"], ["Far below"]]);
  });

  it("keeps a heading and a different line spacing apart", () => {
    const runs = [run("Heading", 60, 100, 20), run("Body one", 60, 124), run("Body two", 60, 138), run("Body three", 60, 152), run("Loose", 60, 180)];
    expect(groupLines(page(runs)).map((g) => g.map((s) => s.text))).toEqual([["Heading"], ["Body one", "Body two", "Body three"], ["Loose"]]);
  });

  it("writes one paragraph per line with styles, spaces from gaps, indents and alignment", () => {
    const runs = [
      run("Revenue", 60, 100, 12, { font: "Helvetica" }),
      run("rose", 60 + 7 * 6 + 4, 100, 12, { font: "Helvetica-Bold", bold: true }),
      run("12%", 60 + 7 * 6 + 4 + 4 * 6 + 3, 100, 12, { font: "Helvetica-Bold", bold: true }),
      run("indented line", 84, 114, 12, { font: "Helvetica" }),
      run("Centred title", 300, 300, 16),
      run("A much longer line below", 256, 320, 16),
    ];
    const res = pagesToSlides([{ layout: page(runs), glyphs: [...drawn(runs.slice(0, 1)), ...drawn(runs.slice(1, 3), "C00000"), ...drawn(runs.slice(3))] }], { mode: "look", font: "Arial" });
    const boxes = res.slides[0]!.shapes.filter((s) => s.type === "text");
    expect(boxes).toHaveLength(2);
    const [a, b] = boxes as Extract<PptxSlide["shapes"][number], { type: "text" }>[];
    expect(a!.paragraphs.map((p) => p.runs.map((r) => [r.text, r.bold ?? false, r.color ?? "", r.font]))).toEqual([
      [
        ["Revenue ", false, "", "Arial"],
        ["rose 12%", true, "C00000", "Arial"],
      ],
      [["indented line", false, "", "Arial"]],
    ]);
    expect(a!.paragraphs[1]!.indent).toBeCloseTo(24 * 12700);
    expect(a!.lineSpacing).toBe(14);
    expect(b!.paragraphs.every((p) => p.align === "ctr")).toBe(true);
    // The box starts at the first line's left edge, its first baseline where the spacing puts it.
    expect(a!.x).toBeCloseTo(60 * 12700);
    expect(a!.y).toBeLessThan(100 * 12700 - 12 * 0.8 * 12700);
    expect(res.stats).toMatchObject({ slides: 1, textBoxes: 2, pictures: 0, fitted: 0 });
  });

  it("leaves out text drawn nowhere (a scan's text layer); on white keeps it unless it lies over a picture", () => {
    const visible = [run("Seen", 60, 100)];
    const hidden = [run("Invisible OCR text", 60, 300)];
    const shapes = [run("Type 3 text", 400, 100)];
    const layout = page([...visible, ...hidden, ...shapes], { images: [{ key: "scan", x: 0, y: 200, w: 720, h: 340 }] });
    const pages: PageInput[] = [{ layout, glyphs: drawn(visible), background: "page0" }];
    const look = pagesToSlides(pages, { mode: "look", font: "Arial" });
    expect(texts(look.slides[0]!)).toEqual(["Seen"]);
    expect(look.slides[0]!.background).toBe("page0");
    const white = pagesToSlides([{ ...pages[0]!, background: undefined }], { mode: "white", font: "Arial" });
    expect(texts(white.slides[0]!)).toEqual(["Seen", "Type 3 text"]);
  });

  it("turns very light text black on white slides and keeps it over the page's look", () => {
    const runs = [run("White on blue", 60, 100)];
    const layout = page(runs);
    const look = pagesToSlides([{ layout, glyphs: drawn(runs, "FFFFFF") }], { mode: "look", font: "Arial" });
    const white = pagesToSlides([{ layout, glyphs: drawn(runs, "FFFFFF") }], { mode: "white", font: "Arial" });
    const colour = (r: typeof look) => (r.slides[0]!.shapes[0] as { paragraphs: { runs: { color?: string }[] }[] }).paragraphs[0]!.runs[0]!.color;
    expect(colour(look)).toBe("FFFFFF");
    expect(colour(white)).toBeUndefined();
  });
});

describe("PDF to PowerPoint: slides", () => {
  it("sizes the slide from the first page and fits pages of another shape", () => {
    const res = pagesToSlides(
      [
        { layout: page([], { width: 720, height: 405 }), background: "p0" },
        { layout: page([], { width: 595, height: 842 }), background: "p1" },
      ],
      { mode: "pictures", font: "Arial" },
    );
    expect([res.width, res.height]).toEqual([720 * 12700, 405 * 12700]);
    // With a page of another shape in the deck, every page picture is a picture, not a background.
    expect(res.slides[0]!.background).toBeUndefined();
    expect(res.slides[0]!.shapes[0]).toMatchObject({ type: "picture", media: "p0", x: 0, y: 0, w: 720 * 12700, h: 405 * 12700 });
    const fitted = res.slides[1]!.shapes[0]!;
    expect(fitted).toMatchObject({ type: "picture", media: "p1" });
    expect(fitted.h).toBeCloseTo(405 * 12700);
    expect(fitted.x).toBeGreaterThan(0);
    expect(res.stats).toMatchObject({ slides: 2, fitted: 1, textBoxes: 0 });
  });

  it("keeps slide sizes within PowerPoint's limits", () => {
    const tiny = pagesToSlides([{ layout: page([], { width: 36, height: 36 }) }], { mode: "pictures", font: "Arial" });
    expect(Math.min(tiny.width, tiny.height)).toBeGreaterThanOrEqual(914400);
    const huge = pagesToSlides([{ layout: page([], { width: 14400, height: 7200 }) }], { mode: "pictures", font: "Arial" });
    expect(Math.max(huge.width, huge.height)).toBeLessThanOrEqual(51206400);
    expect(huge.width / huge.height).toBeCloseTo(2);
  });

  it("places the page's pictures on white slides and keeps text-less pages as pictures", () => {
    const res = pagesToSlides(
      [
        { layout: page([run("Caption", 60, 300)], { images: [{ key: "img1", x: 60, y: 40, w: 200, h: 150 }] }), pictures: new Map([["img1", "m1"]]), background: undefined },
        { layout: page([]), background: "scan" },
      ],
      { mode: "white", font: "Arial" },
    );
    expect(res.slides[0]!.shapes[0]).toMatchObject({ type: "picture", media: "m1", x: 60 * 12700, y: 40 * 12700, w: 200 * 12700, h: 150 * 12700 });
    expect(res.slides[1]!.background).toBe("scan");
    expect(res.stats).toMatchObject({ pictures: 1, textless: 1, textBoxes: 1 });
  });
});

describe("PPTX writer", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]);

  it("writes a presentation PowerPoint opens: parts, relationships, sizes, text and pictures", () => {
    const slides: PptxSlide[] = [
      {
        shapes: [
          { type: "text", x: 12700 * 60, y: 12700 * 40, w: 12700 * 300, h: 12700 * 40, lineSpacing: 20, paragraphs: [{ runs: [{ text: "Tom & Jerry <3", size: 18, bold: true, color: "1F3864", font: "Times New Roman" }] }, { runs: [{ text: "Türkçe · Русский", size: 12, italic: true }], indent: 12700 * 20, align: "ctr" }] },
          { type: "picture", x: 0, y: 12700 * 100, w: 12700 * 100, h: 12700 * 100, media: "a" },
          { type: "picture", x: 12700 * 200, y: 12700 * 100, w: 12700 * 100, h: 12700 * 100, media: "a" },
        ],
      },
      { shapes: [], background: "b" },
    ];
    const files = unzip(writePptx(slides, new Map([["a", png], ["b", jpg]]), { width: 9144000, height: 5143500, font: "Arial", title: "Deck <1>", lang: "tr-TR" }));
    expect(Object.keys(files)[0]).toBe("[Content_Types].xml");
    for (const part of ["_rels/.rels", "ppt/presentation.xml", "ppt/_rels/presentation.xml.rels", "ppt/slideMasters/slideMaster1.xml", "ppt/slideLayouts/slideLayout1.xml", "ppt/theme/theme1.xml", "ppt/slides/slide1.xml", "ppt/slides/slide2.xml", "ppt/slides/_rels/slide1.xml.rels", "docProps/core.xml", "docProps/app.xml"]) expect(files[part], part).toBeDefined();
    const types = files["[Content_Types].xml"] as string;
    expect(types).toContain('<Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>');
    expect(types).toContain('Extension="png"');
    expect(types).toContain('Extension="jpg"');
    const pres = files["ppt/presentation.xml"] as string;
    expect(pres).toContain('<p:sldSz cx="9144000" cy="5143500"/>');
    expect(pres.match(/<p:sldId /g)).toHaveLength(2);
    // One picture used twice is stored once.
    expect(Object.keys(files).filter((k) => k.startsWith("ppt/media/"))).toEqual(["ppt/media/image1.png", "ppt/media/image2.jpg"]);
    const s1 = files["ppt/slides/slide1.xml"] as string;
    expect(s1).toContain("Tom &amp; Jerry &lt;3");
    expect(s1).toContain('b="1"');
    expect(s1).toContain('<a:srgbClr val="1F3864"/>');
    expect(s1).toContain('typeface="Times New Roman"');
    expect(s1).toContain('lang="tr-TR"');
    expect(s1).toContain('algn="ctr"');
    expect(s1).toContain('<a:spcPts val="2000"/>');
    expect(s1.match(/<p:pic>/g)).toHaveLength(2);
    expect(files["ppt/slides/_rels/slide1.xml.rels"]).toContain("../media/image1.png");
    expect(files["ppt/slides/slide2.xml"]).toContain("<p:bg><p:bgPr><a:blipFill");
    expect(files["docProps/core.xml"]).toContain("<dc:title>Deck &lt;1&gt;</dc:title>");
    // Every part is well-formed enough to have balanced tags.
    for (const [name, xml] of Object.entries(files)) {
      if (typeof xml !== "string") continue;
      const open = (xml.match(/<[a-zA-Z][^>]*[^/]>/g) ?? []).filter((t) => !t.startsWith("<?")).length;
      const close = (xml.match(/<\/[^>]+>/g) ?? []).length;
      expect(open, name).toBe(close);
    }
  });

  it("keeps slide sizes within what PowerPoint opens", () => {
    const pres = unzip(writePptx([{ shapes: [] }], new Map(), { width: 100, height: 1e12, font: "Arial" }))["ppt/presentation.xml"];
    expect(pres).toContain('<p:sldSz cx="914400" cy="51206400"/>');
  });
});

describe("PDF to PowerPoint: a real PDF", () => {
  it("reads font names from the PDF and builds slides from them", async () => {
    const pdf = await PDFDocument.create();
    const times = await pdf.embedFont(StandardFonts.TimesRomanBold);
    const helv = await pdf.embedFont(StandardFonts.Helvetica);
    const p = pdf.addPage([720, 405]);
    p.drawText("Slide title", { x: 60, y: 330, size: 28, font: times, color: rgb(0.12, 0.22, 0.39) });
    p.drawText("First point", { x: 60, y: 260, size: 14, font: helv });
    p.drawText("Second point", { x: 60, y: 242, size: 14, font: helv });
    const doc = await getDocument({ data: await pdf.save(), verbosity: 0 }).promise;
    const { layout } = await extractLayoutPage(await doc.getPage(1), OPS);
    const res = pagesToSlides([{ layout }], { mode: "white", font: "Calibri" });
    expect([res.width, res.height]).toEqual([720 * 12700, 405 * 12700]);
    const boxes = res.slides[0]!.shapes as Extract<PptxSlide["shapes"][number], { type: "text" }>[];
    expect(boxes.map((b) => b.paragraphs.map((q) => q.runs.map((r) => `${r.text}|${r.font}|${r.size}|${r.bold ?? false}`).join("")))).toEqual([["Slide title|Times New Roman|28|true"], ["First point|Arial|14|false", "Second point|Arial|14|false"]]);
    expect(boxes[1]!.lineSpacing).toBe(18);
    await doc.cleanup();
  });
});
