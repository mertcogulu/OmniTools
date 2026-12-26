import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { list7zBlob, listingCsv, summarize } from "@/tools/archive/archive-inspect";
import { read7zHeaders } from "@/tools/archive/sevenzip";

const DIR = join(__dirname, "../fixtures/7z");
const load = (name: string) => new Uint8Array(readFileSync(join(DIR, name)));
const blob = (bytes: Uint8Array) => new Blob([bytes as BlobPart]);

describe("7z listings", () => {
  it("lists a solid archive from its headers, with no packed size per file", async () => {
    const listing = await list7zBlob(blob(load("lzma2-solid.7z")), 1000);
    expect(listing.format).toBe("7z");
    const byName = new Map(listing.items.map((i) => [i.name, i]));
    expect([...byName.keys()].sort()).toEqual(["data", "data/random.bin", "docs", "docs/notes", "docs/notes/Türkçe ğüşıöç.txt", "docs/report.txt", "empty-folder", "empty.txt"]);
    expect(byName.get("docs/report.txt")).toMatchObject({ kind: "file", compressedSize: null, method: "LZMA2", encrypted: false, unsafe: false });
    expect(byName.get("docs/report.txt")!.modified?.toISOString()).toBe("2024-03-01T12:00:00.000Z");
    expect(byName.get("empty-folder")).toMatchObject({ kind: "dir", size: 0 });
    const s = summarize(listing);
    expect(s).toMatchObject({ files: 4, folders: 4, encrypted: 0, unsafe: 0, highRatio: 0, methods: ["LZMA2"] });
    // The whole archive's packed data: less than the files, more than nothing.
    expect(s.compressedSize).toBe(listing.packedSize);
    expect(s.compressedSize! > 0 && s.compressedSize! < s.totalSize).toBe(true);
    expect(listingCsv(listing)).toContain("docs/report.txt,file,");
  });

  it("gives a file alone in its block the block's packed size", async () => {
    const listing = await list7zBlob(blob(load("lzma-files.7z")), 1000);
    const report = listing.items.find((i) => i.name === "docs/report.txt")!;
    expect(report.method).toBe("LZMA");
    expect(report.compressedSize! > 0 && report.compressedSize! < report.size).toBe(true);
    expect(listing.items.filter((i) => i.kind === "file" && i.size > 0).every((i) => i.compressedSize !== null)).toBe(true);
  });

  it("marks encrypted files and asks for the password when the names are hidden", async () => {
    const listing = await list7zBlob(blob(load("aes.7z")), 1000);
    expect(listing.items.find((i) => i.name === "docs/report.txt")).toMatchObject({ encrypted: true, method: "LZMA2 + 7zAES" });
    expect(summarize(listing).encrypted).toBeGreaterThan(0);
    await expect(list7zBlob(blob(load("aes-header.7z")), 1000)).rejects.toMatchObject({ code: "encrypted" });
  });

  it("reads only the headers, never the file data", async () => {
    const bytes = load("lzma2-solid.7z");
    const asked: [number, number][] = [];
    const a = await read7zHeaders(bytes.length, async (at, len) => (asked.push([at, len]), bytes.subarray(at, at + len)), { maxEntries: 1000 });
    expect(a.entries).toHaveLength(8);
    const read = asked.reduce((n, [, len]) => n + len, 0);
    // The start header, the encoded header and its packed bytes: far less than the archive.
    expect(asked[0]).toEqual([0, 32]);
    expect(read).toBeLessThan(a.packPos + a.packSizes.reduce((n, s) => n + s, 0) - 1000);
  });

  it("refuses damaged and cut-off archives and too many entries", async () => {
    const bytes = load("store.7z");
    await expect(list7zBlob(blob(bytes.subarray(0, bytes.length - 10)), 1000)).rejects.toMatchObject({ code: "corrupt_archive" });
    const bad = bytes.slice();
    bad[20] = bad[20]! ^ 0xff;
    await expect(list7zBlob(blob(bad), 1000)).rejects.toMatchObject({ code: "corrupt_archive" });
    await expect(list7zBlob(blob(bytes), 3)).rejects.toMatchObject({ code: "too_many_entries" });
    await expect(list7zBlob(blob(bytes.subarray(0, 20)), 1000)).rejects.toMatchObject({ code: "wrong_format" });
  });
});
