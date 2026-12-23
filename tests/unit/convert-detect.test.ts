import { gzipSync, strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { listTarBlob } from "@/tools/archive/archive-inspect";
import { convertArchive, countEmptyFolders } from "@/tools/archive/convert";
import { createTar, ustarHeader } from "@/tools/archive/tar";
import { detectHead, detectText, extensionMatch, identify, storedMimetype, zipSubtype } from "@/tools/archive/file-type";

const bytes = (...parts: (number[] | string)[]) => {
  const out: number[] = [];
  for (const p of parts) out.push(...(typeof p === "string" ? Array.from(strToU8(p)) : p));
  return new Uint8Array(out);
};
const id = (b: Uint8Array) => detectHead(b)?.id ?? null;
/** An ISO BMFF ftyp box with a major brand and compatible brands. */
const ftyp = (major: string, ...compat: string[]) => {
  const size = 16 + compat.length * 4;
  return bytes([0, 0, 0, size], "ftyp", major, [0, 0, 0, 0], ...compat);
};

describe("detectHead", () => {
  it("recognises images", () => {
    expect(id(bytes([0x89], "PNG\r\n", [0x1a, 0x0a]))).toBe("png");
    expect(id(bytes([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpeg");
    expect(id(bytes("GIF89a"))).toBe("gif");
    expect(id(bytes("RIFF", [0, 0, 0, 0], "WEBPVP8 "))).toBe("webp");
    expect(id(bytes("BM", [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 40, 0]))).toBe("bmp");
    expect(id(bytes("BMW is a car"))).toBe("text");
    expect(id(bytes([0x49, 0x49, 0x2a, 0]))).toBe("tiff");
    expect(id(bytes([0, 0, 1, 0, 1, 0]))).toBe("ico");
    expect(id(ftyp("heic", "mif1", "heic"))).toBe("heic");
    expect(id(ftyp("mif1", "mif1", "avif"))).toBe("avif");
    expect(id(ftyp("mif1", "mif1"))).toBe("heif");
  });

  it("recognises audio and video", () => {
    expect(id(ftyp("isom", "isom", "mp41"))).toBe("mp4");
    expect(id(ftyp("qt  "))).toBe("mov");
    expect(id(ftyp("M4A ", "M4A "))).toBe("m4a");
    expect(id(bytes("RIFF", [0, 0, 0, 0], "WAVEfmt "))).toBe("wav");
    expect(id(bytes([0x1a, 0x45, 0xdf, 0xa3, 0x42, 0x82, 0x84], "webm"))).toBe("webm");
    expect(id(bytes([0x1a, 0x45, 0xdf, 0xa3, 0x42, 0x82, 0x88], "matroska"))).toBe("mkv");
    expect(id(bytes("OggS", [0, 2], "........................", "OpusHead"))).toBe("opus");
    expect(id(bytes("fLaC"))).toBe("flac");
    expect(id(bytes("ID3", [4, 0]))).toBe("mp3");
    expect(id(bytes([0xff, 0xfb, 0x90, 0x00]))).toBe("mp3");
    expect(id(bytes([0xff, 0xf1, 0x50, 0x80]))).toBe("aac");
    expect(id(bytes("MThd", [0, 0, 0, 6]))).toBe("midi");
    const ts = new Uint8Array(400);
    ts[0] = ts[188] = ts[376] = 0x47;
    expect(id(ts)).toBe("ts");
  });

  it("recognises archives, programs, data and fonts", async () => {
    expect(id(gzipSync(strToU8("x")))).toBe("gzip");
    expect(id(bytes([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]))).toBe("7z");
    expect(id(bytes("Rar!", [0x1a, 0x07, 0x01, 0x00]))).toBe("rar");
    expect(id(bytes("BZh9"))).toBe("bzip2");
    expect(id(bytes([0xfd], "7zXZ", [0]))).toBe("xz");
    expect(id(new Uint8Array(await (await createTar([{ file: new Blob(["a"]), path: "a", lastModified: 0 }], null)).arrayBuffer()))).toBe("tar");
    expect(id(bytes("SQLite format 3", [0]))).toBe("sqlite");
    expect(id(bytes([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]))).toBe("wasm");
    expect(id(bytes([0x7f], "ELF"))).toBe("elf");
    expect(id(bytes("MZ", [0x90, 0]))).toBe("exe");
    expect(id(bytes([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 52]))).toBe("class");
    expect(id(bytes([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 2]))).toBe("macho");
    expect(id(bytes("wOF2"))).toBe("woff2");
    expect(id(bytes([0, 1, 0, 0, 0, 12]))).toBe("ttf");
    expect(id(bytes("OTTO", [0, 10]))).toBe("otf");
    expect(id(bytes([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))).toBe("ole");
    expect(id(bytes("%PDF-1.7\n"))).toBe("pdf");
    const iso = new Uint8Array(0x8010);
    iso.set(strToU8("CD001"), 0x8001);
    expect(id(iso)).toBe("iso");
  });

  it("treats text by how it starts", () => {
    expect(detectText(strToU8("<?xml version='1.0'?><svg xmlns='x'>"))?.id).toBe("svg");
    expect(detectText(strToU8("<?xml version='1.0'?><root/>"))?.id).toBe("xml");
    expect(detectText(strToU8("﻿<!DOCTYPE html><html>"))?.id).toBe("html");
    expect(detectText(strToU8('  {"a": 1}'))?.id).toBe("json");
    expect(detectText(strToU8("[1, 2]"))?.id).toBe("json");
    expect(detectText(strToU8("[section]\nkey=value"))?.id).toBe("text");
    expect(detectText(strToU8("BEGIN:VCALENDAR\r\n"))?.id).toBe("ics");
    expect(detectText(strToU8("-----BEGIN CERTIFICATE-----\n"))?.id).toBe("pem");
    expect(detectText(strToU8("#!/bin/sh\necho hi"))?.id).toBe("script");
    expect(detectText(strToU8("Merhaba dünya, Привет"))?.id).toBe("text");
    expect(detectText(bytes([0xff, 0xfe], [0x68, 0, 0x69, 0]))?.id).toBe("text");
    expect(detectText(bytes([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]))).toBeNull();
    expect(detectText(bytes("abc", [0], "def"))).toBeNull();
    // A UTF-8 character cut at the end of the probe is still text.
    const long = strToU8("ü".repeat(2048));
    expect(detectText(long.subarray(0, 4095))).toBeNull();
    expect(detectText(strToU8("a".repeat(4095) + "ü"))?.id).toBe("text");
    // Fonts need a plausible table count, so text starting with "true" stays text.
    expect(id(strToU8("true story\n"))).toBe("text");
  });
});

describe("ZIP-based formats", () => {
  it("tells Office, OpenDocument, EPUB, JAR and APK apart", () => {
    expect(zipSubtype(["[Content_Types].xml", "word/document.xml"], null).id).toBe("docx");
    expect(zipSubtype(["[Content_Types].xml", "xl/workbook.xml"], null).id).toBe("xlsx");
    expect(zipSubtype(["[Content_Types].xml", "ppt/presentation.xml"], null).id).toBe("pptx");
    expect(zipSubtype(["mimetype"], "application/vnd.oasis.opendocument.spreadsheet").id).toBe("ods");
    expect(zipSubtype(["mimetype"], "application/epub+zip").id).toBe("epub");
    expect(zipSubtype(["META-INF/MANIFEST.MF", "a.class"], null).id).toBe("jar");
    expect(zipSubtype(["META-INF/MANIFEST.MF", "AndroidManifest.xml", "classes.dex"], null).id).toBe("apk");
    expect(zipSubtype(["a.txt"], null).id).toBe("zip");
  });

  it("reads the stored mimetype and identifies files end to end", async () => {
    const epub = zipSync({ mimetype: [strToU8("application/epub+zip"), { level: 0 }], "META-INF/container.xml": strToU8("<x/>") });
    expect(storedMimetype(epub)).toBe("application/epub+zip");
    const r = await identify(new File([epub], "book.zip"));
    expect(r.detection?.id).toBe("epub");
    expect(r.match).toBe("mismatch");
    expect(r.head).toMatch(/^50 4b 03 04( [0-9a-f]{2}){12}$/);
    const docx = zipSync({ "[Content_Types].xml": strToU8("<Types/>"), "word/document.xml": strToU8("<w/>") });
    expect((await identify(new File([docx], "report.docx"))).match).toBe("match");
    expect((await identify(new File([], "empty.txt"))).detection).toBeNull();
    expect((await identify(new File([strToU8("hello")], "README"))).match).toBe("none");
  });
});

describe("extensionMatch", () => {
  it("compares the name with the detected format", () => {
    const png = detectHead(bytes([0x89], "PNG\r\n", [0x1a, 0x0a]));
    expect(extensionMatch("photo.PNG", png)).toBe("match");
    expect(extensionMatch("photo.jpg", png)).toBe("mismatch");
    expect(extensionMatch("photo", png)).toBe("none");
    expect(extensionMatch(".gitignore", detectText(strToU8("node_modules")))).toBe("none");
    expect(extensionMatch("notes.md", detectText(strToU8("# Title")))).toBe("match");
    expect(extensionMatch("data.bin", null)).toBe("unknown");
  });
});

describe("convertArchive", () => {
  const opts = (from: "zip" | "tar" | "tgz", to: "zip" | "tar" | "tgz") => ({ from, to, level: "normal" as const, maxEntries: 1000, maxUnpacked: 1 << 20 });
  const zip = () =>
    new Blob([
      zipSync({
        "docs/": [new Uint8Array(0), {}],
        "docs/a.txt": [strToU8("alpha ".repeat(50)), { mtime: new Date(2024, 4, 6, 7, 8, 10) }],
        "empty/": [new Uint8Array(0), {}],
        "b.bin": [new Uint8Array([0, 1, 2, 255]), { level: 0 }],
      }) as Uint8Array<ArrayBuffer>,
    ]);
  const filesOf = async (blob: Blob) => {
    const items = (await listTarBlob(blob, 1000)).items.filter((i) => i.kind === "file");
    return Object.fromEntries(await Promise.all(items.map(async (i) => [i.name, new Uint8Array(await blob.slice(i.offset!, i.offset! + i.size).arrayBuffer())] as const)));
  };

  it("turns a ZIP into a TAR with the same files and dates", async () => {
    const progress: number[] = [];
    const r = await convertArchive(zip(), opts("zip", "tar"), (d, t) => progress.push(d / t));
    expect(r).toMatchObject({ files: 2, emptyFolders: 1, skipped: [] });
    const files = await filesOf(r.blob);
    expect(Object.keys(files).sort()).toEqual(["b.bin", "docs/a.txt"]);
    expect(strFromU8(files["docs/a.txt"]!)).toBe("alpha ".repeat(50));
    expect([...files["b.bin"]!]).toEqual([0, 1, 2, 255]);
    const a = (await listTarBlob(r.blob, 10)).items.find((i) => i.name === "docs/a.txt")!;
    expect(a.modified?.getTime()).toBe(new Date(2024, 4, 6, 7, 8, 10).getTime());
    expect(progress.at(-1)).toBe(1);
  });

  it("turns a TAR.GZ into a ZIP, and the ZIP back into a TAR.GZ", async () => {
    const tgz = (await convertArchive(zip(), opts("zip", "tgz"))).blob;
    expect(detectHead(new Uint8Array(await tgz.arrayBuffer()))?.id).toBe("gzip");
    const back = await convertArchive(tgz, opts("tgz", "zip"));
    const unzipped = unzipSync(new Uint8Array(await back.blob.arrayBuffer()));
    expect(Object.keys(unzipped).sort()).toEqual(["b.bin", "docs/a.txt"]);
    expect(strFromU8(unzipped["docs/a.txt"]!)).toBe("alpha ".repeat(50));
  });

  it("reports what a target can't hold and refuses what is too large", async () => {
    const enc = new TextEncoder();
    const head = (name: string, type: string, size: number, link = "") => {
      const h = ustarHeader({ name, size, mtime: 0, type: "0" });
      h[156] = type.charCodeAt(0);
      h.set(enc.encode(link), 157);
      let sum = 0;
      h.fill(0x20, 148, 156);
      for (const x of h) sum += x;
      h.set(enc.encode(sum.toString(8).padStart(6, "0") + "\0 "), 148);
      return h;
    };
    const body = new Uint8Array(512);
    body.set(enc.encode("hi"));
    const tar = new Blob([head("link", "2", 0, "target") as Uint8Array<ArrayBuffer>, head("ok.txt", "0", 2) as Uint8Array<ArrayBuffer>, body, new Uint8Array(1024)]);
    const r = await convertArchive(tar, opts("tar", "zip"));
    expect(r.files).toBe(1);
    expect(r.skipped).toEqual([{ path: "link", reason: "special" }]);
    const big = new Blob([zipSync({ "big.txt": strToU8("x".repeat(3000)) }) as Uint8Array<ArrayBuffer>]);
    await expect(convertArchive(big, { ...opts("zip", "tar"), maxUnpacked: 1000 })).rejects.toMatchObject({ code: "archive_too_large" });
    await expect(convertArchive(new Blob([strToU8("not a zip")]), opts("zip", "tar"))).rejects.toMatchObject({ code: "corrupt_archive" });
  });

  it("counts only folders with nothing inside as empty", () => {
    const e = (path: string, dir: boolean) => ({ path, dir }) as never;
    expect(countEmptyFolders([e("a/", true), e("a/b/", true), e("a/b/c.txt", false), e("d/", true)])).toBe(1);
  });
});
