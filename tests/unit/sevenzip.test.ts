import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ToolError } from "@/lib/validation/errors";
import { decodeLzma2, lzma2DictSize } from "@/tools/archive/lzma";
import { open7z, SevenZipExtractor, type SevenZipArchive } from "@/tools/archive/sevenzip";
import { arm64Code, filterSample, randomBytes, tree, x86Code } from "../helpers/sevenzip-files";

const DIR = join(__dirname, "../fixtures/7z");
const load = (name: string) => new Uint8Array(readFileSync(join(DIR, name)));

async function contents(a: SevenZipArchive, password?: string) {
  const x = new SevenZipExtractor(a, password);
  const out = new Map<string, Uint8Array | null>();
  for (const e of [...a.entries].sort((p, q) => (p.path < q.path ? -1 : 1))) out.set(e.path, e.dir ? null : await x.extract(e));
  return out;
}

describe("7z", () => {
  it.each(["lzma2-solid.7z", "lzma-files.7z", "store.7z", "deflate.7z"])("%s extracts every file exactly", async (name) => {
    const a = await open7z(load(name), { maxEntries: 1000 });
    expect(await contents(a)).toEqual(tree());
  });

  it.each([
    ["bcj.7z", x86Code],
    ["bcj2.7z", x86Code],
    ["arm64.7z", arm64Code],
    ["arm.7z", filterSample],
    ["armt.7z", filterSample],
    ["ppc.7z", filterSample],
    ["sparc.7z", filterSample],
    ["delta.7z", () => randomBytes(3000, 7)],
  ] as const)("%s undoes its filter", async (name, want) => {
    const a = await open7z(load(name), { maxEntries: 10 });
    expect(a.entries).toHaveLength(1);
    const e = a.entries[0]!;
    expect(Buffer.from(await new SevenZipExtractor(a).extract(e)).equals(Buffer.from(want()))).toBe(true);
  });

  it("lists names, sizes, times and methods", async () => {
    const a = await open7z(load("lzma2-solid.7z"), { maxEntries: 1000 });
    const report = a.entries.find((e) => e.path === "docs/report.txt")!;
    expect(report).toMatchObject({ dir: false, encrypted: false, supported: true, methods: ["LZMA2"] });
    expect(report.modified?.toISOString()).toBe("2024-03-01T12:00:00.000Z");
    expect(a.entries.find((e) => e.path === "empty-folder/")).toMatchObject({ dir: true, size: 0, folder: -1 });
    expect(a.entries.find((e) => e.path === "empty.txt")).toMatchObject({ dir: false, size: 0, folder: -1 });
    // One solid block for all files with data.
    expect(new Set(a.entries.filter((e) => e.folder >= 0).map((e) => e.folder)).size).toBe(1);
    const separate = await open7z(load("lzma-files.7z"), { maxEntries: 1000 });
    expect(new Set(separate.entries.filter((e) => e.folder >= 0).map((e) => e.folder)).size).toBe(3);
  });

  it("decrypts AES archives with the password and rejects a wrong one", async () => {
    const a = await open7z(load("aes.7z"), { maxEntries: 1000 });
    expect(a.headerEncrypted).toBe(false);
    expect(a.entries.find((e) => e.path === "docs/report.txt")).toMatchObject({ encrypted: true, methods: ["LZMA2", "7zAES"] });
    await expect(contents(a)).rejects.toMatchObject({ code: "encrypted" });
    expect(await contents(a, "Secret123")).toEqual(tree());
    await expect(contents(a, "secret123")).rejects.toMatchObject({ code: "corrupt_archive", detail: "password" });
  });

  it("needs the password to list an archive with encrypted headers", async () => {
    const data = load("aes-header.7z");
    await expect(open7z(data, { maxEntries: 1000 })).rejects.toMatchObject({ code: "encrypted" });
    await expect(open7z(data, { maxEntries: 1000, password: "nope" })).rejects.toMatchObject({ code: "corrupt_archive", detail: "password" });
    const a = await open7z(data, { maxEntries: 1000, password: "Secret123" });
    expect(a.headerEncrypted).toBe(true);
    expect(await contents(a, "Secret123")).toEqual(tree());
  });

  it("lists files packed with methods it can't decode, marked", async () => {
    for (const [name, method] of [
      ["ppmd.7z", "PPMd"],
      ["bzip2.7z", "BZip2"],
    ] as const) {
      const a = await open7z(load(name), { maxEntries: 1000 });
      const e = a.entries.find((x) => x.path === "docs/report.txt")!;
      expect(e).toMatchObject({ supported: false, methods: [method] });
      await expect(new SevenZipExtractor(a).extract(e)).rejects.toMatchObject({ code: "unsupported_method" });
    }
  });

  it("refuses damaged, truncated and foreign files", async () => {
    await expect(open7z(new Uint8Array(100), { maxEntries: 10 })).rejects.toMatchObject({ code: "wrong_format" });
    const data = load("lzma2-solid.7z");
    await expect(open7z(data.subarray(0, data.length - 10), { maxEntries: 10 })).rejects.toMatchObject({ code: "corrupt_archive" });
    await expect(open7z(data, { maxEntries: 3 })).rejects.toMatchObject({ code: "too_many_entries" });
    // A flipped byte in the packed data: the block decodes to something else, and the CRC says so.
    const bad = data.slice();
    bad[40] ^= 0x55;
    const a = await open7z(bad, { maxEntries: 100 });
    const e = a.entries.find((x) => x.path === "docs/report.txt")!;
    const err = await new SevenZipExtractor(a).extract(e).catch((x: unknown) => x);
    expect(err).toBeInstanceOf(ToolError);
    expect((err as ToolError).code).toBe("corrupt_archive");
  });

  it("handles LZMA2 chunk kinds and dictionary sizes", () => {
    expect([0, 1, 18, 19, 40].map(lzma2DictSize)).toEqual([4096, 6144, 2 ** 21, 3 * 2 ** 20, 0xffffffff]);
    // An uncompressed chunk that resets the dictionary, then one that doesn't, then the end.
    const stream = Uint8Array.from([1, 0, 2, 65, 66, 67, 2, 0, 1, 68, 69, 0]);
    expect(new TextDecoder().decode(decodeLzma2(stream, 0, 5))).toBe("ABCDE");
    expect(() => decodeLzma2(Uint8Array.from([2, 0, 0, 65, 0]), 0, 1)).toThrow(/dictionary/);
    expect(() => decodeLzma2(Uint8Array.from([1, 0, 0, 65]), 0, 1)).toThrow(/end/);
  });
});
