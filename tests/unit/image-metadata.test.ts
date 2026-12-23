import { describe, expect, it } from "vitest";
import { crc32 } from "@/tools/archive/zip-reader";
import { orientationExif, parseExif, readMetadata, stripMetadata } from "@/tools/image/metadata";

const enc = (s: string) => new TextEncoder().encode(s);
const cat = (...parts: (Uint8Array | number[])[]) => Uint8Array.from(parts.flatMap((p) => Array.from(p)));

type E = { tag: number; type: number; values: number[] | string };
/** Little-endian TIFF with IFD0, an EXIF IFD and a GPS IFD. */
function tiff(ifd0: E[], exif: E[], gps: E[]): Uint8Array {
  const buf = new Uint8Array(2048);
  const v = new DataView(buf.buffer);
  buf.set([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
  let data = 1024;
  const size: Record<number, number> = { 2: 1, 3: 2, 4: 4, 5: 8 };
  const write = (at: number, entries: E[], next = 0) => {
    v.setUint16(at, entries.length, true);
    entries.forEach((e, i) => {
      const o = at + 2 + i * 12;
      const vals = typeof e.values === "string" ? Array.from(enc(`${e.values}\0`)) : e.values;
      const count = e.type === 5 ? vals.length / 2 : vals.length;
      v.setUint16(o, e.tag, true);
      v.setUint16(o + 2, e.type, true);
      v.setUint32(o + 4, count, true);
      let target = o + 8;
      if (size[e.type]! * count > 4) {
        v.setUint32(o + 8, data, true);
        target = data;
        data += size[e.type]! * count + 1 & ~1;
      }
      vals.forEach((x, k) => {
        if (e.type === 2) buf[target + k] = x;
        else if (e.type === 3) v.setUint16(target + k * 2, x, true);
        else v.setUint32(target + k * 4, x, true);
      });
    });
    v.setUint32(at + 2 + entries.length * 12, next, true);
  };
  write(8, [...ifd0, { tag: 0x8769, type: 4, values: [300] }, { tag: 0x8825, type: 4, values: [600] }]);
  write(300, exif);
  write(600, gps);
  return buf.subarray(0, data);
}

const EXIF = tiff(
  [
    { tag: 0x10f, type: 2, values: "Canon" },
    { tag: 0x110, type: 2, values: "EOS R6" },
    { tag: 0x112, type: 3, values: [6] },
  ],
  [
    { tag: 0x829a, type: 5, values: [1, 125] },
    { tag: 0x829d, type: 5, values: [28, 10] },
    { tag: 0x9003, type: 2, values: "2026:12:23 10:30:00" },
    { tag: 0xa431, type: 2, values: "SN-12345" },
  ],
  [
    { tag: 1, type: 2, values: "N" },
    { tag: 2, type: 5, values: [41, 1, 0, 1, 3600, 100] },
    { tag: 3, type: 2, values: "W" },
    { tag: 4, type: 5, values: [2, 1, 9, 1, 0, 1] },
  ],
);

const seg = (marker: number, payload: Uint8Array) => cat([0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff], payload);
const SCAN = [0xff, 0xda, 0, 4, 1, 2, 0x12, 0x34, 0x56, 0xff, 0xd9];
const JPEG = cat(
  [0xff, 0xd8],
  seg(0xe0, enc("JFIF\0\x01\x01\0\0\x01\0\x01\0\0")),
  seg(0xe1, cat(enc("Exif\0\0"), EXIF)),
  seg(0xe1, enc('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>')),
  seg(0xe2, cat(enc("ICC_PROFILE\0"), [1, 1, 9, 9])),
  seg(0xed, enc("Photoshop 3.0\0")),
  seg(0xfe, enc("shot by me")),
  seg(0xdb, new Uint8Array(65)),
  SCAN,
);

function pngChunk(type: string, data: Uint8Array) {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  out.set(enc(type), 4);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
const PNG = cat(
  [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  pngChunk("IHDR", Uint8Array.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0])),
  pngChunk("eXIf", EXIF),
  pngChunk("tEXt", enc("Author\0Jane Doe")),
  pngChunk("tIME", new Uint8Array(7)),
  pngChunk("IDAT", Uint8Array.from([1, 2, 3])),
  pngChunk("IEND", new Uint8Array()),
);

function webpChunk(type: string, data: Uint8Array) {
  const head = new Uint8Array(8);
  head.set(enc(type));
  new DataView(head.buffer).setUint32(4, data.length, true);
  return cat(head, data, data.length & 1 ? [0] : []);
}
function webp(...chunks: Uint8Array[]) {
  const body = cat(...chunks);
  const head = cat(enc("RIFF"), [0, 0, 0, 0], enc("WEBP"));
  new DataView(head.buffer).setUint32(4, 4 + body.length, true);
  return cat(head, body);
}
const WEBP = webp(webpChunk("VP8X", Uint8Array.from([0x2c, 0, 0, 0, 0, 0, 0, 0, 0, 0])), webpChunk("ICCP", Uint8Array.from([1, 2, 3])), webpChunk("VP8 ", Uint8Array.from([9, 9, 9])), webpChunk("EXIF", EXIF), webpChunk("XMP ", enc("<x/>")));

describe("EXIF parsing", () => {
  it("reads camera, exposure, dates, serials and GPS in decimal degrees", () => {
    const meta = parseExif(EXIF);
    const value = (name: string) => meta.tags.find((t) => t.name === name)?.value;
    expect(value("Make")).toBe("Canon");
    expect(value("Model")).toBe("EOS R6");
    expect(value("ExposureTime")).toBe("1/125 s");
    expect(value("FNumber")).toBe("f/2.8");
    expect(value("DateTimeOriginal")).toBe("2026:12:23 10:30:00");
    expect(value("BodySerialNumber")).toBe("SN-12345");
    expect(meta.orientation).toBe(6);
    expect(meta.gps!.latitude).toBeCloseTo(41.01, 5);
    expect(meta.gps!.longitude).toBeCloseTo(-2.15, 5);
  });

  it("survives broken data without throwing", () => {
    expect(parseExif(enc("nonsense")).tags).toEqual([]);
    const cut = EXIF.slice(0, 120);
    expect(() => parseExif(cut)).not.toThrow();
    // An IFD that points to itself is read once.
    const loop = tiff([{ tag: 0x10f, type: 2, values: "A" }], [], []);
    new DataView(loop.buffer).setUint32(300 + 2, 300, true);
    expect(() => parseExif(loop)).not.toThrow();
  });
});

describe("JPEG", () => {
  it("lists every kind of metadata", () => {
    const meta = readMetadata(JPEG);
    expect(meta.format).toBe("jpeg");
    expect([...meta.blocks].sort()).toEqual(["comment", "exif", "gps", "icc", "iptc", "xmp"]);
    expect(meta.comments).toEqual(["shot by me"]);
  });

  it("strips losslessly, keeping orientation and the colour profile", () => {
    const { bytes, removed } = stripMetadata(JPEG, { keepOrientation: true, keepColorProfile: true });
    const after = readMetadata(bytes);
    expect(after.orientation).toBe(6);
    expect(after.tags.map((t) => t.name)).toEqual(["Orientation"]);
    expect(after.gps).toBeNull();
    expect([...after.blocks].sort()).toEqual(["exif", "icc"]);
    expect(removed.sort()).toEqual(["comment", "exif", "gps", "iptc", "xmp"]);
    // Image data from the scan on is untouched.
    expect(Array.from(bytes.subarray(bytes.length - SCAN.length))).toEqual(SCAN);
    expect(Array.from(bytes.subarray(0, 4))).toEqual([0xff, 0xd8, 0xff, 0xe0]);
  });

  it("can remove everything", () => {
    const { bytes } = stripMetadata(JPEG, { keepOrientation: false, keepColorProfile: false });
    expect(readMetadata(bytes).blocks).toEqual([]);
  });

  it("rejects damaged files", () => {
    expect(() => readMetadata(JPEG.subarray(0, 30))).toThrow();
  });
});

describe("PNG", () => {
  it("removes eXIf, text and time chunks with valid CRCs", () => {
    expect([...readMetadata(PNG).blocks].sort()).toEqual(["exif", "gps", "text", "time"]);
    expect(readMetadata(PNG).comments).toEqual(["Author: Jane Doe"]);
    const { bytes } = stripMetadata(PNG, { keepOrientation: true, keepColorProfile: true });
    const after = readMetadata(bytes);
    expect(after.blocks).toEqual(["exif"]);
    expect(after.orientation).toBe(6);
    // Every chunk's CRC checks out.
    const v = new DataView(bytes.buffer);
    for (let i = 8; i < bytes.length; ) {
      const len = v.getUint32(i);
      expect(v.getUint32(i + 8 + len)).toBe(crc32(bytes.subarray(i + 4, i + 8 + len)));
      i += 12 + len;
    }
  });
});

describe("WebP", () => {
  it("removes EXIF and XMP, updates the VP8X flags and the RIFF size", () => {
    expect([...readMetadata(WEBP).blocks].sort()).toEqual(["exif", "gps", "icc", "xmp"]);
    const plain = stripMetadata(WEBP, { keepOrientation: false, keepColorProfile: true }).bytes;
    expect(readMetadata(plain).blocks).toEqual(["icc"]);
    expect(plain[20]).toBe(0x20);
    expect(new DataView(plain.buffer).getUint32(4, true)).toBe(plain.length - 8);
    const upright = stripMetadata(WEBP, { keepOrientation: true, keepColorProfile: false }).bytes;
    expect(readMetadata(upright).orientation).toBe(6);
    expect(upright[20]).toBe(0x08);
  });
});

describe("orientation block", () => {
  it("is a valid TIFF with one tag", () => {
    const meta = parseExif(orientationExif(8));
    expect(meta.orientation).toBe(8);
    expect(meta.tags).toHaveLength(1);
  });
});
