/**
 * Independent verification with PDF.js (Mozilla's renderer, used by Firefox).
 * If PDF.js can open the output and read back the expected labels in order,
 * the merged file is a valid, readable PDF — not just something pdf-lib accepts.
 */
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export async function readPdfWithPdfJs(bytes: Uint8Array, password?: string): Promise<{ pageCount: number; pageTexts: string[]; widths: number[]; rotations: number[] }> {
  const task = getDocument({
    data: new Uint8Array(bytes), // PDF.js may detach the buffer; pass a copy.
    password,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  });
  const doc = await task.promise;
  try {
    const pageTexts: string[] = [];
    const widths: number[] = [];
    const rotations: number[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      pageTexts.push(
        content.items
          .map((it) => ("str" in it ? it.str : ""))
          .join("")
          .trim(),
      );
      widths.push(Math.round(page.view[2] - page.view[0]));
      rotations.push(page.rotate);
    }
    return { pageCount: doc.numPages, pageTexts, widths, rotations };
  } finally {
    await task.destroy();
  }
}
