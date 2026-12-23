import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { ToolError } from "@/lib/validation/errors";
import { detectFormat, isUnsafeName, listingCsv, listTarBlob, listZipBlob, parsePax, summarize } from "@/tools/archive/archive-inspect";
import { compareBytes, compareChunk, contextStart, finishCompare, hexRows, newCompareState, rangesCsv } from "@/tools/archive/binary-compare";
import { listZip } from "@/tools/archive/zip-reader";
import { extensionOf, filterMimeTypes, groupOf, isUnregistered, MIME_GROUPS, MIME_TYPES } from "@/tools/web/mime-types";

const blob = (b: Uint8Array) => new Blob([b.slice()]);

/* --------------------------------- MIME ----------------------------------- */

describe("MIME type reference", () => {
  it("has unique, well-formed types in known groups", () => {
    const types = MIME_TYPES.map((m) => m.type);
    expect(new Set(types).size).toBe(types.length);
    for (const m of MIME_TYPES) {
      expect(m.type).toMatch(/^[a-z]+\/[a-z0-9.+-]+$/);
      expect(MIME_GROUPS).toContain(groupOf(m.type));
      for (const e of m.extensions) expect(e).toMatch(/^[a-z0-9]+$/);
    }
  });

  it("reads extensions from queries and file names", () => {
    expect(extensionOf(".PNG")).toBe("png");
    expect(extensionOf("photo.final.JPG")).toBe("jpg");
    expect(extensionOf("webp")).toBe("webp");
    expect(extensionOf("Quarterly Report.DOCX")).toBe("docx");
    expect(extensionOf("image/png")).toBeNull();
    expect(extensionOf("plain text")).toBeNull();
  });

  it("puts exact extension matches first", () => {
    const name = () => "";
    expect(filterMimeTypes(MIME_TYPES, "photo.JPG", null, name)[0]!.type).toBe("image/jpeg");
    const png = filterMimeTypes(MIME_TYPES, "png", null, name).map((m) => m.type);
    expect(png[0]).toBe("image/png");
    expect(png).toContain("image/apng");
    expect(filterMimeTypes(MIME_TYPES, "xlsx", null, name).map((m) => m.type)).toEqual(["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]);
  });

  it("matches types, names and groups", () => {
    const name = (t: string) => (t === "font/woff2" ? "Web Open Font Format 2" : "");
    expect(filterMimeTypes(MIME_TYPES, "open font", null, name).map((m) => m.type)).toEqual(["font/woff2"]);
    expect(filterMimeTypes(MIME_TYPES, "", "font", name).every((m) => m.type.startsWith("font/"))).toBe(true);
    expect(filterMimeTypes(MIME_TYPES, "json", "application", name).map((m) => m.type)).toContain("application/ld+json");
    expect(filterMimeTypes(MIME_TYPES, "mp4", "audio", name).map((m) => m.type)).toEqual(["audio/mp4"]);
  });

  it("flags x- subtypes as outside the standards tree", () => {
    expect(isUnregistered("application/x-tar")).toBe(true);
    expect(isUnregistered("application/zip")).toBe(false);
  });
});

/* ----------------------------- Binary compare ------------------------------ */

describe("binary compare", () => {
  it("reports identical files", () => {
    const r = compareBytes(strToU8("hello"), strToU8("hello"));
    expect(r).toMatchObject({ identical: true, differing: 0, rangeCount: 0, firstDifference: null });
  });

  it("groups consecutive differences into ranges", () => {
    const r = compareBytes(strToU8("abcdefgh"), strToU8("aXXdeYgh"));
    expect(r.identical).toBe(false);
    expect(r.differing).toBe(3);
    expect(r.ranges).toEqual([
      { start: 1, length: 2 },
      { start: 5, length: 1 },
    ]);
    expect(r.firstDifference).toBe(1);
  });

  it("reports a size difference where the shorter file ends", () => {
    const r = compareBytes(strToU8("abc"), strToU8("abcdef"));
    expect(r).toMatchObject({ identical: false, differing: 0, common: 3, firstDifference: 3, sizeA: 3, sizeB: 6 });
  });

  it("joins a range across chunk boundaries", () => {
    const a = strToU8("aaaaXXXXbbbb");
    const b = strToU8("aaaaYYYYbbbb");
    const s = newCompareState();
    for (let i = 0; i < a.length; i += 3) compareChunk(s, a.subarray(i, i + 3), b.subarray(i, i + 3));
    const r = finishCompare(s, a.length, b.length);
    expect(r.ranges).toEqual([{ start: 4, length: 4 }]);
    expect(r.rangeCount).toBe(1);
  });

  it("caps stored ranges but counts them all", () => {
    const a = new Uint8Array(100);
    const b = new Uint8Array(100);
    for (let i = 0; i < 100; i += 2) b[i] = 1;
    const r = compareBytes(a, b, 10);
    expect(r.ranges).toHaveLength(10);
    expect(r.rangeCount).toBe(50);
    expect(r.differing).toBe(50);
  });

  it("builds hex rows and CSV", () => {
    expect(contextStart(40)).toBe(16);
    expect(contextStart(5)).toBe(0);
    const rows = hexRows(new Uint8Array([1, 2, 3]), new Uint8Array([1, 9]), 32, 4);
    expect(rows).toEqual([{ offset: 32, a: [1, 2, 3, null], b: [1, 9, null, null] }]);
    expect(rangesCsv([{ start: 255, length: 2 }])).toBe("start,start_hex,length\n255,0xff,2\n");
  });
});

/* ----------------------------- Archive inspect ----------------------------- */

function tarHeader(name: string, size: number, type = "0", extra: { prefix?: string; link?: string; mtime?: number } = {}): Uint8Array {
  const h = new Uint8Array(512);
  const put = (s: string, at: number) => h.set(strToU8(s), at);
  put(name, 0);
  put("0000644\0", 100);
  put("0000000\0", 108);
  put("0000000\0", 116);
  put(size.toString(8).padStart(11, "0") + "\0", 124);
  put((extra.mtime ?? 1_700_000_000).toString(8).padStart(11, "0") + "\0", 136);
  put(type, 156);
  if (extra.link) put(extra.link, 157);
  put("ustar\0", 257);
  put("00", 263);
  if (extra.prefix) put(extra.prefix, 345);
  put("        ", 148);
  let sum = 0;
  for (const x of h) sum += x;
  put(sum.toString(8).padStart(6, "0") + "\0 ", 148);
  return h;
}

function tar(parts: { header: Uint8Array; data?: Uint8Array }[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  for (const p of parts) {
    chunks.push(p.header);
    if (p.data) {
      const padded = new Uint8Array(Math.ceil(p.data.length / 512) * 512);
      padded.set(p.data);
      chunks.push(padded);
    }
  }
  chunks.push(new Uint8Array(1024));
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as ToolError).code;
  }
  return "none";
};

describe("archive inspect", () => {
  const zip = zipSync({ "docs/readme.txt": strToU8("hello ".repeat(1000)), "docs/": new Uint8Array(0), "img.bin": [new Uint8Array(4096), { level: 0 }] });

  it("detects formats from magic bytes", () => {
    expect(detectFormat(zip)).toBe("zip");
    expect(detectFormat(tar([{ header: tarHeader("a.txt", 0) }]))).toBe("tar");
    expect(detectFormat(new Uint8Array([0x1f, 0x8b, 8]))).toBe("gzip");
    expect(detectFormat(new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]))).toBe("7z");
    expect(detectFormat(new Uint8Array(512).fill(65))).toBe("unknown");
  });

  it("lists a ZIP from its central directory", async () => {
    const l = await listZipBlob(blob(zip), 1000);
    expect(l.format).toBe("zip");
    const byName = Object.fromEntries(l.items.map((i) => [i.name, i]));
    expect(byName["docs/readme.txt"]).toMatchObject({ kind: "file", size: 6000, method: "Deflate", encrypted: false });
    expect(byName["docs/readme.txt"]!.compressedSize).toBeLessThan(100);
    expect(byName["docs/"]).toMatchObject({ kind: "dir" });
    expect(byName["img.bin"]).toMatchObject({ size: 4096, compressedSize: 4096, method: "Stored" });
    const s = summarize(l);
    expect(s).toMatchObject({ files: 2, folders: 1, totalSize: 10096, unsafe: 0, duplicates: 0 });
    expect(s.methods.sort()).toEqual(["Deflate", "Stored"]);
  });

  it("lists a ZIP with data prepended and agrees with the full reader", async () => {
    const prefixed = new Uint8Array(1000 + zip.length);
    prefixed.set(zip, 1000);
    const l = await listZipBlob(blob(prefixed), 1000);
    expect(l.items.map((i) => i.name)).toEqual(listZip(prefixed).entries.map((e) => e.rawName));
  });

  it("reads only the tail of a large ZIP", async () => {
    const big = zipSync({ "big.bin": [new Uint8Array(200_000), { level: 0 }], "small.txt": strToU8("x") });
    let read = 0;
    const b = blob(big);
    const spy = { size: b.size, slice: (s?: number, e?: number) => { const part = b.slice(s, e); read += part.size; return part; } } as unknown as Blob;
    const l = await listZipBlob(spy, 10);
    expect(l.items.map((i) => i.name)).toEqual(["big.bin", "small.txt"]);
    expect(read).toBeLessThan(80_000);
  });

  it("rejects damaged and oversized ZIP listings", async () => {
    expect(await code(listZipBlob(blob(zip.subarray(0, zip.length - 30)), 1000))).toBe("corrupt_archive");
    expect(await code(listZipBlob(blob(zip), 2))).toBe("too_many_entries");
  });

  it("flags unsafe names and very high compression ratios", async () => {
    const z = zipSync({ "../evil.sh": strToU8("x"), "bomb.bin": new Uint8Array(5 * 1024 * 1024) });
    const l = await listZipBlob(blob(z), 100);
    const s = summarize(l);
    expect(s.unsafe).toBe(1);
    expect(s.highRatio).toBe(1);
    expect(isUnsafeName("C:\\Windows\\x")).toBe(true);
    expect(isUnsafeName("/etc/passwd")).toBe(true);
    expect(isUnsafeName("a/..b/c")).toBe(false);
  });

  it("lists TAR entries, links, long names and pax paths", async () => {
    const long = "very/".repeat(30) + "long.txt";
    const record = (k: string, v: string) => {
      const bytes = strToU8(` ${k}=${v}\n`).length;
      let len = bytes + 1;
      while (String(len).length + bytes !== len) len = String(len).length + bytes;
      return `${len} ${k}=${v}\n`;
    };
    const pax = strToU8(record("path", "pax/ünïcode.txt"));
    const t = tar([
      { header: tarHeader("dir/", 0, "5") },
      { header: tarHeader("file.txt", 5), data: strToU8("hello") },
      { header: tarHeader("name.txt", 3, "0", { prefix: "deep/prefix" }), data: strToU8("abc") },
      { header: tarHeader("link", 0, "2", { link: "../../outside" }) },
      { header: tarHeader("././@LongLink", long.length + 1, "L"), data: strToU8(long + "\0") },
      { header: tarHeader("trunc", 2), data: strToU8("ok") },
      { header: tarHeader("PaxHeader", pax.length, "x"), data: pax },
      { header: tarHeader("short", 1), data: strToU8("z") },
    ]);
    const l = await listTarBlob(blob(t), 100);
    expect(l.items.map((i) => [i.name, i.kind, i.size])).toEqual([
      ["dir/", "dir", 0],
      ["file.txt", "file", 5],
      ["deep/prefix/name.txt", "file", 3],
      ["link", "symlink", 0],
      [long, "file", 2],
      ["pax/ünïcode.txt", "file", 1],
    ]);
    expect(l.items[3]).toMatchObject({ link: "../../outside", unsafe: true });
    expect(l.items[1]!.modified?.getTime()).toBe(1_700_000_000_000);
    expect(summarize(l)).toMatchObject({ files: 4, folders: 1, links: 1, totalSize: 11, compressedSize: null, unsafe: 1 });
  });

  it("parses pax records and rejects bad TAR checksums", async () => {
    expect(parsePax(strToU8("16 path=a/b.txt\n13 size=1234\n"))).toEqual({ path: "a/b.txt", size: "1234" });
    const t = tar([{ header: tarHeader("a.txt", 1), data: strToU8("a") }]);
    t[0] = 0x42;
    expect(await code(listTarBlob(blob(t), 10))).toBe("corrupt_archive");
    expect(await code(listTarBlob(blob(tar([{ header: tarHeader("a", 0) }, { header: tarHeader("b", 0) }])), 1))).toBe("too_many_entries");
  });

  it("exports a CSV and counts duplicates", () => {
    const listing = {
      format: "tar" as const,
      items: [
        { name: 'a,"b".txt', kind: "file" as const, size: 1, compressedSize: null, method: null, encrypted: false, modified: new Date(Date.UTC(2024, 0, 2)), link: null, unsafe: false, offset: null },
        { name: "a,\"b\".txt", kind: "file" as const, size: 2, compressedSize: null, method: null, encrypted: false, modified: null, link: null, unsafe: false, offset: null },
      ],
    };
    expect(listingCsv(listing).split("\n")[1]).toBe('"a,""b"".txt",file,1,,,2024-01-02T00:00:00.000Z,,no,');
    expect(summarize(listing).duplicates).toBe(1);
    const zipCsv = listingCsv({ format: "zip", items: [{ ...listing.items[1]!, name: "z", modified: new Date(2024, 4, 6, 7, 8, 9) }] });
    expect(zipCsv.split("\n")[1]).toBe("z,file,2,,,2024-05-06T07:08:09,,no,");
  });
});
