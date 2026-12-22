import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { ToolError } from "@/lib/validation/errors";
import { crc32, decodeCp437, extractEntry, listZip, safePath } from "@/tools/archive/zip-reader";
import { archivePaths, createZip, isPrecompressed } from "@/tools/archive/zip-writer";

const decode = (b: Uint8Array) => new TextDecoder().decode(b);
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as ToolError).code;
  }
  return "none";
};

/** Offsets of every central-directory record, to patch archives in tests. */
function centralOffsets(zip: Uint8Array): number[] {
  const v = new DataView(zip.buffer, zip.byteOffset);
  const out: number[] = [];
  for (let i = 0; i + 4 <= zip.length; i++) if (v.getUint32(i, true) === 0x02014b50) out.push(i);
  return out;
}

describe("crc32 and names", () => {
  it("matches the reference CRC-32", () => {
    expect(crc32(strToU8("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });

  it("decodes IBM code page 437 like Windows Explorer", () => {
    expect(decodeCp437(new Uint8Array([0x52, 0x82, 0x73, 0x75, 0x6d, 0x82]))).toBe("Résumé");
    expect(decodeCp437(new Uint8Array([0x9f]))).toBe("ƒ");
  });

  it("keeps extracted paths inside the destination", () => {
    expect(safePath("../../etc/passwd")).toBe("etc/passwd");
    expect(safePath("/abs/file.txt")).toBe("abs/file.txt");
    expect(safePath("C:\\Windows\\win.ini")).toBe("Windows/win.ini");
    expect(safePath("a/./b/../c.txt")).toBe("a/b/c.txt");
    expect(safePath('we<ird>:na"me?.txt')).toBe("we_ird__na_me_.txt");
    expect(safePath("CON.txt")).toBe("_CON.txt");
    expect(safePath("folder/")).toBe("folder/");
    expect(safePath("..")).toBe("");
  });
});

describe("listZip / extractEntry", () => {
  const archive = zipSync({
    "readme.txt": strToU8("hello"),
    "docs/Şirket raporu.txt": [strToU8("Türkçe içerik ".repeat(200)), { level: 9 }],
    "docs/empty/": new Uint8Array(0),
    "../escape.txt": strToU8("nope"),
  });

  it("lists entries with safe paths, sizes and UTF-8 names", () => {
    const { entries } = listZip(archive);
    expect(entries.map((e) => e.path)).toEqual(["readme.txt", "docs/Şirket raporu.txt", "docs/empty/", "escape.txt"]);
    expect(entries[2].dir).toBe(true);
    expect(entries[3].rawName).toBe("../escape.txt");
    expect(entries[1].method).toBe(8);
    expect(entries[1].size).toBe(strToU8("Türkçe içerik ".repeat(200)).length);
    expect(entries[1].compressedSize).toBeLessThan(entries[1].size);
    expect(entries.every((e) => e.supported)).toBe(true);
  });

  it("extracts stored and deflated entries and checks them", () => {
    const { entries } = listZip(archive);
    expect(decode(extractEntry(archive, entries[0]))).toBe("hello");
    expect(decode(extractEntry(archive, entries[1]))).toBe("Türkçe içerik ".repeat(200));
  });

  it("finds the archive after prepended data and before a comment", () => {
    const prefixed = new Uint8Array([...strToU8("MZ self-extractor stub "), ...archive]);
    const { entries, prefix } = listZip(prefixed);
    expect(prefix).toBe(23);
    expect(decode(extractEntry(prefixed, entries[0]))).toBe("hello");
  });

  it("stops an entry that inflates beyond its declared size (zip bomb)", () => {
    const bomb = zipSync({ "big.txt": [new Uint8Array(100_000), { level: 9 }] });
    const entry = listZip(bomb).entries[0];
    expect(code(() => extractEntry(bomb, { ...entry, size: 1000 }))).toBe("corrupt_archive");
  });

  it("rejects a damaged entry by its CRC", () => {
    const z = zipSync({ "a.txt": [strToU8("abcdef"), { level: 0 }] });
    const entry = listZip(z).entries[0];
    const damaged = z.slice();
    damaged[entry.offset + 30 + "a.txt".length] ^= 0xff;
    expect(code(() => extractEntry(damaged, entry))).toBe("corrupt_archive");
  });

  it("reports encrypted entries and unknown methods without trying them", () => {
    const z = zipSync({ "secret.txt": strToU8("x"), "lzma.bin": strToU8("y") });
    const v = new DataView(z.buffer);
    const [c1, c2] = centralOffsets(z);
    v.setUint16(c1 + 8, v.getUint16(c1 + 8, true) | 1, true);
    v.setUint16(c2 + 10, 14, true);
    const [enc, lzma] = listZip(z).entries;
    expect(enc.encrypted && !enc.supported).toBe(true);
    expect(lzma.method).toBe(14);
    expect(code(() => extractEntry(z, enc))).toBe("encrypted_entry");
    expect(code(() => extractEntry(z, lzma))).toBe("unsupported_method");
  });

  it("reads non-UTF-8 names as code page 437", () => {
    const z = zipSync({ "Rxsumx.txt": strToU8("") });
    const nameAt = centralOffsets(z)[0] + 46;
    z[nameAt + 1] = 0x82;
    z[nameAt + 5] = 0x82;
    expect(listZip(z).entries[0].path).toBe("Résumé.txt");
  });

  it("rejects what isn't a ZIP and caps the entry count", () => {
    expect(code(() => listZip(strToU8("%PDF-1.7 not a zip at all, just text")))).toBe("corrupt_archive");
    expect(code(() => listZip(archive, { maxEntries: 3 }))).toBe("too_many_entries");
  });
});

describe("createZip", () => {
  it("writes an archive the reader (and fflate) can read back", async () => {
    const blob = await createZip(
      [
        { file: new Blob(["alpha ".repeat(1000)]), path: "notes/a.txt", lastModified: Date.UTC(2024, 4, 1, 12, 0, 0) },
        { file: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3])]), path: "photo.jpg", lastModified: 0 },
        { file: new Blob([]), path: "notes/A.txt", lastModified: 0 },
        { file: new Blob(["ü"]), path: "../Ünïcode.txt", lastModified: 0 },
      ],
      "max",
    );
    const data = new Uint8Array(await blob.arrayBuffer());
    const { entries } = listZip(data);
    expect(entries.map((e) => e.path)).toEqual(["notes/a.txt", "photo.jpg", "notes/A (2).txt", "Ünïcode.txt"]);
    expect(entries[0].method).toBe(8);
    expect(entries[1].method).toBe(0); // already compressed: stored
    expect(entries[0].modified?.getFullYear()).toBe(2024);
    expect(decode(extractEntry(data, entries[0]))).toBe("alpha ".repeat(1000));
    expect(extractEntry(data, entries[2]).length).toBe(0);
    expect(decode(extractEntry(data, entries[3]))).toBe("ü");
  });

  it("stores everything at level store", async () => {
    const blob = await createZip([{ file: new Blob(["aaaa"]), path: "a.txt", lastModified: 0 }], "store");
    expect(listZip(new Uint8Array(await blob.arrayBuffer())).entries[0].method).toBe(0);
  });

  it("numbers duplicate paths and recognises compressed formats", () => {
    expect(archivePaths(["a.txt", "A.TXT", "dir/a.txt", "a.txt", "noext", "noext"])).toEqual([
      "a.txt",
      "A (2).TXT",
      "dir/a.txt",
      "a (3).txt",
      "noext",
      "noext (2)",
    ]);
    expect(isPrecompressed("x/IMG_0001.JPG")).toBe(true);
    expect(isPrecompressed("report.docx")).toBe(true);
    expect(isPrecompressed("data.csv")).toBe(false);
  });
});
