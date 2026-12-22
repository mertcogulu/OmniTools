#!/usr/bin/env node
/**
 * Copies PDF.js's character maps (CMaps) and standard font data from
 * node_modules/pdfjs-dist into public/vendor/pdfjs/, so the static site serves
 * them from its own origin (docs/DECISIONS.md, D-015).
 *
 * - CMaps let PDF.js read text in PDFs that use predefined CJK encodings.
 * - Standard fonts make pages that reference, but don't embed, the 14 standard
 *   PDF fonts render with matching metrics. Only the BSD-licensed Foxit fonts
 *   are copied; the GPL-licensed Liberation fonts are left out pending the
 *   owner's license review (D-015), so PDF.js uses system fonts for Helvetica.
 *
 * They are fetched only when a document needs them, from this site only
 * (CSP connect-src 'self'). The output is generated, git-ignored, and the
 * fonts' license files are copied alongside them.
 *
 * Runs automatically before `npm run dev` and `npm run build`.
 */
import { cp, mkdir, readdir, rm } from "node:fs/promises";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("../node_modules/pdfjs-dist/", import.meta.url));
const OUT = fileURLToPath(new URL("../public/vendor/pdfjs/", import.meta.url));

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
for (const dir of ["cmaps", "standard_fonts"]) {
  await cp(SRC + dir, OUT + dir, {
    recursive: true,
    filter: (path) => !/liberation/i.test(basename(path)),
  });
  const count = (await readdir(OUT + dir)).length;
  console.log(`pdfjs ${dir}: ${count} files`);
}
await cp(SRC + "LICENSE", OUT + "LICENSE");
