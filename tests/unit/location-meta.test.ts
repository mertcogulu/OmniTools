import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readMetadata, removeLocation } from "@/tools/image/metadata";
import { jpegWithLocation } from "./meta-fixtures";

describe("removeLocation", () => {
  it("removes GPS from EXIF, XMP and IPTC and keeps everything else byte for byte", () => {
    const jpg = jpegWithLocation();
    const before = readMetadata(jpg);
    expect(before.gps).not.toBeNull();
    expect(before.gps!.latitude).toBeCloseTo(41.0083, 3);
    const r = removeLocation(jpg, { places: true });
    expect(r.bytes.length).toBe(jpg.length);
    expect(r.gpsTags).toBe(4);
    expect(r.xmpFields).toBe(4);
    expect(r.iptcFields).toBe(1);
    const after = readMetadata(r.bytes);
    expect(after.gps).toBeNull();
    expect(after.tags.find((t) => t.tag === 0x010f)?.value).toContain("Tul");
    expect(after.tags.some((t) => t.ifd === "gps")).toBe(false);
    const text = new TextDecoder("latin1").decode(r.bytes);
    expect(text).not.toMatch(/GPS|İstanbul|Istanbul|41,30N/);
    expect(text).toContain("<dc:creator>Ada</dc:creator>");
    expect(text).toContain('dc:format="image/jpeg"');
    expect(text).toContain("Ada");
    // Image data unchanged.
    const scan = (b: Uint8Array) => b.subarray(b.length - 200);
    expect(Buffer.from(scan(r.bytes)).equals(Buffer.from(scan(jpg)))).toBe(true);
  });

  it("can keep place names, and leaves files without location alone", () => {
    const jpg = jpegWithLocation();
    const r = removeLocation(jpg, { places: false });
    const text = new TextDecoder("latin1").decode(r.bytes);
    expect(text).toContain("photoshop:City");
    expect(text).toContain("Istanbul");
    expect(r.iptcFields).toBe(0);
    const plain = new Uint8Array(readFileSync("tests/fixtures/graphic.png"));
    const p = removeLocation(plain, { places: true });
    expect(p.gpsTags + p.xmpFields + p.iptcFields).toBe(0);
    expect(Buffer.from(p.bytes).equals(Buffer.from(plain))).toBe(true);
    expect(() => removeLocation(new Uint8Array([1, 2, 3]), { places: true })).toThrow();
  });
});
