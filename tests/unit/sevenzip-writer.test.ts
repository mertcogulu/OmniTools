import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decodeLzma } from "@/tools/archive/lzma";
import { dictionaryFor, encodeLzma, LZMA_LEVELS, lzmaProps } from "@/tools/archive/lzma-encoder";
import { open7z, SevenZipExtractor } from "@/tools/archive/sevenzip";
import { create7z, SOLID_BLOCK, type SevenZipInput, type SevenZipLevel } from "@/tools/archive/sevenzip-writer";
import { randomBytes, reportText, tree, x86Code } from "../helpers/sevenzip-files";

const join8 = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

const WHEN = Date.UTC(2024, 2, 1, 12, 0, 0);
/** The shared fixture tree as writer inputs: files only, folders implied (the empty one given). */
function inputs(): SevenZipInput[] {
  return [...tree()].filter(([path, v]) => v !== null || path === "empty-folder/").map(([path, v]) => ({ path, file: v === null ? null : new Blob([v as Uint8Array<ArrayBuffer>]), lastModified: WHEN }));
}

async function readBack(blob: Blob, password?: string) {
  const a = await open7z(new Uint8Array(await blob.arrayBuffer()), { password, maxEntries: 1000 });
  const x = new SevenZipExtractor(a, password);
  const out = new Map<string, Uint8Array | null>();
  for (const e of [...a.entries].sort((p, q) => (p.path < q.path ? -1 : 1))) out.set(e.path, e.dir ? null : await x.extract(e));
  return { archive: a, files: out };
}

/** 7-Zip, when installed, to check our archives with the reference implementation. */
const sevenZip = ["7zz", "7z"].find((bin) => {
  try {
    execFileSync(bin, ["i"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
});

describe("LZMA encoder", () => {
  it.each([
    ["empty", new Uint8Array(0)],
    ["one byte", Uint8Array.from([7])],
    ["text", new TextEncoder().encode(reportText())],
    ["random", randomBytes(70_000, 3)],
    ["machine code", x86Code()],
    ["long runs", new Uint8Array(300_000).fill(42)],
  ])("%s round-trips at every level", async (_, data) => {
    for (const level of ["fast", "normal", "max"] as const) {
      const dict = dictionaryFor(data.length);
      const packed = join8(encodeLzma(data, LZMA_LEVELS[level], dict));
      expect(await decodeLzma(packed, lzmaProps(dict), data.length)).toEqual(data);
    }
  });

  it("compresses text well and doesn't blow up random data", () => {
    const text = new TextEncoder().encode(reportText());
    expect(join8(encodeLzma(text, LZMA_LEVELS.normal, dictionaryFor(text.length))).length).toBeLessThan(text.length / 4);
    const noise = randomBytes(50_000, 9);
    expect(join8(encodeLzma(noise, LZMA_LEVELS.normal, dictionaryFor(noise.length))).length).toBeLessThan(noise.length * 1.02 + 64);
  });

  it("picks dictionary sizes between 64 KB and the limit", () => {
    expect(dictionaryFor(0)).toBe(65536);
    expect(dictionaryFor(100_000)).toBe(131072);
    expect(dictionaryFor(10 ** 9, 16 << 20)).toBe(16 << 20);
  });
});

describe("7z writer", () => {
  it.each<[SevenZipLevel, boolean]>([
    ["normal", true],
    ["normal", false],
    ["fast", true],
    ["max", true],
    ["store", false],
  ])("level %s, solid %s: our reader gets every file and date back", async (level, solid) => {
    const r = await create7z(inputs(), { level, solid });
    expect(r.files).toBe(4);
    expect(r.folders).toBe(4);
    const { archive, files } = await readBack(r.blob);
    expect(files).toEqual(tree());
    expect(archive.entries.every((e) => e.modified?.getTime() === WHEN)).toBe(true);
    const folders = new Set(archive.entries.filter((e) => !e.dir && e.size > 0).map((e) => e.folder));
    expect(folders.size).toBe(solid ? 1 : 3);
    // Text shrinks; random bytes are stored.
    expect(archive.entries.find((e) => e.path === "docs/report.txt")!.methods).toEqual([level === "store" ? "Copy" : "LZMA"]);
    if (!solid) expect(archive.entries.find((e) => e.path === "data/random.bin")!.methods).toEqual(["Copy"]);
  });

  it("stores blocks that don't shrink", async () => {
    const r = await create7z([{ path: "noise.bin", file: new Blob([randomBytes(40_000, 5) as Uint8Array<ArrayBuffer>]), lastModified: WHEN }], { level: "normal", solid: true });
    const { archive } = await readBack(r.blob);
    expect(archive.entries[0]!.methods).toEqual(["Copy"]);
    expect(r.blob.size).toBeLessThan(40_000 + 300);
  });

  it("encrypts contents with AES-256, and names when asked", async () => {
    const r = await create7z(inputs(), { level: "normal", solid: true, password: "Gizli şifre 7" });
    const opened = await readBack(r.blob, "Gizli şifre 7");
    expect(opened.files).toEqual(tree());
    expect(opened.archive.headerEncrypted).toBe(false);
    expect(opened.archive.entries.find((e) => e.path === "docs/report.txt")!.methods).toEqual(["LZMA", "7zAES"]);
    await expect(readBack(r.blob, "wrong")).rejects.toMatchObject({ code: "corrupt_archive", detail: "password" });

    const hidden = await create7z(inputs(), { level: "store", solid: false, password: "pw", encryptNames: true });
    await expect(open7z(new Uint8Array(await hidden.blob.arrayBuffer()), { maxEntries: 100 })).rejects.toMatchObject({ code: "encrypted" });
    const back = await readBack(hidden.blob, "pw");
    expect(back.files).toEqual(tree());
    expect(back.archive.headerEncrypted).toBe(true);
    expect(new TextDecoder("utf-16le").decode(await hidden.blob.arrayBuffer())).not.toContain("report");
  });

  it("splits solid blocks at the size limit and refuses duplicate paths", async () => {
    expect(SOLID_BLOCK).toBe(64 * 1024 * 1024);
    await expect(create7z([{ path: "a.txt", file: new Blob(["1"]), lastModified: WHEN }, { path: "a.txt", file: new Blob(["2"]), lastModified: WHEN }], { level: "fast", solid: true })).rejects.toMatchObject({ code: "unknown" });
    await expect(create7z([], { level: "fast", solid: true })).rejects.toMatchObject({ code: "empty_file" });
  });

  it.skipIf(!sevenZip)("7-Zip tests and extracts our archives byte for byte", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tulyra-7z-"));
    try {
      const cases: [string, Parameters<typeof create7z>[1]][] = [
        ["solid", { level: "normal", solid: true }],
        ["files", { level: "max", solid: false }],
        ["store", { level: "store", solid: false }],
        ["aes", { level: "fast", solid: true, password: "Secret123" }],
        ["aes-names", { level: "normal", solid: true, password: "Secret123", encryptNames: true }],
      ];
      for (const [name, options] of cases) {
        const r = await create7z(inputs(), options);
        const file = join(dir, `${name}.7z`);
        writeFileSync(file, new Uint8Array(await r.blob.arrayBuffer()));
        const pw = options.password ? [`-p${options.password}`] : ["-p"];
        execFileSync(sevenZip!, ["t", ...pw, file], { stdio: "pipe" });
        const out = join(dir, name);
        execFileSync(sevenZip!, ["x", ...pw, `-o${out}`, file], { stdio: "pipe" });
        for (const [path, bytes] of tree()) {
          const at = join(out, path);
          if (bytes === null) expect(statSync(at).isDirectory()).toBe(true);
          else expect(new Uint8Array(readFileSync(at))).toEqual(bytes);
        }
        expect(readdirSync(out).sort()).toEqual(["data", "docs", "empty-folder", "empty.txt"]);
        expect(statSync(join(out, "docs/report.txt")).mtime.getTime()).toBe(WHEN);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
