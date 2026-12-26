import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ToolError } from "@/lib/validation/errors";
import { writeCfb } from "@/tools/office/cfb";
import { OldWordError, readDoc } from "@/tools/office/doc";
import type { Block, Paragraph, Run } from "@/tools/office/docx";
import { writeXls } from "@/tools/office/xls";
import { BOLD, buildDoc, depth, IN_TABLE, ITALIC, le16, le32, sp, type Bytes, type TP } from "./doc-builder";

/* ---------- helpers for reading results ---------- */

const paras = (blocks: Block[]) => blocks.filter((b): b is Paragraph => b.type === "p");
const fmt = (r: Run) =>
  Object.keys(r)
    .filter((k) => k !== "text" && k !== "image")
    .sort()
    .join(",");
const runsOf = (p: Paragraph) => p.runs.map((r) => [r.text, fmt(r)]);

describe("Word 97–2003 reader", () => {
  it("reads text, character formatting, styles, alignment and the title", () => {
    const doc = readDoc(
      buildDoc({
        title: "Quarterly report",
        paras: [
          { istd: 1, runs: ["Results ", ["in bold", sp(0x0835, 0x80)], ["and italic", ITALIC]] },
          { istd: 13, runs: ["Chapter heading"] },
          {
            papx: sp(0x2403, 1),
            runs: ["Plain ", ["bold", BOLD], " ", ["under", sp(0x2a3e, 1)], ["sup", sp(0x2a48, 1)], ["sub", sp(0x2a48, 2)], ["struck", sp(0x0837, 1)], ["hidden", sp(0x083c, 1)], ["deleted", sp(0x0800, 1)], [" strong", sp(0x4a30, ...le16(12))]],
          },
          { istd: 11, runs: ["Quoted ", ["upright", sp(0x0836, 0x81)]] },
          { papx: sp(0x2461, 3), runs: ["Tab\there\u000bnew line\u001ehyphen"] },
        ],
      }),
    );
    expect(doc.title).toBe("Quarterly report");
    const [h1, h2, body, quote, last] = paras(doc.blocks);
    expect(h1.heading).toBe(1);
    // A heading's bold comes from its style: only direct formatting stays on the runs.
    expect(runsOf(h1)).toEqual([
      ["Results in bold", ""],
      ["and italic", "italic"],
    ]);
    expect(h2.heading).toBe(1);
    expect(body.heading).toBe(0);
    expect(body.align).toBe("center");
    expect(runsOf(body)).toEqual([
      ["Plain ", ""],
      ["bold", "bold"],
      [" ", ""],
      ["under", "underline"],
      ["sup", "sup"],
      ["sub", "sub"],
      ["struck", "strike"],
      [" strong", "bold"],
    ]);
    expect(runsOf(quote)).toEqual([
      ["Quoted ", "italic"],
      ["upright", ""],
    ]);
    expect(last.align).toBe("justify");
    expect(last.runs[0].text).toBe("Tab\there\nnew line\u2011hyphen");
    expect(doc.info).toEqual({ skippedImages: 0, nFib: 0xc1 });
  });

  it("reads numbered and bulleted lists from the list tables", () => {
    const item = (text: string, ilfo: number, ilvl = 0, istd = 0): TP => ({ istd, papx: [...sp(0x460b, ...le16(ilfo)), ...sp(0x260a, ilvl)], runs: [text] });
    const doc = readDoc(
      buildDoc({
        lists: [
          { lsid: 0x111, nfcs: [0, 4, 2, 0, 0, 0, 0, 0, 0] },
          { lsid: 0x222, simple: true, nfcs: [0x17] },
          { lsid: 0x333, simple: true, nfcs: [0xff] },
        ],
        lfos: [0x222, 0x111, 0x333],
        paras: [item("First", 2), item("Nested", 2, 1), item("Dot", 1), item("No number", 3), item("Heading in a list", 2, 0, 1), { runs: ["After"] }],
      }),
    );
    const ps = paras(doc.blocks);
    expect(ps.map((p) => p.list)).toEqual([
      { ordered: true, level: 0, numId: "2" },
      { ordered: true, level: 1, numId: "2" },
      { ordered: false, level: 0, numId: "1" },
      undefined,
      undefined,
      undefined,
    ]);
    expect(ps[4].heading).toBe(1);
  });

  it("rebuilds tables: rows, cells, a nested table and merged cells", () => {
    const tdef = (cells: number[]) => {
      const body = [cells.length, ...Array.from({ length: cells.length + 1 }, (_, k) => le16(k * 2000)).flat(), ...cells.flatMap((horz) => [...le16(horz), ...new Array(18).fill(0)])];
      return sp(0xd608, ...le16(body.length + 1), ...body);
    };
    const doc = readDoc(
      buildDoc({
        paras: [
          { runs: ["Before"] },
          { runs: ["A"], mark: 7, papx: IN_TABLE },
          { runs: ["x"], papx: [...depth(2), ...sp(0x244b, 1)] },
          { runs: ["y"], papx: [...depth(2), ...sp(0x244b, 1)] },
          { runs: [], papx: [...depth(2), ...sp(0x244c, 1), ...sp(0x244b, 1)] },
          { runs: ["after inner"], mark: 7, papx: IN_TABLE },
          { runs: [], mark: 7, papx: [...IN_TABLE, ...sp(0x2417, 1), ...tdef([0, 0])] },
          { runs: ["wide"], mark: 7, papx: IN_TABLE },
          { runs: [], mark: 7, papx: IN_TABLE },
          { runs: [], mark: 7, papx: [...IN_TABLE, ...sp(0x2417, 1), ...tdef([1, 2])] },
          { runs: ["Between"] },
          { runs: ["Word 97 cell"], mark: 7, papx: sp(0x2416, 1) },
          { runs: [], mark: 7, papx: [...sp(0x2416, 1), ...sp(0x2417, 1)] },
          { runs: ["After"] },
        ],
      }),
    );
    const text = (b: Block): unknown => (b.type === "p" ? b.runs.map((r) => r.text).join("") : { rows: b.rows.map((r) => r.cells.map((c) => ({ span: c.span, blocks: c.blocks.map(text) }))) });
    expect(doc.blocks.map(text)).toEqual([
      "Before",
      {
        rows: [
          [
            { span: 1, blocks: ["A"] },
            { span: 1, blocks: [{ rows: [[{ span: 1, blocks: ["x"] }, { span: 1, blocks: ["y"] }]] }, "after inner"] },
          ],
          [{ span: 2, blocks: ["wide"] }],
        ],
      },
      "Between",
      { rows: [[{ span: 1, blocks: ["Word 97 cell"] }]] },
      "After",
    ]);
  });

  it("shows field results, links HYPERLINK fields and drops field codes", () => {
    const doc = readDoc(
      buildDoc({
        paras: [
          { runs: ["Visit \u0013 HYPERLINK \"https://example.com/a\" \u0014", ["our site", sp(0x2a3e, 1)], "\u0015 today."] },
          { runs: ["Page \u0013 PAGE \u00143\u0015, entry\u0013 TC \"Hidden\" \u0015."] },
          { runs: ["\u0013 HYPERLINK \\l \"_Toc1\" \u0014Intro\t\u0013 PAGEREF _Toc1 \\h \u00142\u0015\u0015"] },
        ],
      }),
    );
    const [a, b, c] = paras(doc.blocks);
    expect(a.runs.map((r) => [r.text, r.href ?? ""])).toEqual([
      ["Visit ", ""],
      ["our site", "https://example.com/a"],
      [" today.", ""],
    ]);
    expect(b.runs.map((r) => r.text).join("")).toBe("Page 3, entry.");
    expect(c.runs.map((r) => [r.text, r.href ?? ""])).toEqual([["Intro\t2", ""]]);
  });

  it("reads 8-bit and UTF-16 pieces stored out of order", () => {
    const doc = readDoc(
      buildDoc({
        pieces: [
          { from: 0, compressed: true },
          { from: 8, compressed: false },
        ],
        paras: [{ runs: ["caf\u00e9 \u20ac5 ", ["\u041f\u0440\u0438\u0432\u0435\u0442", BOLD]] }, { runs: ["\u4e2d\u6587"] }],
      }),
    );
    expect(paras(doc.blocks).map(runsOf)).toEqual([
      [
        ["caf\u00e9 \u20ac5 ", ""],
        ["\u041f\u0440\u0438\u0432\u0435\u0442", "bold"],
      ],
      [["\u4e2d\u6587", ""]],
    ]);
  });

  it("carries inline and floating PNG and JPEG pictures and counts the others", () => {
    const png = [...readFileSync("tests/fixtures/graphic.png")];
    const jpeg = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9];
    const blip = (type: number, inst: number, img: Bytes) => [...le16(inst << 4), ...le16(type), ...le32(17 + img.length), ...new Array(16).fill(7), 0xff, ...img];
    const fbse = (bt: number, blipBytes: Bytes, foDelay = 0, size = blipBytes.length) => {
      const body = [bt, bt, ...new Array(16).fill(7), ...le16(0xff), ...le32(size), ...le32(1), ...le32(foDelay), 0, 0, 0, 0, ...blipBytes];
      return [...le16(2 | (bt << 4)), ...le16(0xf007), ...le32(body.length), ...body];
    };
    const picf = (rec: Bytes) => {
      const total = 68 + 8 + rec.length;
      const head = [...le32(total), ...le16(0x44), ...le16(0x64), ...new Array(60).fill(0)];
      return [...head, ...le16(0x000f), ...le16(0xf004), ...le32(0), ...rec];
    };
    const inlinePng = picf(fbse(6, blip(0xf01e, 0x6e0, png)));
    const inlineEmf = picf(fbse(2, [...le16(0x3d4 << 4), ...le16(0xf01a), ...le32(16 + 34 + 4), ...new Array(16 + 34 + 4).fill(1)]));
    const data = [...new Array(16).fill(0), ...inlinePng, ...inlineEmf];
    const jpegBlip = blip(0xf01d, 0x46a, jpeg);
    const rec = (ver: number, inst: number, type: number, body: Bytes) => [...le16(ver | (inst << 4)), ...le16(type), ...le32(body.length), ...body];
    const doc = readDoc(
      buildDoc({
        data,
        tail: () => jpegBlip,
        dgg: (tailAt) => [
          ...rec(0xf, 0, 0xf000, [...rec(0, 0, 0xf006, new Array(16).fill(0)), ...rec(0xf, 1, 0xf001, fbse(5, [], tailAt, jpegBlip.length))]),
          0,
          ...rec(0xf, 0, 0xf002, [...rec(0, 1, 0xf008, new Array(8).fill(0)), ...rec(0xf, 0, 0xf003, rec(0xf, 0, 0xf004, [...rec(2, 75, 0xf00a, [...le32(1025), ...le32(0xa00)]), ...rec(3, 1, 0xf00b, [...le16(0x4104), ...le32(1)])]))]),
        ],
        spa: [{ cp: 23, spid: 1025 }],
        paras: [
          { runs: ["Inline ", ["\u0001", [...sp(0x0855, 1), ...sp(0x6a03, ...le32(16))]], " end"] },
          { runs: [["\u0001", [...sp(0x0855, 1), ...sp(0x6a03, ...le32(16 + inlinePng.length))]], "Floating ", ["\u0008", sp(0x0855, 1)]] },
        ],
      }),
    );
    const [first, second] = paras(doc.blocks);
    expect(first.runs.map((r) => r.image?.path ?? r.text)).toEqual(["Inline ", "word/media/image1.png", " end"]);
    expect(second.runs.map((r) => r.image?.path ?? r.text)).toEqual(["Floating ", "word/media/image2.jpg"]);
    expect([...doc.read("word/media/image1.png")!]).toEqual(png);
    expect([...doc.read("word/media/image2.jpg")!]).toEqual(jpeg);
    expect(doc.media.map((m) => m.mime)).toEqual(["image/png", "image/jpeg"]);
    expect(doc.info.skippedImages).toBe(1);
  });

  it("reads a document written by another program (macOS textutil)", () => {
    const doc = readDoc(new Uint8Array(readFileSync("tests/fixtures/word97-textutil.doc")));
    const lines = (bs: Block[]): string[] => bs.flatMap((b) => (b.type === "p" ? [b.runs.map((r) => r.text).join("")] : b.rows.flatMap((r) => r.cells.map((c) => `[${c.span}] ${lines(c.blocks).join(" / ")}`))));
    expect(lines(doc.blocks)).toEqual(["Heading One", "Heading Two", "See the site now. H2O and x2, struck.", "\t1\tAlpha", "\t2\tBeta", "\t1\tBeta one", "\t\u2022\tDot", "[1] Outer A", "[1] In 1 / In 2", "[2] Wide", "\ufffc after image", "Right"]);
    const p = paras(doc.blocks);
    expect(runsOf(p[2]).filter(([, f]) => f)).toEqual([
      ["the site", "underline"],
      ["2", "sub"],
      ["2", "sup"],
      ["struck", "strike"],
    ]);
    expect(p[p.length - 1].align).toBe("right");
  });

  it("explains files it can't read", () => {
    const code = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return e instanceof ToolError ? e.code : e instanceof OldWordError ? "old" : String(e);
      }
      return "read";
    };
    const simple = { paras: [{ runs: ["x"] }] };
    expect(code(() => readDoc(buildDoc({ ...simple, flags: 0x1300 })))).toBe("encrypted");
    expect(code(() => readDoc(buildDoc({ ...simple, nFib: 0x68 })))).toBe("old");
    expect(code(() => readDoc(writeCfb([{ name: "EncryptionInfo", data: new Uint8Array(64) }, { name: "EncryptedPackage", data: new Uint8Array(64) }])))).toBe("encrypted");
    expect(code(() => readDoc(writeXls([{ name: "S", rows: [["a"]] }], { types: false, header: false })))).toBe("wrong_format");
    expect(code(() => readDoc(new TextEncoder().encode("PK\u0003\u0004 not a doc")))).toBe("wrong_format");
    expect(code(() => readDoc(buildDoc({ ...simple, badPieces: true })))).toBe("corrupt");
  });
});
