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
import { PDFDocument, StandardFonts } from "pdf-lib";

const OUT = fileURLToPath(new URL("../tests/fixtures/", import.meta.url));
// Fixed dates keep fixture bytes reproducible.
const FIXED_DATE = new Date("2026-01-01T00:00:00Z");

async function labeled(prefix, count, baseWidth, { form = false } = {}) {
  const doc = await PDFDocument.create();
  doc.setCreationDate(FIXED_DATE);
  doc.setModificationDate(FIXED_DATE);
  doc.setProducer("OmniTools fixture generator");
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
};
for (const [name, bytes] of Object.entries(files)) {
  await writeFile(OUT + name, bytes);
  console.log(`${name.padEnd(22)} ${bytes.length} bytes`);
}
