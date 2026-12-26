import { PDFDocument, degrees } from "pdf-lib";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { annotatePdf, arrowHead, type Annot } from "@/tools/pdf/annotate/annotate";

async function source(spec: { rotate?: number; crop?: [number, number, number, number] }[]) {
  const doc = await PDFDocument.create();
  for (const s of spec) {
    const p = doc.addPage([600, 800]);
    if (s.rotate) p.setRotation(degrees(s.rotate));
    if (s.crop) p.setCropBox(...s.crop);
  }
  return doc.save();
}

/** Annotations as PDF.js reads them, with their rectangle as shares of the shown page. */
async function read(bytes: Uint8Array) {
  const doc = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const out: { page: number; subtype: string; box: number[]; contents: string; hasAppearance: boolean }[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    for (const a of await page.getAnnotations()) {
      const [x1, y1, x2, y2] = a.rect as number[];
      const r = [...vp.convertToViewportPoint(x1!, y1!), ...vp.convertToViewportPoint(x2!, y2!)];
      const box = [Math.min(r[0]!, r[2]!) / vp.width, Math.min(r[1]!, r[3]!) / vp.height, Math.max(r[0]!, r[2]!) / vp.width, Math.max(r[1]!, r[3]!) / vp.height].map((v) => Math.round(v * 1000) / 1000);
      out.push({ page: i, subtype: a.subtype as string, box, contents: (a.contentsObj as { str: string } | undefined)?.str ?? "", hasAppearance: !!a.hasAppearance });
    }
  }
  return out;
}

const base = { color: "#ffd400", width: 2 };

describe("Annotate PDF", () => {
  it("adds every kind as an annotation with an appearance, where it was drawn", async () => {
    const annots: Annot[] = [
      { ...base, kind: "highlight", page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 },
      { ...base, kind: "rect", page: 0, x: 0.5, y: 0.5, w: 0.2, h: 0.1, color: "#e53935" },
      { ...base, kind: "ellipse", page: 0, x: 0.1, y: 0.6, w: 0.2, h: 0.2 },
      { ...base, kind: "ink", page: 0, points: [[[0.2, 0.9], [0.3, 0.85], [0.4, 0.9]]] },
      { ...base, kind: "arrow", page: 0, points: [[[0.6, 0.1], [0.9, 0.3]]] },
      { ...base, kind: "note", page: 0, x: 0.8, y: 0.8, text: "Kontrol edin: ğüşİ 日本 🎉" },
      { ...base, kind: "note", page: 0, x: 0.5, y: 0.5, text: "   " },
    ];
    const r = await annotatePdf(await source([{}]), { annotations: annots, flatten: false, date: "2026-12-26T10:00:00Z" });
    expect(r).toMatchObject({ pageCount: 1, added: 6, pages: 1 });
    const got = await read(r.bytes);
    expect(got.map((a) => a.subtype)).toEqual(["Highlight", "Square", "Circle", "Ink", "Line", "Text"]);
    expect(got.every((a) => a.hasAppearance)).toBe(true);
    expect(got[0]!.box).toEqual([0.1, 0.2, 0.4, 0.25]);
    // The stroke sits on the drawn edge, so the box grows by half the width (1 pt of 600 × 800).
    expect(got[1]!.box).toEqual([0.498, 0.499, 0.702, 0.601]);
    expect(got[5]!.contents).toBe("Kontrol edin: ğüşİ 日本 🎉");
    expect(got[5]!.box.slice(0, 2)).toEqual([0.8, 0.8]);
  });

  it("follows rotated pages and crop boxes", async () => {
    const src = await source([{ rotate: 90 }, { crop: [100, 100, 400, 500] }, { rotate: 270, crop: [50, 0, 500, 700] }]);
    const box = { kind: "highlight" as const, x: 0.1, y: 0.2, w: 0.3, h: 0.1, ...base };
    const r = await annotatePdf(src, { annotations: [0, 1, 2].map((page) => ({ ...box, page })), flatten: false });
    const got = await read(r.bytes);
    for (const a of got) expect(a.box).toEqual([0.1, 0.2, 0.4, 0.3]);
  });

  it("can paint drawings into the page, keeping notes as notes", async () => {
    const r = await annotatePdf(await source([{}]), {
      annotations: [
        { ...base, kind: "rect", page: 0, x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
        { ...base, kind: "note", page: 0, x: 0.5, y: 0.5, text: "stays" },
      ],
      flatten: true,
    });
    expect((await read(r.bytes)).map((a) => a.subtype)).toEqual(["Text"]);
    const doc = await getDocument({ data: r.bytes.slice(), verbosity: 0 }).promise;
    const ops = await (await doc.getPage(1)).getOperatorList();
    expect(ops.fnArray.filter((f) => f === OPS.paintFormXObjectBegin).length).toBe(1);
  });

  it("keeps existing annotations and refuses empty or out-of-range work", async () => {
    const once = await annotatePdf(await source([{}, {}]), { annotations: [{ ...base, kind: "rect", page: 1, x: 0.1, y: 0.1, w: 0.1, h: 0.1 }], flatten: false });
    const twice = await annotatePdf(once.bytes, { annotations: [{ ...base, kind: "ellipse", page: 1, x: 0.5, y: 0.5, w: 0.1, h: 0.1 }], flatten: false });
    expect((await read(twice.bytes)).map((a) => `${a.page}:${a.subtype}`)).toEqual(["2:Square", "2:Circle"]);
    await expect(annotatePdf(once.bytes, { annotations: [], flatten: false })).rejects.toMatchObject({ code: "invalid_pages" });
    await expect(annotatePdf(once.bytes, { annotations: [{ ...base, kind: "rect", page: 5, x: 0, y: 0, w: 0.1, h: 0.1 }], flatten: false })).rejects.toMatchObject({ code: "invalid_pages" });
    await expect(annotatePdf(once.bytes, { annotations: [{ ...base, kind: "note", page: 0, x: 0, y: 0, text: "" }], flatten: false })).rejects.toMatchObject({ code: "invalid_pages" });
  });

  it("draws arrowheads behind the tip", () => {
    const [a, b] = arrowHead(0, 0, 100, 0, 2);
    expect(a!.x).toBeLessThan(100);
    expect(b!.x).toBeLessThan(100);
    expect(Math.round(a!.y + b!.y)).toBe(0);
  });
});
