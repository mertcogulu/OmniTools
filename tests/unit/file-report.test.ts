import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { algorithmForHex, analyzeSizes, duplicateGroups, formatSums, matchFiles, parseSums, sameSizeCandidates, sizesCsv } from "@/tools/archive/file-report";
import { hashBlob, toHex } from "@/tools/security/hash";
import { Sha256 } from "@/tools/security/sha256";

const H64 = "a".repeat(64);
const H32 = "b".repeat(32);

describe("streaming SHA-256", () => {
  it("matches Node's SHA-256 at block boundaries and across chunks", () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 4097]) {
      const b = randomBytes(n);
      expect(toHex(new Sha256().update(b).digest())).toBe(createHash("sha256").update(b).digest("hex"));
      const h = new Sha256();
      for (let o = 0; o < n; o += 37) h.update(b.subarray(o, o + 37));
      expect(toHex(h.digest())).toBe(createHash("sha256").update(b).digest("hex"));
    }
    expect(toHex(new Sha256().update(new TextEncoder().encode("abc")).digest())).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("streams large files through hashBlob with the same result", async () => {
    const data = randomBytes(65 * 1024 * 1024 + 3);
    const seen: number[] = [];
    const hex = toHex(await hashBlob("SHA-256", new Blob([data]), (done) => seen.push(done)));
    expect(hex).toBe(createHash("sha256").update(data).digest("hex"));
    expect(seen.length).toBeGreaterThan(5);
    expect(seen.at(-1)).toBe(data.length);
  });
});

describe("checksum lists", () => {
  it("detects algorithms by length", () => {
    expect(algorithmForHex(H32)).toBe("MD5");
    expect(algorithmForHex("c".repeat(40))).toBe("SHA-1");
    expect(algorithmForHex(H64.toUpperCase())).toBe("SHA-256");
    expect(algorithmForHex("d".repeat(128))).toBe("SHA-512");
    expect(algorithmForHex("e".repeat(63))).toBeNull();
    expect(algorithmForHex("g".repeat(64))).toBeNull();
  });

  it("formats and parses GNU, binary-marker, BSD and bare lines", () => {
    expect(formatSums([{ path: "a b.txt", hex: H64 }], "SHA-256", "gnu")).toBe(`${H64}  a b.txt\n`);
    expect(formatSums([{ path: "x", hex: H64 }], "SHA-256", "bsd")).toBe(`SHA256 (x) = ${H64}\n`);
    const text = `﻿# made by sha256sum\r\n${H64.toUpperCase()}  ./dir/a b.txt\n${H32} *bin.dat\nSHA256 (c.iso) = ${H64}\nMD5 (d) = ${H64}\nnot a line\n\n${H64}\n`;
    const r = parseSums(text);
    expect(r.invalid).toBe(2);
    expect(r.entries).toEqual([
      { hex: H64, path: "dir/a b.txt", algorithm: "SHA-256" },
      { hex: H32, path: "bin.dat", algorithm: "MD5" },
      { hex: H64, path: "c.iso", algorithm: "SHA-256" },
      { hex: H64, path: "", algorithm: "SHA-256" },
    ]);
  });

  it("matches entries to files by path, folder suffix, then unique name", () => {
    const files = [{ path: "Release/app.zip" }, { path: "Release/docs/readme.txt" }, { path: "other/readme.txt" }, { path: "notes.md" }];
    const e = (path: string) => ({ hex: H64, path, algorithm: "SHA-256" as const });
    const m = matchFiles([e("notes.md"), e("app.zip"), e("docs/readme.txt"), e("readme.txt"), e("missing.bin")], files);
    expect(m.map((x) => x.file?.path ?? null)).toEqual(["notes.md", "Release/app.zip", "Release/docs/readme.txt", null, null]);
    expect(matchFiles([e("")], [{ path: "only.iso" }])[0].file?.path).toBe("only.iso");
    expect(matchFiles([e("")], files)[0].file).toBeNull();
  });
});

describe("duplicates and sizes", () => {
  const f = (path: string, size: number) => ({ path, size });
  it("hashes only same-size files and groups identical ones", () => {
    const files = [f("a.jpg", 100), f("b.jpg", 100), f("c.jpg", 50), f("e1", 0), f("e2", 0), f("d/a copy.jpg", 100)];
    expect(sameSizeCandidates(files).map((x) => x.path)).toEqual(["a.jpg", "b.jpg", "d/a copy.jpg"]);
    const r = duplicateGroups([
      { file: files[0], hex: "x" },
      { file: files[1], hex: "y" },
      { file: files[5], hex: "x" },
      { file: f("big1", 1000), hex: "z" },
      { file: f("big2", 1000), hex: "z" },
    ]);
    expect(r.groups.map((g) => g.files.map((x) => x.path))).toEqual([["big1", "big2"], ["a.jpg", "d/a copy.jpg"]]);
    expect(r.wasted).toBe(1100);
  });

  it("breaks sizes down by extension and folder", () => {
    const files = [f("Photos/2024/a.JPG", 300), f("Photos/2024/b.jpg", 200), f("Photos/docs/c.pdf", 400), f("Photos/readme", 0), f("Photos/.env", 5)];
    const r = analyzeSizes(files, 2);
    expect(r).toMatchObject({ files: 5, bytes: 905, empty: 1 });
    expect(r.byExtension).toEqual([
      { key: "jpg", files: 2, bytes: 500 },
      { key: "pdf", files: 1, bytes: 400 },
      { key: "", files: 2, bytes: 5 },
    ]);
    expect(r.byFolder).toEqual([
      { key: "Photos/2024", files: 2, bytes: 500 },
      { key: "Photos/docs", files: 1, bytes: 400 },
      { key: "", files: 2, bytes: 5 },
    ]);
    expect(r.largest.map((x) => x.path)).toEqual(["Photos/docs/c.pdf", "Photos/2024/a.JPG"]);
    expect(analyzeSizes([f("x/a", 1), f("y/b", 2), f("c", 3)]).byFolder.map((x) => x.key)).toEqual(["", "y", "x"]);
    expect(sizesCsv([f("=a,b", 1), f("c", 2)])).toBe('path,bytes,extension\r\nc,2,\r\n"=a,b",1,\r\n');
  });
});
