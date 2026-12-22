/**
 * Images to PDF on the synthetic fixtures, verified independently: the output
 * is opened with pdf-lib for structure and drawn with PDF.js (Mozilla's
 * renderer) to check that each picture is upright, where the canvas backend
 * PDF.js uses in Node (@napi-rs/canvas, an optional dependency) is installed.
 */
import { readFileSync } from "node:fs";
import { PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { imagesToPdf } from "@/tools/pdf/images-to-pdf/engine";

const fixture = (name: string) => new Uint8Array(readFileSync(`tests/fixtures/${name}`));
const RED = [220, 30, 30];
const GREEN = [20, 170, 60];
const BLUE = [20, 60, 220];
const YELLOW = [250, 210, 20];

let canvasAvailable = true;
try {
  await import("@napi-rs/canvas");
} catch {
  canvasAvailable = false;
}

/** Colours at the four quadrant centres of page 1, rendered by PDF.js. */
async function quadrantColours(pdf: Uint8Array) {
  const task = getDocument({ data: pdf.slice(), verbosity: 0, disableFontFace: true });
  const doc = await task.promise;
  try {
    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale: 2 });
    // PDF.js types canvasFactory loosely; in Node it is backed by @napi-rs/canvas.
    const factory = doc.canvasFactory as {
      create(w: number, h: number): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D };
    };
    const { canvas, context } = factory.create(Math.round(viewport.width), Math.round(viewport.height));
    await page.render({ canvas, canvasContext: context, viewport }).promise;
    const { width, height } = canvas;
    const at = (fx: number, fy: number) => [...context.getImageData(Math.floor(width * fx), Math.floor(height * fy), 1, 1).data.slice(0, 3)];
    return { width, height, tl: at(0.25, 0.25), tr: at(0.75, 0.25), bl: at(0.25, 0.75), br: at(0.75, 0.75) };
  } finally {
    await task.destroy();
  }
}

function expectColour(actual: number[], expected: number[], label: string) {
  for (let c = 0; c < 3; c++) expect(Math.abs(actual[c] - expected[c]), `${label}: ${actual} vs ${expected}`).toBeLessThanOrEqual(12);
}

describe("JPG to PDF on fixtures", () => {
  it.skipIf(!canvasAvailable)("draws a sideways phone photo upright (EXIF orientation 6)", async () => {
    const out = await imagesToPdf([{ name: "rotated.jpg", bytes: fixture("photo-exif-rotated.jpg") }], { accept: ["jpeg"], pageSize: "fit" });
    const q = await quadrantColours(out.bytes);
    expect(q.height).toBeGreaterThan(q.width); // portrait, as the camera intended
    // Stored: red top-left, green top-right, blue bottom-left, yellow bottom-right.
    // Turned 90° clockwise: blue top-left, red top-right, yellow bottom-left, green bottom-right.
    expectColour(q.tl, BLUE, "top-left");
    expectColour(q.tr, RED, "top-right");
    expectColour(q.bl, YELLOW, "bottom-left");
    expectColour(q.br, GREEN, "bottom-right");
  });

  it.skipIf(!canvasAvailable)("keeps an unrotated photo as it is", async () => {
    const out = await imagesToPdf([{ name: "plain.jpg", bytes: fixture("photo-landscape.jpg") }], { accept: ["jpeg"], pageSize: "fit" });
    const q = await quadrantColours(out.bytes);
    expectColour(q.tl, RED, "top-left");
    expectColour(q.tr, GREEN, "top-right");
    expectColour(q.bl, BLUE, "bottom-left");
    expectColour(q.br, YELLOW, "bottom-right");
  });

  it("embeds the JPEG as a DCT image of its stored size", async () => {
    const out = await imagesToPdf([{ name: "rotated.jpg", bytes: fixture("photo-exif-rotated.jpg") }], { accept: ["jpeg"] });
    const doc = await PDFDocument.load(out.bytes);
    const images = doc.context
      .enumerateIndirectObjects()
      .map(([, obj]) => obj)
      .filter((obj): obj is PDFRawStream => obj instanceof PDFRawStream && obj.dict.get(PDFName.of("Subtype")) === PDFName.of("Image"));
    expect(images).toHaveLength(1);
    expect(images[0].dict.get(PDFName.of("Filter"))).toBe(PDFName.of("DCTDecode"));
    expect(images[0].dict.get(PDFName.of("Width"))?.toString()).toBe("64");
    expect(images[0].dict.get(PDFName.of("Height"))?.toString()).toBe("48");
  });
});

describe("PNG to PDF on fixtures", () => {
  it("keeps transparency as a soft mask", async () => {
    const out = await imagesToPdf([{ name: "alpha.png", bytes: fixture("graphic-alpha.png") }], { accept: ["png"] });
    const doc = await PDFDocument.load(out.bytes);
    const smasks = doc.context.enumerateIndirectObjects().filter(([, obj]) => obj instanceof PDFRawStream && obj.dict.has(PDFName.of("SMask")));
    expect(smasks).toHaveLength(1);
  });

  it.skipIf(!canvasAvailable)("draws PNG colours exactly", async () => {
    const out = await imagesToPdf([{ name: "graphic.png", bytes: fixture("graphic.png") }], { accept: ["png"], pageSize: "fit" });
    const q = await quadrantColours(out.bytes);
    expectColour(q.tl, RED, "top-left");
    expectColour(q.br, YELLOW, "bottom-right");
  });
});
