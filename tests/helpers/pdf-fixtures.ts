/**
 * Synthetic PDF fixtures. Every page draws a unique label (e.g. "A-1") so tests
 * can verify page *content and order* with an independent parser (PDF.js), and
 * every page has a distinct width so order can also be checked structurally.
 */
import { PDFDocument, StandardFonts } from "pdf-lib";

export interface FixturePage {
  label: string;
  width?: number;
  height?: number;
}

export async function makePdf(pages: FixturePage[], opts: { withForm?: boolean; withOutline?: boolean } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const p of pages) {
    const page = doc.addPage([p.width ?? 300, p.height ?? 200]);
    page.drawText(p.label, { x: 20, y: 100, size: 24, font });
  }
  if (opts.withForm) {
    const field = doc.getForm().createTextField("name");
    field.addToPage(doc.getPage(0), { x: 20, y: 20, width: 120, height: 20 });
  }
  if (opts.withOutline) {
    // Minimal outline dictionary in the catalog; enough to exercise detection.
    const outlines = doc.context.obj({ Type: "Outlines", Count: 0 });
    doc.catalog.set(doc.context.obj("Outlines") as never, doc.context.register(outlines));
  }
  return doc.save();
}

export function labeledPages(prefix: string, count: number, baseWidth: number): FixturePage[] {
  return Array.from({ length: count }, (_, i) => ({ label: `${prefix}-${i + 1}`, width: baseWidth + i }));
}

/**
 * A structurally valid PDF whose trailer declares an /Encrypt dictionary
 * (RC4 40-bit, "Standard" handler). Hand-written because pdf-lib cannot write
 * encrypted files; it exercises the same detection path real encrypted PDFs hit.
 */
export function makeEncryptedPdf(): Uint8Array {
  const body = [
    "%PDF-1.4",
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >> endobj",
    "4 0 obj << /Filter /Standard /V 1 /R 2 /O <28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A> /U <28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A> /P -4 >> endobj",
    "trailer << /Root 1 0 R /Encrypt 4 0 R /Size 5 /ID [<00112233445566778899AABBCCDDEEFF> <00112233445566778899AABBCCDDEEFF>] >>",
    "%%EOF",
  ].join("\n");
  return new TextEncoder().encode(body);
}
