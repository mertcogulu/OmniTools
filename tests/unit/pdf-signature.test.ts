import { PDFDocument, degrees } from "pdf-lib";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { addSignature, signatureBox } from "@/tools/pdf/stamp/signature";
import { encodePng } from "../../scripts/lib/image-encoders.mjs";

type M = [number, number, number, number, number, number];
const mul = (m: M, n: M): M => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const apply = (m: M, x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]] as const;

/** Every image drawn, as the box PDF.js shows it in (origin top left). */
async function images(bytes: Uint8Array) {
  const doc = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const out: { page: number; cx: number; cy: number; w: number; h: number }[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    const ops = await page.getOperatorList();
    const stack: M[] = [];
    let ctm: M = [1, 0, 0, 1, 0, 0];
    ops.fnArray.forEach((fn, k) => {
      if (fn === OPS.save) stack.push(ctm);
      else if (fn === OPS.restore) ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
      else if (fn === OPS.transform) ctm = mul(ctm, ops.argsArray[k] as M);
      else if (fn === OPS.paintImageXObject) {
        const pts = [apply(ctm, 0, 0), apply(ctm, 1, 0), apply(ctm, 1, 1), apply(ctm, 0, 1)].map(([x, y]) => vp.convertToViewportPoint(x, y));
        const xs = pts.map((p) => p[0]);
        const ys = pts.map((p) => p[1]);
        out.push({ page: i, cx: (Math.min(...xs) + Math.max(...xs)) / 2, cy: (Math.min(...ys) + Math.max(...ys)) / 2, w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
      }
    });
  }
  return out;
}

/** A 60 × 20 px PNG with transparency. */
const png = () => ({ bytes: encodePng(60, 20, (x: number) => [0, 0, 120, x % 2 ? 255 : 0]), kind: "png" as const });

describe("PDF signature", () => {
  it("places the box at the clicked spot and keeps it on the page", () => {
    expect(signatureBox({ width: 60, height: 20 }, { width: 400, height: 600 }, { x: 0.5, y: 0.5, width: 0.3 })).toEqual({ x: 140, y: 280, width: 120, height: 40 });
    // Near the bottom-right corner the box moves in.
    expect(signatureBox({ width: 60, height: 20 }, { width: 400, height: 600 }, { x: 1, y: 1, width: 0.3 })).toEqual({ x: 280, y: 0, width: 120, height: 40 });
    // A tall image never grows past the page height.
    expect(signatureBox({ width: 10, height: 100 }, { width: 400, height: 600 }, { x: 0.5, y: 0.5, width: 1 }).height).toBe(600);
  });

  it("signs the chosen pages where the preview showed it, rotated pages included", async () => {
    const src = await PDFDocument.create();
    src.addPage([400, 600]);
    src.addPage([400, 600]).setRotation(degrees(90));
    const r = await addSignature(await src.save(), png(), { pages: [0, 1, 1], x: 0.75, y: 0.9, width: 0.25 });
    expect(r).toMatchObject({ pageCount: 2, signed: 2 });
    const found = await images(r.bytes);
    expect(found).toHaveLength(2);
    // Upright page: 400 × 600, signature 100 × 33.3 centred at (300, 540).
    expect(found[0]!.cx).toBeCloseTo(300, 1);
    expect(found[0]!.cy).toBeCloseTo(540, 1);
    expect(found[0]!.w).toBeCloseTo(100, 1);
    expect(found[0]!.h).toBeCloseTo(100 / 3, 1);
    // Turned page shows as 600 × 400: signature 150 × 50 centred at (450, 360).
    expect(found[1]!.cx).toBeCloseTo(450, 1);
    expect(found[1]!.cy).toBeCloseTo(360, 1);
    expect(found[1]!.w).toBeCloseTo(150, 1);
    expect(found[1]!.h).toBeCloseTo(50, 1);
    // The image is stored once, not once per page.
    const count = (b: Uint8Array) => Buffer.from(b).toString("latin1").match(/\/Subtype\s*\/Image/g)?.length;
    const one = await addSignature(await src.save(), png(), { pages: [0], x: 0.5, y: 0.5, width: 0.25 });
    expect(count(r.bytes)).toBe(count(one.bytes));
  });

  it("refuses pages that do not exist", async () => {
    const src = await PDFDocument.create();
    src.addPage();
    await expect(addSignature(await src.save(), png(), { pages: [3], x: 0.5, y: 0.5, width: 0.3 })).rejects.toThrow(/invalid_pages/);
  });
});
