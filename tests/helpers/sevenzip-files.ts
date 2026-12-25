/**
 * The files inside tests/fixtures/7z/ (written by scripts/generate-7z-fixtures.mjs), so extracted
 * bytes can be compared exactly. Plain TypeScript without parameter properties, so Node can run it.
 */

/** A deterministic byte stream (32-bit LCG), so "random" data is the same every time. */
export function randomBytes(n: number, seed: number): Uint8Array {
  const out = new Uint8Array(n);
  let s = seed >>> 0;
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    out[i] = s >>> 24;
  }
  return out;
}

/** About 20 KB of repetitive text, so the compressors have something to find. */
export function reportText(): string {
  const lines: string[] = [];
  for (let i = 1; i <= 400; i++) lines.push(`Line ${i}: the quick brown fox jumps over the lazy dog ${i % 7} times.`);
  return lines.join("\n") + "\n";
}

/** x86-like code: E8/E9 calls with nearby targets among filler, for the BCJ and BCJ2 filters. */
export function x86Code(): Uint8Array {
  const out = new Uint8Array(12_000);
  const filler = randomBytes(out.length, 11);
  let i = 0;
  while (i < out.length - 5) {
    const r = filler[i]!;
    if (r < 40) {
      out[i] = r < 30 ? 0xe8 : 0xe9;
      const target = (filler[i + 1]! << 8) | filler[i + 2]!;
      const rel = (target - i - 5) | 0;
      out[i + 1] = rel & 255;
      out[i + 2] = (rel >> 8) & 255;
      out[i + 3] = (rel >> 16) & 255;
      out[i + 4] = (rel >> 24) & 255;
      i += 5;
    } else if (r < 50) {
      // A conditional jump, which BCJ2 also routes.
      out[i] = 0x0f;
      out[i + 1] = 0x80 | (r & 15);
      i += 2;
    } else out[i++] = r & 0x7f;
  }
  return out;
}

/** AArch64-like code: BL and ADRP instructions among others, for the ARM64 filter. */
export function arm64Code(): Uint8Array {
  const n = 3000;
  const out = new Uint8Array(n * 4);
  const r = randomBytes(n * 4, 23);
  const dv = new DataView(out.buffer);
  for (let k = 0; k < n; k++) {
    const kind = r[k * 4]! % 4;
    const imm = (r[k * 4 + 1]! << 8) | r[k * 4 + 2]!;
    let word: number;
    if (kind === 0) word = 0x94000000 | (imm & 0x3ffffff);
    else if (kind === 1) word = (0x90000000 | ((imm & 3) << 29) | (((imm >> 2) & 0x3fff) << 5) | (r[k * 4 + 3]! & 31)) >>> 0;
    else word = (0xd503201f + (r[k * 4 + 3]! << 5)) >>> 0;
    dv.setUint32(k * 4, word >>> 0, true);
  }
  return out;
}

/** Bytes that contain the patterns of the ARM, ARM Thumb, PowerPC and SPARC filters. */
export function filterSample(): Uint8Array {
  const out = randomBytes(8_000, 31);
  for (let i = 0; i + 8 <= out.length; i += 16) {
    out[i + 3] = 0xeb; // ARM BL
    out[i + 5] = 0xf0 | (out[i + 5]! & 7); // Thumb BL, first half
    out[i + 7] = 0xf8 | (out[i + 7]! & 7); // Thumb BL, second half
    out[i + 8] = 0x48 | (out[i + 8]! & 3); // PowerPC b with link
    out[i + 11] = (out[i + 11]! & ~3) | 1;
    out[i + 12] = 0x40; // SPARC call
    out[i + 13] &= 0x3f;
  }
  return out;
}

/** What each fixture holds: path → bytes (folders end with "/"). */
export function tree(): Map<string, Uint8Array | null> {
  const enc = new TextEncoder();
  return new Map<string, Uint8Array | null>([
    ["data/", null],
    ["data/random.bin", randomBytes(3000, 7)],
    ["docs/", null],
    ["docs/notes/", null],
    ["docs/notes/Türkçe ğüşıöç.txt", enc.encode("Merhaba dünya — çalışıyor.\n")],
    ["docs/report.txt", enc.encode(reportText())],
    ["empty-folder/", null],
    ["empty.txt", new Uint8Array(0)],
  ]);
}
