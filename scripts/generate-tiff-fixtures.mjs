#!/usr/bin/env node
/**
 * TIFF fixtures for TIFF to PNG (tests/fixtures/tiff/). The source pictures are written here,
 * uncompressed; every compressed, tiled, planar, BigTIFF or big-endian copy is made by libtiff's
 * `tiffcp`, an independent implementation, so the reader is tested against files it didn't write.
 * Needs libtiff's tools (for example `brew install libtiff`); on macOS one more file is written by
 * Apple's `sips`. The pixel formulas are repeated in
 * tests/helpers/tiff-pixels.ts.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = new URL("../tests/fixtures/tiff/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

/** A little-endian, single-strip, uncompressed TIFF from tags (numbers, arrays or { type, values }). */
function tiff(width, height, pixels, tags) {
  const entries = Object.entries(tags)
    .map(([tag, v]) => [Number(tag), v])
    .sort((a, b) => a[0] - b[0]);
  const all = [
    ...entries,
    [273, { type: 4, values: [0] }],
    [279, { type: 4, values: [pixels.length] }],
    [278, { type: 4, values: [height] }],
    [256, { type: 4, values: [width] }],
    [257, { type: 4, values: [height] }],
  ].sort((a, b) => a[0] - b[0]);
  const size = { 3: 2, 4: 4, 5: 8, 11: 4 };
  const norm = all.map(([tag, v]) => [tag, typeof v === "number" ? { type: 3, values: [v] } : Array.isArray(v) ? { type: 3, values: v } : v]);
  const ifdAt = 8;
  const ifdLen = 2 + norm.length * 12 + 4;
  let extraAt = ifdAt + ifdLen;
  const extras = [];
  for (const [, v] of norm) {
    const len = size[v.type] * v.values.length;
    if (len > 4) {
      v.at = extraAt;
      extras.push(v);
      extraAt += len + (len & 1);
    }
  }
  const dataAt = extraAt;
  const buf = Buffer.alloc(dataAt + pixels.length);
  buf.write("II", 0, "latin1");
  buf.writeUInt16LE(42, 2);
  buf.writeUInt32LE(ifdAt, 4);
  buf.writeUInt16LE(norm.length, ifdAt);
  const put = (v, at) => {
    v.values.forEach((x, k) => {
      const o = at + k * size[v.type];
      if (v.type === 3) buf.writeUInt16LE(x, o);
      else if (v.type === 4) buf.writeUInt32LE(x, o);
      else if (v.type === 5) {
        buf.writeUInt32LE(x[0], o);
        buf.writeUInt32LE(x[1], o + 4);
      } else buf.writeFloatLE(x, o);
    });
  };
  norm.forEach(([tag, v], k) => {
    const e = ifdAt + 2 + k * 12;
    if (tag === 273) v.values = [dataAt];
    buf.writeUInt16LE(tag, e);
    buf.writeUInt16LE(v.type, e + 2);
    buf.writeUInt32LE(v.values.length, e + 4);
    if (v.at) buf.writeUInt32LE(v.at, e + 8);
    else put(v, e + 8);
  });
  buf.writeUInt32LE(0, ifdAt + ifdLen - 4);
  for (const v of extras) put(v, v.at);
  Buffer.from(pixels).copy(buf, dataAt);
  return buf;
}

const src = (name) => join(OUT, `src-${name}.tif`);
const write = (name, buf) => writeFileSync(src(name), buf);
const cp = (args, from, to) => execFileSync("tiffcp", [...args, src(from), join(OUT, to)]);

// RGB 64×48: r = 4x, g = 5y, b = (x + y)·2 mod 256 (tests/helpers/tiff-pixels.ts).
{
  const w = 64, h = 48, px = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set([x * 4, y * 5, ((x + y) * 2) & 255], (y * w + x) * 3);
  write("rgb", tiff(w, h, px, { 258: [8, 8, 8], 259: 1, 262: 2, 277: 3, 284: 1 }));
  // Stored turned: Orientation 6 (rotate 90° clockwise to show), like a camera.
  write("rgb-o6", tiff(w, h, px, { 258: [8, 8, 8], 259: 1, 262: 2, 274: 6, 277: 3, 284: 1 }));
}
// RGBA 40×30 at 300 dpi, unassociated alpha: r = 6x, g = 8y, b = 200, a = 255 − 6x.
{
  const w = 40, h = 30, px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set([x * 6, y * 8, 200, 255 - x * 6], (y * w + x) * 4);
  write("rgba", tiff(w, h, px, { 258: [8, 8, 8, 8], 259: 1, 262: 2, 277: 4, 282: { type: 5, values: [[300, 1]] }, 283: { type: 5, values: [[300, 1]] }, 284: 1, 296: 2, 338: 2 }));
}
// 16-bit grey 50×20, BlackIsZero: v = 1300x + 7y.
{
  const w = 50, h = 20, px = Buffer.alloc(w * h * 2);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.writeUInt16LE(x * 1300 + y * 7, (y * w + x) * 2);
  write("gray16", tiff(w, h, px, { 258: 16, 259: 1, 262: 1, 277: 1 }));
}
// 4-bit palette 32×16: index = x mod 16; colour k = (17k, 255 − 17k, 128) as 16-bit.
{
  const w = 32, h = 16, px = new Uint8Array((w / 2) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x += 2) px[y * (w / 2) + x / 2] = ((x % 16) << 4) | ((x + 1) % 16);
  const map = [...Array.from({ length: 16 }, (_, k) => 17 * k * 257), ...Array.from({ length: 16 }, (_, k) => (255 - 17 * k) * 257), ...Array.from({ length: 16 }, () => 128 * 257)];
  write("palette", tiff(w, h, px, { 258: 4, 259: 1, 262: 3, 277: 1, 320: map }));
}
// Bilevel 200×80, WhiteIsZero (1 = black): a frame, bars of different widths and a checker block.
{
  const w = 200, h = 80, rowBytes = Math.ceil(w / 8), px = new Uint8Array(rowBytes * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const black = x < 2 || y < 2 || x >= w - 2 || y >= h - 2 || (y >= 10 && y < 30 && x >= 10 && (x - 10) % (2 + ((x - 10) >> 4)) === 0 && x < 150) || (y >= 40 && y < 70 && x >= 20 && x < 100 && ((x >> 2) + (y >> 2)) % 2 === 0) || (y >= 45 && y < 50 && x >= 120 && x < 190);
      if (black) px[y * rowBytes + (x >> 3)] |= 0x80 >> (x & 7);
    }
  write("bilevel", tiff(w, h, px, { 258: 1, 259: 1, 262: 0, 277: 1 }));
}
// CMYK 20×10: c = 12x, m = 25y, y = 0, k = 40.
{
  const w = 20, h = 10, px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set([x * 12, y * 25, 0, 40], (y * w + x) * 4);
  write("cmyk", tiff(w, h, px, { 258: [8, 8, 8, 8], 259: 1, 262: 5, 277: 4, 284: 1 }));
}
// 32-bit float grey 16×8: v = x / 15 (SampleFormat 3).
{
  const w = 16, h = 8, px = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.writeFloatLE(x / 15, (y * w + x) * 4);
  write("float", tiff(w, h, px, { 258: 32, 259: 1, 262: 1, 277: 1, 339: 3 }));
}

cp(["-c", "none"], "rgb", "rgb-none.tif");
cp(["-c", "packbits"], "rgb", "rgb-packbits.tif");
cp(["-c", "lzw"], "rgb", "rgb-lzw.tif");
cp(["-c", "lzw:2"], "rgb", "rgb-lzw-predictor.tif");
cp(["-c", "zip:2", "-r", "7"], "rgb", "rgb-deflate-strips.tif");
cp(["-c", "lzw", "-t", "-w", "16", "-l", "16"], "rgb", "rgb-lzw-tiles.tif");
cp(["-c", "zip", "-p", "separate"], "rgb", "rgb-deflate-planar.tif");
cp(["-c", "lzw:2", "-8"], "rgb", "rgb-bigtiff.tif");
cp(["-c", "lzw:2", "-B"], "rgb", "rgb-big-endian.tif");
cp(["-c", "jpeg:90", "-r", "16"], "rgb", "rgb-jpeg.tif");
cp(["-c", "lzw"], "rgb-o6", "rgb-orientation6.tif");
cp(["-c", "zip"], "rgba", "rgba-deflate.tif");
cp(["-c", "lzw:2"], "gray16", "gray16-lzw-predictor.tif");
cp(["-c", "packbits"], "palette", "palette-packbits.tif");
cp(["-c", "g3"], "bilevel", "bilevel-g3.tif");
cp(["-c", "g3:2d:fill"], "bilevel", "bilevel-g3-2d.tif");
cp(["-c", "g4"], "bilevel", "bilevel-g4.tif");
cp(["-c", "g4", "-B"], "bilevel", "bilevel-g4-big-endian.tif");
cp(["-c", "lzw"], "cmyk", "cmyk-lzw.tif");
cp(["-c", "zip"], "float", "float-deflate.tif");
// Two pages: the RGB picture in LZW, then the bilevel one in Group 4 (tiffcp keeps each page's compression).
execFileSync("tiffcp", [join(OUT, "rgb-lzw.tif"), join(OUT, "bilevel-g4.tif"), join(OUT, "two-pages.tif")]);

// Apple ImageIO (macOS only) writes RGBA as unassociated alpha with the predictor and an ICC profile.
if (process.platform === "darwin")
  execFileSync("sips", ["-s", "format", "tiff", "-s", "formatOptions", "lzw", new URL("../tests/fixtures/graphic-alpha.png", import.meta.url).pathname, "--out", join(OUT, "graphic-alpha-sips.tif")], { stdio: "ignore" });

for (const name of ["rgb", "rgb-o6", "rgba", "gray16", "palette", "bilevel", "cmyk", "float"]) rmSync(src(name));
console.log("TIFF fixtures written to", OUT);
