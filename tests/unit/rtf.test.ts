import { describe, expect, it } from "vitest";
import { docxToText, readDocx } from "@/tools/office/docx";
import { writeDocx } from "@/tools/office/docx-writer";
import { htmlToDocxModel } from "@/tools/office/html-to-docx";
import { mediaMap } from "@/tools/office/odt";
import { readRtf } from "@/tools/office/rtf";

const PNG_HEX = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4zwAE/wEHAAH/4iOeWQAAAABJRU5ErkJggg==", "base64").toString("hex");
const enc = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

/** Written the way Word writes RTF: font charsets, a style sheet, list tables, field links, merged cells. */
const WORD_RTF = String.raw`{\rtf1\ansi\ansicpg1252\deff0\uc1
{\fonttbl{\f0\froman\fcharset162\fprq2{\*\panose 02020603050405020304}Times New Roman;}{\f1\fmodern\fcharset0\fprq1 Courier New;}{\f2\fswiss\fcharset204 Arial;}}
{\colortbl;\red0\green0\blue0;}
{\stylesheet{\ql \f0\fs24 \snext0 Normal;}{\s1\ql \outlinelevel0\b\f0\fs32 \sbasedon0 \snext0 heading 1;}{\s2\ql \b\f0\fs28 \sbasedon0 \snext0 heading 2;}{\*\cs10 \additive Default Paragraph Font;}}
{\*\listtable{\list\listtemplateid100{\listlevel\levelnfc23\levelnfcn23{\leveltext\'01\u-3913 ?;}{\levelnumbers;}}{\listlevel\levelnfc0{\leveltext\'02\'01.;}{\levelnumbers\'01;}}\listid7}{\list\listtemplateid200{\listlevel\levelnfc0\levelnfcn0{\leveltext\'02\'00.;}{\levelnumbers\'01;}}\listid8}}
{\*\listoverridetable{\listoverride\listid7\listoverridecount0\ls1}{\listoverride\listid8\listoverridecount0\ls2}}
{\info{\title Y\'fdll\'fdk Rapor}{\author Somebody}{\creatim\yr2024\mo1\dy2}}
{\header \pard\plain Page header\par}
\pard\plain \s1\outlinelevel0\b\f0 Ba\'fel\'fdk\par
\pard\plain \qc\f0 Ortal\'fd {\b kal\'fdn} {\i\ul alt\'fd \'e7izili} {\strike silik} H{\sub 2}O x{\super 2} {\f1 kod()} \u8364?\u-10179?\u-8704? emoji{\*\bkmkstart b1}{\*\bkmkend b1}\par
\pard\plain\f0 Sat\'fdr\line iki\tab sekme \'93t\'fdrnak\'94 {\field{\*\fldinst{HYPERLINK "https://example.com/a?b=1" }}{\fldrslt{\ul ba\'f0lant\'fd}}} ve {\field{\*\fldinst PAGE}{\fldrslt 3}}.\chftn{\footnote\pard\plain Dipnot metni\par}\par
\pard\plain {\f2 \'cf\'f0\'e8\'e2\'e5\'f2}\par
{\listtext\pard\plain \u-3913 ?\tab}\pard\plain\ls1\ilvl0\f0 Elma\par
{\listtext\pard\plain 1.\tab}\pard\plain\ls1\ilvl1\f0 Alt madde\par
{\listtext\pard\plain 1.\tab}\pard\plain\ls2\ilvl0\f0 Bir\par
{\pntext\pard\plain \'b7\tab}\pard\plain{\*\pn\pnlvlblt\pnf3{\pntxtb \'b7}}\f0 Eski madde\par
\pard\plain\s2 Tablo\par
\trowd\clmgf\cellx2000\clmrg\cellx4000\cellx6000\pard\plain\intbl Birle\'feik\cell\cell Son\cell\row
\trowd\cellx2000\cellx4000\cellx6000\pard\plain\intbl a\cell b\par c\cell \cell\row
\pard\plain {\pict\pngblip\picw2\pich1\picwgoal30\pichgoal15 ${PNG_HEX.slice(0, 40)}
${PNG_HEX.slice(40)}}{\*\nonshppict{\pict\wmetafile8 0102}}\par
\pard\plain {\*\unknowndest secret}Son \{ka\}\~ \\ sat\'fdr\par
}`;

describe("RTF reader", () => {
  const doc = readRtf(enc(WORD_RTF));

  it("decodes text, styles, lists, tables, links and pictures", () => {
    expect(doc.title).toBe("Yıllık Rapor");
    expect(doc.blocks[0]).toEqual({ type: "p", heading: 1, runs: [{ text: "Başlık", bold: true }] });
    expect(doc.blocks[1]).toEqual({
      type: "p",
      heading: 0,
      align: "center",
      runs: [
        { text: "Ortalı " },
        { text: "kalın", bold: true },
        { text: " " },
        { text: "altı çizili", italic: true, underline: true },
        { text: " " },
        { text: "silik", strike: true },
        { text: " H" },
        { text: "2", sub: true },
        { text: "O x" },
        { text: "2", sup: true },
        { text: " " },
        { text: "kod()", mono: true },
        { text: " €😀 emoji" },
      ],
    });
    expect(docxToText(doc)).toBe(
      [
        "Başlık",
        "Ortalı kalın altı çizili silik H2O x2 kod() €😀 emoji",
        "Satır\niki\tsekme “tırnak” bağlantı ve 3.",
        "Привет",
        "• Elma",
        "  1. Alt madde",
        "1. Bir",
        "• Eski madde",
        "Tablo",
        "Birleşik\tSon",
        "a\tb c\t",
        "",
        "Son {ka}\u00a0 \\ satır",
      ].join("\n") + "\n",
    );
    expect((doc.blocks[2] as { runs: unknown[] }).runs).toContainEqual({ text: "bağlantı", underline: true, href: "https://example.com/a?b=1" });
    const table = doc.blocks.find((b) => b.type === "table")!;
    expect(table.type === "table" && table.rows[0]!.cells.map((c) => c.span)).toEqual([2, 1]);
    expect(doc.media).toEqual([{ path: "rtf/image1.png", name: "image1.png", size: 70, mime: "image/png" }]);
    // The WMF copy inside \nonshppict is a duplicate, not a skipped picture; a lone metafile is.
    expect(doc.skippedImages).toBe(0);
    expect(readRtf(enc(String.raw`{\rtf1 {\pict\wmetafile8 0100090000}text\par}`)).skippedImages).toBe(1);
    expect(JSON.stringify(doc.blocks)).not.toMatch(/header|Dipnot|secret|Somebody|Default Paragraph/);
  });

  it("converts to a DOCX that reads back the same", () => {
    const docx = readDocx(writeDocx(doc.blocks, mediaMap(doc), { font: "Calibri", size: 11, title: doc.title }));
    expect(docx.title).toBe("Yıllık Rapor");
    expect(docxToText(docx)).toBe(docxToText(doc));
    expect(docx.media).toHaveLength(1);
  });

  it("reads textutil-style RTF and rejects other files", () => {
    const cocoa = String.raw`{\rtf1\ansi\ansicpg1254\cocoartf2867
{\fonttbl\f0\fswiss\fcharset0 Helvetica;\f1\fmodern\fcharset0 Courier;}
\pard\tx560\pardirnatural\partightenfactor0
\f0\fs24 \cf0 \'d6zel \uc0\u351 ey\
\f1 mono
\f0  son}`;
    const d = readRtf(enc(cocoa));
    expect(d.blocks).toEqual([
      { type: "p", heading: 0, runs: [{ text: "Özel şey" }] },
      { type: "p", heading: 0, runs: [{ text: "mono", mono: true }, { text: " son" }] },
    ]);
    expect(() => readRtf(enc("plain text"))).toThrow(/wrong_format/);
    expect(() => readRtf(enc("{\\rtf1 " + "{".repeat(3000)))).toThrow(/corrupt/);
  });

  it("merges adjacent runs with the same formatting", () => {
    expect(htmlToDocxModel("<p><b>a</b><b>b</b> <i>c</i><em>d</em></p>").blocks[0]).toEqual({ type: "p", heading: 0, runs: [{ text: "ab", bold: true }, { text: " " }, { text: "cd", italic: true }] });
  });
});
