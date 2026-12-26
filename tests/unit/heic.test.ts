import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { detectFileKind } from "@/lib/validation/signatures";
import { colorSpaceOf, heifSize, heifToolError, isDisplayP3 } from "@/tools/image/heic/decode";
import { clapRect, HeifError, isHeif, readHeif } from "@/tools/image/heic/heif";
import { hevcCodec } from "@/tools/video/remux/codec-string";

/** Made with Chromium's HEVC encoder: a 2×2 grid of 64×64 tiles (red, green, blue, white) shown at 120×100, turned a quarter anti-clockwise. */
const GRID = new Uint8Array(readFileSync("tests/fixtures/photo-grid.heic"));
/** One 48×32 picture (left red, right blue) with an alpha item (top opaque, bottom clear), mirrored left to right. */
const ALPHA = new Uint8Array(readFileSync("tests/fixtures/photo-alpha.heic"));

const A = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const u16 = (v: number) => [(v >> 8) & 255, v & 255];
const u32 = (v: number) => [(v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255];
const box = (t: string, ...parts: number[][]) => {
  const body = parts.flat();
  return [...u32(8 + body.length), ...A(t), ...body];
};
const full = (t: string, v: number, f: number, ...parts: number[][]) => box(t, [v, (f >> 16) & 255, (f >> 8) & 255, f & 255], ...parts);

/** A file whose single hvc1 item lives in 'idat' (iloc version 1, construction method 1), with the given extra properties. */
function idatFile(extra: number[][], essential: boolean[]): Uint8Array {
  const hvcC = Array.from(readHeif(GRID).color.hvcC);
  const data = [0, 0, 0, 2, 0x26, 0x01];
  const props = [box("hvcC", hvcC), full("ispe", 0, 0, u32(40), u32(30)), ...extra];
  const meta = full(
    "meta",
    0,
    0,
    full("hdlr", 0, 0, u32(0), A("pict"), u32(0), u32(0), u32(0), [0]),
    full("pitm", 0, 0, u16(7)),
    full("iloc", 1, 0, [0x44, 0x00], u16(1), u16(7), u16(1), u16(0), u16(1), u32(0), u32(data.length)),
    full("iinf", 0, 0, u16(1), full("infe", 2, 0, u16(7), u16(0), A("hvc1"), [0])),
    box("iprp", box("ipco", ...props), full("ipma", 0, 0, u32(1), [...u16(7), props.length, 0x81, 0x02, ...essential.map((e, i) => (e ? 0x80 : 0) | (i + 3))])),
    box("idat", data),
  );
  return new Uint8Array([...box("ftyp", A("heic"), u32(0), A("mif1"), A("heic")), ...meta]);
}

describe("HEIF reader", () => {
  it("reads a grid of HEVC tiles with its rotation and colour", () => {
    expect(isHeif(GRID)).toBe(true);
    expect(detectFileKind(GRID.subarray(0, 1024))).toBe("heic");
    const img = readHeif(GRID);
    expect(img.color).toMatchObject({ rows: 2, columns: 2, tileWidth: 64, tileHeight: 64, width: 120, height: 100 });
    expect(img.color.tiles).toHaveLength(4);
    // Each tile is length-prefixed HEVC starting with a NAL unit header.
    for (const t of img.color.tiles) expect(((t[0]! << 24) | (t[1]! << 16) | (t[2]! << 8) | t[3]!) + 4).toBeLessThanOrEqual(t.length);
    expect(hevcCodec(img.color.hvcC)).toMatch(/^hvc1\.1\.6\.L\d+/);
    expect(img.transforms).toEqual([{ kind: "irot", turns: 1 }]);
    expect([img.width, img.height]).toEqual([100, 120]);
    expect(img.alpha).toBeUndefined();
    expect(img.nclx).toEqual({ primaries: 1, transfer: 13, matrix: 6, fullRange: true });
    expect(colorSpaceOf(img)).toEqual({ primaries: "bt709", transfer: "iec61966-2-1", matrix: "smpte170m", fullRange: true });
    expect(heifSize(GRID)).toEqual({ width: 100, height: 120 });
  });

  it("finds the alpha item and the mirror", () => {
    const img = readHeif(ALPHA);
    expect(img.color).toMatchObject({ rows: 1, columns: 1, width: 48, height: 32 });
    expect(img.alpha).toMatchObject({ width: 48, height: 32 });
    expect(img.alpha!.tiles[0]).not.toEqual(img.color.tiles[0]);
    expect(img.transforms).toEqual([{ kind: "imir", axis: 0 }]);
    expect(colorSpaceOf(img)).toBeUndefined();
  });

  it("reads items stored in idat and applies a clean aperture", () => {
    const clap = box("clap", u32(20), u32(1), u32(10), u32(1), u32(4), u32(1), u32(-2 >>> 0), u32(1));
    const img = readHeif(idatFile([clap, box("irot", [3])], [true, false]));
    expect(Array.from(img.color.tiles[0]!)).toEqual([0, 0, 0, 2, 0x26, 0x01]);
    expect(img.transforms).toEqual([
      { kind: "clap", width: 20, height: 10, x: 4, y: -2 },
      { kind: "irot", turns: 3 },
    ]);
    expect([img.width, img.height]).toEqual([10, 20]);
    expect(clapRect(img.transforms[0] as Extract<(typeof img.transforms)[0], { kind: "clap" }>, 40, 30)).toEqual({ x: 14, y: 8, width: 20, height: 10 });
  });

  it("refuses what it can't show, and tells damaged files apart", () => {
    expect(() => readHeif(idatFile([box("lhvC", [1, 2, 3])], [true]))).toThrow(/essential property lhvC/);
    expect(heifToolError(new HeifError("unsupported", "x")).code).toBe("corrupt_image");
    expect(heifToolError(new HeifError("not_heif", "x")).code).toBe("wrong_format");
    expect(() => readHeif(GRID.subarray(0, 300))).toThrow(HeifError);
    const avif = new Uint8Array(box("ftyp", A("avif"), u32(0), A("mif1"), A("avif")));
    expect(isHeif(avif)).toBe(false);
    expect(detectFileKind(avif)).toBe("avif");
    expect(() => heifSize(avif)).toThrow(/no HEIF brand/);
  });

  it("recognises Display P3 profiles", () => {
    const desc = new Uint8Array([...A("desc"), 0, 0, 0, 0, ...A("Display P3").flatMap((c) => [0, c])]);
    expect(isDisplayP3(desc)).toBe(true);
    expect(isDisplayP3(new Uint8Array(A("sRGB IEC61966-2.1")))).toBe(false);
    expect(isDisplayP3(undefined)).toBe(false);
  });
});
