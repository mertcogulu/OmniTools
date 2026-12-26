import { describe, expect, it } from "vitest";
import { av1Config, itemOf, readSequenceHeader, splitObus } from "@/tools/image/avif/av1";
import { writeAvif } from "@/tools/image/avif/avif-write";
import { alphaToI420, av1Level, quantizerOf, rgbaToI420 } from "@/tools/image/avif/encode";

/** One 161×121 key frame from Chromium's AV1 encoder (quantizer 40): temporal delimiter, sequence header, frame. */
const CHUNK = Uint8Array.from(
  atob(
    "EgAKDQAAAAO1B4AGiAgICCAy5QcQQoACCCCEAAgA3Svv+iwYxi8QAAmQKSoXHwwcHuWvxgecenrjnwCxjDx1WgbDSKsWfKiI2YOn07IBWeo4r7/rpOSTWJgOBCFsZeZN5wN3fcqtRkeIQifM09IO73FTt80r5z2P/pzgsUVe/bsCYbxiw72xrdPjTt5EZGkihzbu+RdY/cba6Qg1EIwTzTpQmTGsJtdM7UqEJAY4y9A05iT729PLF4MKcwHViuqDCdXLykBUojPWWY+nttDescrNfnA/NR+wlCdGsoBZ5SFoxWZRA8dOSfAUmbkCggdZMg5hZ3Qew2g/hKceiRZlre9wcMH6vULd3QGbujtC8yKzMONB0cpOKRNsKz1+7F+7t/VIx/XAg6EwgQc/KgTxBEO/12Itq203uOzG4Cn+b5VPjAYL0pi1mv0bg1O7S4XCs6PYfhrrYxkv4VA9So4QApb/K53rryP5LteDyHwYtKDsrwQA3RSgNMOvMV/WtfD8kDAG3FyTWDrAx+n0Yg7IMJAl76w9QJo3P43P1/bBUGUnXX6RfEIyXU1AodFvMMcF1/xFghEY2AWJ0YkVK+uk1ecL++SwbsHpPXQ+s4WPjRgJOvhJN8N9C4mBKtarlx0toS6G+X84/5od0dc4FXOl8utbWr6WZR8i+CMx6N4IIzWtKm/TIzsGruszkRyYlpLLEFg85dJc1+Yv2wXjq9lRMkQubklBQBiXysskMiY+d7EVfwMjB3PnrysdR4KMeFmhPZGf6QyiKBXYFMgATj2tAK2bmvDq7OTPAXde2CZ7GNc/BAjyI0cgdUUCASGMlyitT/4NZFADIs+Qutjq/ok6or8Pke3nKulkjooTTCSCc4twRS1HXvrJq2ZYmmymf6hwqPzsXxK05D3X8dp3FS8BsSO/G/key/gdOVqS6x/VI4SnYsCHgfLOZpEMcMCQZZsS3h5+8e+JABpF5wWPmO2ao453bpzriA6c6DK85STufY/gpf14WS0+gtQmFm82XrwvSOxSwFHZ8yvrSygUQTTO5veKbHPvqV+dcCbYMFpBO+iWEUZuy1k8IlqXvxU1uWzy6/vcpjHNsc5hcjt6oJGgja7puprVMTcm1jitpBfAJdjdHNr8xIsIu/rjvV6FyhINOmwEXy6MBcf0xtbzg5hRq3eBHB4nUQ0Q4Lz7ByYUthYVogrTqT4kLCFsYpdPdzi62uNqx1XC7lD0KS/1AjsPbmfSSwDX1d+JSccantBjj0kdPO3iDtC/V4/CH3RfbZSfDt+BsoS3cEDpZvxq/K0lJ62LnSSud1KOp+gelmdjOhdTpgTtGz3w9J66iYNouRX4PO50Y/C+aWlA",
  ),
  (c) => c.charCodeAt(0),
);

interface Box {
  type: string;
  start: number;
  body: Uint8Array;
}
const u32 = (b: Uint8Array, i: number) => ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
const u16 = (b: Uint8Array, i: number) => (b[i]! << 8) | b[i + 1]!;
function boxes(b: Uint8Array, base = 0): Box[] {
  const out: Box[] = [];
  for (let p = 0; p + 8 <= b.length; ) {
    const size = u32(b, p);
    out.push({ type: String.fromCharCode(...b.subarray(p + 4, p + 8)), start: base + p, body: b.subarray(p + 8, p + size) });
    p += size;
  }
  return out;
}
const child = (list: Box[], type: string) => list.find((x) => x.type === type)!;

describe("AV1 bitstream", () => {
  it("splits the encoder's OBUs and reads the sequence header", () => {
    const obus = splitObus(CHUNK);
    expect(obus.map((o) => o.type)).toEqual([2, 1, 6]);
    expect(obus.reduce((n, o) => n + o.bytes.length, 0)).toBe(CHUNK.length);
    const s = readSequenceHeader(obus[1]!.payload);
    expect(s).toMatchObject({ profile: 0, highBitDepth: false, monochrome: false, subsamplingX: 1, subsamplingY: 1, maxWidth: 161, maxHeight: 121 });
  });

  it("writes av1C and drops the temporal delimiter from the item", () => {
    const obus = splitObus(CHUNK);
    const config = av1Config(obus[1]!);
    const s = readSequenceHeader(obus[1]!.payload);
    expect(config[0]).toBe(0x81);
    expect(config[1]).toBe((s.profile << 5) | s.level);
    expect(config[2]! & 0x0c).toBe(0x0c); // 4:2:0
    expect(Array.from(config.subarray(4))).toEqual(Array.from(obus[1]!.bytes));
    const item = itemOf(CHUNK);
    expect(item.data.length).toBe(CHUNK.length - 2);
    expect(item.data[0]).toBe(0x0a);
    expect(Array.from(item.config)).toEqual(Array.from(config));
  });

  it("refuses a frame without a sequence header", () => {
    const obus = splitObus(CHUNK);
    expect(() => itemOf(obus[2]!.bytes)).toThrow(/sequence header/);
    expect(() => splitObus(CHUNK.subarray(0, 40))).toThrow(/truncated/);
  });
});

describe("AVIF writer", () => {
  const item = itemOf(CHUNK);
  const nclx = { primaries: 1, transfer: 13, matrix: 6, fullRange: true };

  it("writes the colour item with its properties and points iloc at the data", () => {
    const file = writeAvif({ width: 161, height: 121, color: item, nclx });
    const top = boxes(file);
    expect(top.map((b) => b.type)).toEqual(["ftyp", "meta", "mdat"]);
    expect(String.fromCharCode(...child(top, "ftyp").body.subarray(0, 4))).toBe("avif");
    const meta = child(top, "meta");
    const inner = boxes(meta.body.subarray(4), meta.start + 12);
    expect(inner.map((b) => b.type)).toEqual(["hdlr", "pitm", "iloc", "iinf", "iprp"]);
    const iloc = child(inner, "iloc").body;
    expect(u16(iloc, 6)).toBe(1);
    const offset = u32(iloc, 14);
    const length = u32(iloc, 18);
    expect(Array.from(file.subarray(offset, offset + length))).toEqual(Array.from(item.data));
    const iprp = boxes(child(inner, "iprp").body);
    const props = boxes(child(iprp, "ipco").body);
    expect(props.map((b) => b.type)).toEqual(["ispe", "pixi", "av1C", "colr"]);
    expect(u32(props[0]!.body, 4)).toBe(161);
    expect(u32(props[0]!.body, 8)).toBe(121);
    expect(Array.from(props[2]!.body)).toEqual(Array.from(item.config));
    expect(String.fromCharCode(...props[3]!.body.subarray(0, 4))).toBe("nclx");
    expect(Array.from(props[3]!.body.subarray(4))).toEqual([0, 1, 0, 13, 0, 6, 0x80]);
  });

  it("adds an alpha item linked to the colour item", () => {
    const file = writeAvif({ width: 161, height: 121, color: item, alpha: item, nclx });
    const top = boxes(file);
    const meta = child(top, "meta");
    const inner = boxes(meta.body.subarray(4));
    const iref = boxes(child(inner, "iref").body.subarray(4));
    expect(iref[0]!.type).toBe("auxl");
    expect(Array.from(iref[0]!.body)).toEqual([0, 2, 0, 1, 0, 1]);
    const iloc = child(inner, "iloc").body;
    expect(u16(iloc, 6)).toBe(2);
    const second = u32(iloc, 14 + 14);
    expect(second).toBe(u32(iloc, 14) + item.data.length);
    expect(child(top, "mdat").body.length).toBe(2 * item.data.length);
    const props = boxes(child(boxes(child(inner, "iprp").body), "ipco").body);
    expect(props.map((b) => b.type)).toEqual(["ispe", "pixi", "av1C", "colr", "pixi", "av1C", "auxC"]);
    expect(new TextDecoder().decode(props[6]!.body.subarray(4, -1))).toBe("urn:mpeg:mpegB:cicp:systems:auxiliary:alpha");
  });
});

describe("AVIF pixels", () => {
  it("converts RGB to full-range BT.601 YUV with even coded sizes", () => {
    const rgba = new Uint8Array(3 * 1 * 4);
    rgba.set([255, 255, 255, 255, 255, 0, 0, 255, 0, 0, 255, 255]);
    const p = rgbaToI420(rgba, 3, 1);
    expect([p.codedWidth, p.codedHeight]).toEqual([4, 2]);
    expect(Array.from(p.data.subarray(0, 4))).toEqual([255, 76, 29, 29]);
    expect(Array.from(p.data.subarray(4, 8))).toEqual([255, 76, 29, 29]); // the last row repeated
    const solid = rgbaToI420(new Uint8Array([255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255]), 2, 2);
    expect(Array.from(solid.data.subarray(4))).toEqual([85, 255]);
  });

  it("keeps alpha only when some pixel is not opaque", () => {
    expect(alphaToI420(new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255]), 2, 1)).toBeNull();
    const a = alphaToI420(new Uint8Array([1, 2, 3, 0, 4, 5, 6, 200]), 2, 1)!;
    expect(Array.from(a.data)).toEqual([0, 200, 0, 200, 128, 128]);
  });

  it("maps quality and size to quantizer and level", () => {
    expect(quantizerOf(1)).toBe(0);
    expect(quantizerOf(0)).toBe(63);
    expect(quantizerOf(0.65)).toBe(22);
    expect(av1Level(320, 240)).toBe(0);
    expect(av1Level(640, 480)).toBe(4);
    expect(av1Level(1920, 1080)).toBe(8);
    expect(av1Level(3840, 2160)).toBe(12);
    expect(av1Level(4032, 3024)).toBe(16);
    expect(av1Level(8192, 4352)).toBe(16);
    expect(av1Level(16384, 16384)).toBe(31);
  });
});
