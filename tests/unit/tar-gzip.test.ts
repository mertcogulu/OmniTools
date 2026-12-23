import { gzipSync, strToU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { ToolError } from "@/lib/validation/errors";
import { detectFileKind } from "@/lib/validation/signatures";
import { detectFormat, listTarBlob } from "@/tools/archive/archive-inspect";
import { createTar, entryHeaders, gunzipFile, gunzipName, gzipFile, gzipHeaderName, paxRecord, splitUstarPath, ustarHeader } from "@/tools/archive/tar";

const input = (path: string, text: string, lastModified = 1_700_000_000_000) => ({ file: new Blob([strToU8(text)]), path, lastModified });
const bytes = async (b: Blob) => new Uint8Array(await b.arrayBuffer());
const text = async (b: Blob) => new TextDecoder().decode(await bytes(b));
const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as ToolError).code;
  }
  return "none";
};

describe("TAR writer", () => {
  it("splits long paths into ustar name and prefix", () => {
    expect(splitUstarPath("a/b.txt")).toEqual({ name: "a/b.txt", prefix: "" });
    const long = `${"d".repeat(120)}/file.txt`;
    expect(splitUstarPath(long)).toEqual({ name: "file.txt", prefix: "d".repeat(120) });
    expect(splitUstarPath("x".repeat(101))).toBeNull();
    expect(splitUstarPath(`${"p".repeat(160)}/f`)).toBeNull();
  });

  it("writes pax records whose length counts itself", () => {
    expect(paxRecord("path", "a")).toBe("9 path=a\n");
    expect(paxRecord("path", "abc")).toBe("12 path=abc\n");
    const r = paxRecord("path", "ü".repeat(40));
    expect(new TextEncoder().encode(r).length).toBe(Number(r.split(" ")[0]));
  });

  it("writes valid ustar headers", () => {
    const h = ustarHeader({ name: "a.txt", size: 5, mtime: 1_700_000_000_000, type: "0" });
    expect(h.length).toBe(512);
    expect(detectFormat(h)).toBe("tar");
    expect(new TextDecoder().decode(h.subarray(257, 262))).toBe("ustar");
    // Sizes past 8 GiB use base-256.
    const big = ustarHeader({ name: "big", size: 10 * 1024 ** 3, mtime: 0, type: "0" });
    expect(big[124]).toBe(0x80);
    expect(entryHeaders("big", 10 * 1024 ** 3, 0)).toHaveLength(3);
  });

  it("round-trips files, long and non-ASCII names through the reader", async () => {
    const long = `${"folder/".repeat(25)}deep.txt`;
    const tar = await createTar([input("a.txt", "hello"), input("../x/b.bin", "x".repeat(700)), input(long, "deep"), input("Klasör/öğrenci.txt", "ü"), input("a.txt", "again")], null);
    const data = await bytes(tar);
    expect(data.length % 512).toBe(0);
    const l = await listTarBlob(new Blob([data]), 100);
    expect(l.items.map((i) => [i.name, i.size])).toEqual([
      ["a.txt", 5],
      ["x/b.bin", 700],
      [long, 4],
      ["Klasör/öğrenci.txt", 2],
      ["a (2).txt", 5],
    ]);
    expect(l.items[0]!.modified?.getTime()).toBe(1_700_000_000_000);
    const second = l.items[1]!;
    expect(new TextDecoder().decode(data.subarray(second.offset!, second.offset! + 3))).toBe("xxx");
  });

  it("is recognised by content on the home page", async () => {
    const tar = await bytes(await createTar([input("a.txt", "a")], null));
    expect(detectFileKind(tar.subarray(0, 1024))).toBe("tar");
    expect(detectFileKind(gzipSync(strToU8("x")))).toBe("gzip");
    expect(detectFileKind(strToU8("plain text ".repeat(100)))).toBeNull();
  });

  it("gzips a TAR that gunzips back to the same bytes", async () => {
    const files = [input("a.txt", "hello ".repeat(1000)), input("b.txt", "world")];
    const plain = await bytes(await createTar(files, null));
    const gz = await createTar(files, 9);
    const head = await bytes(gz);
    expect(detectFormat(head)).toBe("gzip");
    expect(head.length).toBeLessThan(plain.length / 5);
    expect(await bytes(await gunzipFile(gz, 1e9))).toEqual(plain);
  });
});

describe("GZIP", () => {
  it("compresses one file with its name and decompresses it", async () => {
    const gz = await gzipFile(new Blob([strToU8("hello gzip")]), "notes.txt", 1_700_000_000_000, 6);
    const head = await bytes(gz);
    expect(gzipHeaderName(head)).toBe("notes.txt");
    expect(await text(await gunzipFile(gz, 1000))).toBe("hello gzip");
    // Non-ASCII names are left out of the header.
    expect(gzipHeaderName(await bytes(await gzipFile(new Blob(["x"]), "ödev.txt", 0, 6)))).toBeNull();
    expect(await text(await gunzipFile(await gzipFile(new Blob([]), "e", 0, 6), 10))).toBe("");
  });

  it("decompresses multi-member files", async () => {
    const a = gzipSync(strToU8("first "));
    const b = gzipSync(strToU8("second"));
    const joined = new Uint8Array(a.length + b.length);
    joined.set(a);
    joined.set(b, a.length);
    expect(await text(await gunzipFile(new Blob([joined]), 100))).toBe("first second");
  });

  it("rejects damaged, truncated and oversized input", async () => {
    const gz = gzipSync(strToU8("z".repeat(10_000)));
    expect(await code(gunzipFile(new Blob([gz.subarray(0, 12)]), 1e6))).toBe("corrupt_archive");
    expect(await code(gunzipFile(new Blob([strToU8("not gzip at all")]), 1e6))).toBe("corrupt_archive");
    expect(await code(gunzipFile(new Blob([]), 1e6))).toBe("corrupt_archive");
    expect(await code(gunzipFile(new Blob([gz]), 5000))).toBe("archive_too_large");
  });

  it("names the output", () => {
    expect(gunzipName("x.gz", "dir/report.csv")).toBe("report.csv");
    expect(gunzipName("backup.tgz", null)).toBe("backup.tar");
    expect(gunzipName("data.json.GZ", null)).toBe("data.json");
    expect(gunzipName("blob", null)).toBe("blob.out");
  });
});
