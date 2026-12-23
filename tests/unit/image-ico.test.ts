import { describe, expect, it } from "vitest";
import { detectFileKind } from "@/lib/validation/signatures";
import { decodeDib, encodeDib, isIco, parseIco, writeIco } from "@/tools/image/ico";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 1, 0, 0, 0, 1, 0, 8, 6, 0, 0, 0, 0, 0, 0, 0]);

/** 2 × 2 32-bit pixels: red, green / blue, transparent. */
const RGBA = Uint8Array.from([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 0, 0]);

/** An 8-bit palette DIB, 3 × 2, palette [black, white], with an AND mask hiding (2,0). */
function palettedDib(): Uint8Array {
  const xorStride = 4;
  const andStride = 4;
  const d = new Uint8Array(40 + 2 * 4 + xorStride * 2 + andStride * 2);
  const v = new DataView(d.buffer);
  v.setUint32(0, 40, true);
  v.setInt32(4, 3, true);
  v.setInt32(8, 4, true);
  v.setUint16(12, 1, true);
  v.setUint16(14, 8, true);
  v.setUint32(32, 2, true);
  d.set([255, 255, 255, 0], 44); // palette[1] = white (BGR0)
  const px = 48;
  // Bottom row (y = 1) first: white, black, white. Top row (y = 0): black, white, white.
  d.set([1, 0, 1], px);
  d.set([0, 1, 1], px + xorStride);
  const and = px + xorStride * 2;
  d[and + andStride] = 0b0010_0000; // top row, x = 2
  return d;
}

/** 1-bit DIB, 8 × 1 alternating, no mask. */
function monoDib(): Uint8Array {
  const d = new Uint8Array(40 + 8 + 4);
  const v = new DataView(d.buffer);
  v.setUint32(0, 40, true);
  v.setInt32(4, 8, true);
  v.setInt32(8, 2, true);
  v.setUint16(14, 1, true);
  d.set([0, 0, 255, 0], 44); // palette[1] = red
  d[48] = 0b0101_0101;
  return d;
}

describe("ICO", () => {
  it("writes and reads back PNG and 32-bit bitmap images", () => {
    const ico = writeIco([
      { width: 2, height: 2, data: encodeDib(2, 2, RGBA) },
      { width: 256, height: 256, data: PNG },
    ]);
    expect(isIco(ico)).toBe(true);
    expect(detectFileKind(ico)).toBe("ico");
    expect(ico[6 + 16]).toBe(0); // 256 is written as 0
    const [bmp, png] = parseIco(ico);
    expect(bmp).toMatchObject({ width: 2, height: 2, bpp: 32, format: "bmp" });
    expect(png).toMatchObject({ width: 256, height: 256, format: "png" });
    expect(Array.from(png!.data)).toEqual(Array.from(PNG));
    expect(Array.from(decodeDib(bmp!.data).rgba)).toEqual(Array.from(RGBA));
  });

  it("decodes palette images with their AND mask", () => {
    const { width, height, rgba } = decodeDib(palettedDib());
    expect([width, height]).toEqual([3, 2]);
    const px = (x: number, y: number) => Array.from(rgba.slice((y * 3 + x) * 4, (y * 3 + x) * 4 + 4));
    expect(px(0, 0)).toEqual([0, 0, 0, 255]);
    expect(px(1, 0)).toEqual([255, 255, 255, 255]);
    expect(px(2, 0)[3]).toBe(0);
    expect(px(0, 1)).toEqual([255, 255, 255, 255]);
    expect(px(1, 1)).toEqual([0, 0, 0, 255]);
  });

  it("decodes 1-bit images and tolerates a missing mask", () => {
    const { rgba } = decodeDib(monoDib());
    const reds = Array.from({ length: 8 }, (_, x) => rgba[x * 4]);
    expect(reds).toEqual([0, 255, 0, 255, 0, 255, 0, 255]);
    expect(rgba[3]).toBe(255);
  });

  it("skips broken entries and rejects non-icons", () => {
    const ico = writeIco([{ width: 2, height: 2, data: encodeDib(2, 2, RGBA) }]);
    const v = new DataView(ico.buffer);
    expect(() => parseIco(ico.slice(0, 30))).toThrow();
    v.setUint32(6 + 12, 9999, true); // offset past the end
    expect(() => parseIco(ico)).toThrow();
    expect(isIco(new Uint8Array(22))).toBe(false);
    expect(() => decodeDib(new Uint8Array(40))).toThrow();
  });
});
