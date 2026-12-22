/**
 * Minimal, dependency-free image encoders for synthetic test fixtures.
 *
 * - encodePng: 8-bit RGB or RGBA, one IDAT, no filtering (Node zlib).
 * - encodeJpeg: baseline JPEG, 4:4:4, quantization 1, where every 8×8 block is
 *   a single colour. Such blocks have only a DC coefficient, so encoding needs
 *   no DCT and decodes to exactly the colour given. Optionally writes an EXIF
 *   orientation tag, like a phone camera does.
 *
 * Fixture use only: not general-purpose encoders.
 */
import { deflateSync } from "node:zlib";

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function u32be(n) {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
}

function pngChunk(type, data) {
  const typeBytes = [...type].map((ch) => ch.charCodeAt(0));
  const body = Uint8Array.from([...typeBytes, ...data]);
  return [...u32be(data.length), ...body, ...u32be(crc32(body))];
}

/**
 * @param {number} width
 * @param {number} height
 * @param {(x: number, y: number) => number[]} pixel RGB or RGBA (0–255)
 * @param {{ alpha?: boolean }} [opts]
 */
export function encodePng(width, height, pixel, { alpha = false } = {}) {
  const channels = alpha ? 4 : 3;
  const raw = new Uint8Array(height * (1 + width * channels));
  let o = 0;
  for (let y = 0; y < height; y++) {
    raw[o++] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      const px = pixel(x, y);
      for (let c = 0; c < channels; c++) raw[o++] = px[c] ?? 255;
    }
  }
  const ihdr = [...u32be(width), ...u32be(height), 8, alpha ? 6 : 2, 0, 0, 0];
  return Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...pngChunk("IHDR", ihdr),
    ...pngChunk("IDAT", [...deflateSync(raw)]),
    ...pngChunk("IEND", []),
  ]);
}

// Standard luminance DC table (ITU T.81, Annex K.3).
const DC_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const DC_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
// AC table with a single symbol, EOB (0x00), coded as "0": all AC terms are zero.
const AC_BITS = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const AC_VALUES = [0];

/** Canonical Huffman codes: symbol → [code, length]. */
function huffmanCodes(bits, values) {
  const codes = new Map();
  let code = 0;
  let k = 0;
  for (let len = 1; len <= 16; len++) {
    for (let i = 0; i < bits[len - 1]; i++) codes.set(values[k++], [code++, len]);
    code <<= 1;
  }
  return codes;
}

class BitWriter {
  bytes = [];
  acc = 0;
  n = 0;
  write(value, length) {
    for (let i = length - 1; i >= 0; i--) {
      this.acc = (this.acc << 1) | ((value >> i) & 1);
      if (++this.n === 8) this.flushByte();
    }
  }
  flushByte() {
    this.bytes.push(this.acc);
    if (this.acc === 0xff) this.bytes.push(0); // byte stuffing
    this.acc = 0;
    this.n = 0;
  }
  finish() {
    while (this.n !== 0) this.write(1, 1); // pad with 1s
    return this.bytes;
  }
}

const segment = (marker, data) => [0xff, marker, ((data.length + 2) >> 8) & 255, (data.length + 2) & 255, ...data];

function exifSegment(orientation) {
  // "Exif\0\0" + big-endian TIFF header + IFD0 with one SHORT entry (0x0112).
  const tiff = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
  return segment(0xe1, [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff]);
}

/**
 * @param {number} width multiple of 8
 * @param {number} height multiple of 8
 * @param {(bx: number, by: number) => number[]} blockColor RGB of block (bx, by)
 * @param {{ orientation?: number }} [opts]
 */
export function encodeJpeg(width, height, blockColor, { orientation } = {}) {
  if (width % 8 || height % 8) throw new Error("fixture JPEG size must be a multiple of 8");
  const dc = huffmanCodes(DC_BITS, DC_VALUES);
  const ac = huffmanCodes(AC_BITS, AC_VALUES);
  const out = new BitWriter();
  const prev = [0, 0, 0];
  for (let by = 0; by < height / 8; by++) {
    for (let bx = 0; bx < width / 8; bx++) {
      const [r, g, b] = blockColor(bx, by);
      const ycc = [
        0.299 * r + 0.587 * g + 0.114 * b,
        128 - 0.168736 * r - 0.331264 * g + 0.5 * b,
        128 + 0.5 * r - 0.418688 * g - 0.081312 * b,
      ].map((v) => Math.max(0, Math.min(255, Math.round(v))));
      ycc.forEach((v, c) => {
        const coef = 8 * (v - 128); // DC of a constant block, quantizer 1
        const diff = coef - prev[c];
        prev[c] = coef;
        const size = diff === 0 ? 0 : Math.floor(Math.log2(Math.abs(diff))) + 1;
        const [code, len] = dc.get(size);
        out.write(code, len);
        if (size) out.write(diff > 0 ? diff : diff + (1 << size) - 1, size);
        const [eob, eobLen] = ac.get(0);
        out.write(eob, eobLen);
      });
    }
  }
  const scan = out.finish();
  return Uint8Array.from([
    0xff, 0xd8,
    // Cameras write EXIF (APP1) right after SOI and no JFIF segment.
    ...(orientation ? exifSegment(orientation) : segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0])),
    ...segment(0xdb, [0, ...new Array(64).fill(1)]),
    ...segment(0xc0, [8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]),
    ...segment(0xc4, [0x00, ...DC_BITS, ...DC_VALUES, 0x10, ...AC_BITS, ...AC_VALUES]),
    ...segment(0xda, [3, 1, 0x00, 2, 0x00, 3, 0x00, 0, 63, 0]),
    ...scan,
    0xff, 0xd9,
  ]);
}
