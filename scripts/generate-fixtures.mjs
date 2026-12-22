#!/usr/bin/env node
/**
 * Generates the synthetic test fixtures in tests/fixtures/. All content is
 * created here (no third-party documents), so fixtures are license-free.
 * Each page shows a unique label ("A-1", "B-2", …) and has a unique width so
 * tests can verify page content and order after merging.
 *
 * Usage: npm run fixtures
 */
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { beginText, endText, moveText, PDFDocument, PDFHexString, PDFName, PDFString, setFontAndSize, showText, StandardFonts } from "pdf-lib";
import { strToU8, zipSync } from "fflate";
import { encodeJpeg, encodePng } from "./lib/image-encoders.mjs";

const OUT = fileURLToPath(new URL("../tests/fixtures/", import.meta.url));
// Fixed dates keep fixture bytes reproducible.
const FIXED_DATE = new Date("2026-01-01T00:00:00Z");

async function labeled(prefix, count, baseWidth, { form = false } = {}) {
  const doc = await PDFDocument.create();
  doc.setCreationDate(FIXED_DATE);
  doc.setModificationDate(FIXED_DATE);
  doc.setProducer("Tulyra fixture generator");
  doc.setTitle(`Fixture ${prefix}`);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= count; i++) {
    const page = doc.addPage([baseWidth + i - 1, 200]);
    page.drawText(`${prefix}-${i}`, { x: 20, y: 100, size: 24, font });
  }
  if (form) {
    const f = doc.getForm().createTextField("fixture.name");
    f.addToPage(doc.getPage(0), { x: 20, y: 20, width: 120, height: 20 });
  }
  return doc.save();
}

const ENCRYPTED = [
  "%PDF-1.4",
  "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
  "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
  "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >> endobj",
  "4 0 obj << /Filter /Standard /V 1 /R 2 /O <28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A> /U <28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A> /P -4 >> endobj",
  "trailer << /Root 1 0 R /Encrypt 4 0 R /Size 5 /ID [<00112233445566778899AABBCCDDEEFF> <00112233445566778899AABBCCDDEEFF>] >>",
  "%%EOF",
].join("\n");

const PNG_1x1 = Uint8Array.from(
  Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"),
);

/** Quadrant colours: top-left red, top-right green, bottom-left blue, bottom-right yellow. */
function quadrant(x, y, w, h) {
  const right = x >= w / 2;
  const bottom = y >= h / 2;
  return bottom ? (right ? [250, 210, 20] : [20, 60, 220]) : right ? [20, 170, 60] : [220, 30, 30];
}

/** Text over three pages; the middle page is blank. */
async function textPdf() {
  const doc = await PDFDocument.create();
  doc.setCreationDate(FIXED_DATE);
  doc.setModificationDate(FIXED_DATE);
  doc.setProducer("Tulyra fixture generator");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p1 = doc.addPage([400, 300]);
  p1.drawText("Hello from Tulyra\nSecond line of page one", { x: 20, y: 250, size: 16, lineHeight: 24, font });
  doc.addPage([400, 300]);
  doc.addPage([400, 300]).drawText("Last page", { x: 20, y: 250, size: 16, font });
  return doc.save();
}

/**
 * Chinese text set in a non-embedded font with the predefined CMap
 * UniGB-UCS2-H. Reading it needs PDF.js's CMap files, so it proves that the
 * site's own copies (public/vendor/pdfjs) are found and used.
 */
async function cjkPdf() {
  const doc = await PDFDocument.create();
  doc.setCreationDate(FIXED_DATE);
  doc.setModificationDate(FIXED_DATE);
  doc.setProducer("Tulyra fixture generator");
  const ctx = doc.context;
  const descriptor = ctx.obj({
    Type: "FontDescriptor", FontName: "STSong-Light", Flags: 6, FontBBox: [-25, -254, 1000, 880],
    ItalicAngle: 0, Ascent: 880, Descent: -120, CapHeight: 880, StemV: 93,
  });
  const cidFont = ctx.obj({
    Type: "Font", Subtype: "CIDFontType0", BaseFont: "STSong-Light",
    CIDSystemInfo: { Registry: PDFString.of("Adobe"), Ordering: PDFString.of("GB1"), Supplement: 2 },
    FontDescriptor: ctx.register(descriptor), DW: 1000,
  });
  const font = ctx.register(ctx.obj({
    Type: "Font", Subtype: "Type0", BaseFont: "STSong-Light-UniGB-UCS2-H", Encoding: "UniGB-UCS2-H",
    DescendantFonts: [ctx.register(cidFont)],
  }));
  const page = doc.addPage([300, 200]);
  page.node.setFontDictionary(PDFName.of("F1"), font);
  // "你好世界" ("Hello, world") as UCS-2 codes.
  page.pushOperators(beginText(), setFontAndSize("F1", 24), moveText(20, 100), showText(PDFHexString.of("4F60597D4E16754C")), endText());
  return doc.save();
}

/** One page that contains only a picture, like a scan. */
async function imageOnlyPdf(png) {
  const doc = await PDFDocument.create();
  doc.setCreationDate(FIXED_DATE);
  doc.setModificationDate(FIXED_DATE);
  doc.setProducer("Tulyra fixture generator");
  const image = await doc.embedPng(png);
  doc.addPage([200, 150]).drawImage(image, { x: 0, y: 0, width: 200, height: 150 });
  return doc.save();
}

await mkdir(OUT, { recursive: true });
const a = await labeled("A", 2, 300);
const files = {
  "a-2-pages.pdf": a,
  "b-3-pages.pdf": await labeled("B", 3, 400),
  "c-1-page.pdf": await labeled("C", 1, 500),
  "d-10-pages.pdf": await labeled("D", 10, 300),
  "form-1-page.pdf": await labeled("F", 1, 600, { form: true }),
  "encrypted.pdf": new TextEncoder().encode(ENCRYPTED),
  "truncated.pdf": a.slice(0, 80),
  "image-named-as.pdf": PNG_1x1,
  "empty.pdf": new Uint8Array(),
  "text-3-pages.pdf": await textPdf(),
  "chinese-cmap.pdf": await cjkPdf(),
  "image-only.pdf": await imageOnlyPdf(encodePng(40, 30, (x, y) => quadrant(x, y, 40, 30))),
  // Images: JPEG blocks are 8×8 px, so quadrants are drawn per block.
  "photo-landscape.jpg": encodeJpeg(64, 48, (bx, by) => quadrant(bx, by, 8, 6)),
  "photo-portrait.jpg": encodeJpeg(48, 64, (bx, by) => quadrant(bx, by, 6, 8)),
  // Stored sideways (64×48) with EXIF orientation 6: upright it is 48×64.
  "photo-exif-rotated.jpg": encodeJpeg(64, 48, (bx, by) => quadrant(bx, by, 8, 6), { orientation: 6 }),
  // A larger "photo" with varied colours, stored at maximum quality: Compress JPG must shrink it.
  "photo-large.jpg": encodeJpeg(1600, 1200, (bx, by) => {
    const n = (bx * 73856093) ^ (by * 19349663);
    return [(n >>> 3) & 255, (n >>> 11) & 255, (n >>> 19) & 255];
  }),
  "graphic.png": encodePng(50, 40, (x, y) => quadrant(x, y, 50, 40)),
  "graphic-alpha.png": encodePng(40, 40, (x, y) => [...quadrant(x, y, 40, 40), x < 20 ? 255 : 0], { alpha: true }),
  "corrupt.jpg": Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xd9]),
  "pdf-named-as.jpg": a,
};
/**
 * An archive with the awkward cases Extract ZIP must handle: folders, a
 * Turkish UTF-8 name, macOS metadata, a path that tries to leave the folder
 * and a password-protected entry (marked encrypted after writing).
 */
function testArchive() {
  const mtime = new Date(2024, 4, 1, 12, 0, 0);
  const zip = zipSync(
    {
      "report.txt": strToU8("Quarterly report\n".repeat(50)),
      "Notes/Türkçe not.txt": strToU8("Merhaba dünya"),
      "Notes/empty/": new Uint8Array(0),
      "__MACOSX/._report.txt": strToU8("mac resource fork"),
      "../escape.txt": strToU8("stays inside"),
      "secret.txt": [strToU8("locked"), { level: 0 }],
    },
    { mtime },
  );
  // Set the "encrypted" flag on the last entry, in both of its headers.
  const v = new DataView(zip.buffer);
  for (let i = zip.length - 22; i >= 0; i--) {
    const sig = v.getUint32(i, true);
    const nameAt = sig === 0x02014b50 ? i + 46 : sig === 0x04034b50 ? i + 30 : -1;
    if (nameAt > 0 && new TextDecoder().decode(zip.subarray(nameAt, nameAt + 10)) === "secret.txt") {
      const flags = sig === 0x02014b50 ? i + 8 : i + 6;
      v.setUint16(flags, v.getUint16(flags, true) | 1, true);
    }
  }
  return zip;
}
files["archive.zip"] = testArchive();
// A small folder for Create ZIP's "Add a folder".
await mkdir(OUT + "folder/Sub", { recursive: true });
files["folder/a.txt"] = strToU8("alpha\n");
files["folder/Sub/b.txt"] = strToU8("beta ".repeat(100));

for (const [name, bytes] of Object.entries(files)) {
  await writeFile(OUT + name, bytes);
  console.log(`${name.padEnd(24)} ${bytes.length} bytes`);
}
