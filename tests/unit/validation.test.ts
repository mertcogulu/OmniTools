import { describe, expect, it } from "vitest";
import { TOOLS } from "@/lib/registry/tools";
import { ToolError } from "@/lib/validation/errors";
import { sanitizeFileName, validateFileSet } from "@/lib/validation/files";
import type { FileInputSpec } from "@/lib/registry/types";
import { detectFileKind, findPdfHeaderOffset } from "@/lib/validation/signatures";

const spec = TOOLS.find((t) => t.slug === "merge-pdf")!.input as FileInputSpec;
const MB = 1024 * 1024;

function codeOf(fn: () => void): string | undefined {
  try {
    fn();
  } catch (e) {
    return (e as ToolError).code;
  }
  return undefined;
}

describe("detectFileKind", () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  it("identifies common signatures", () => {
    expect(detectFileKind(enc("%PDF-1.7\n"))).toBe("pdf");
    expect(detectFileKind(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("png");
    expect(detectFileKind(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpeg");
    expect(detectFileKind(enc("GIF89a"))).toBe("gif");
    expect(detectFileKind(enc("RIFF\0\0\0\0WEBPVP8 "))).toBe("webp");
    expect(detectFileKind(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toBe("zip");
    expect(detectFileKind(new Uint8Array([0x42, 0x4d, 0, 0, 0, 0, 0, 0, 0, 0, 0x36, 0, 0, 0, 40, 0]))).toBe("bmp");
    const ftyp = (major: string, ...compatible: string[]) => new TextEncoder().encode(`\0\0\0${String.fromCharCode(16 + compatible.length * 4)}ftyp${major}\0\0\0\0${compatible.join("")}`);
    expect(detectFileKind(ftyp("avif", "mif1"))).toBe("avif");
    expect(detectFileKind(ftyp("mif1", "miaf", "avis"))).toBe("avif");
    expect(detectFileKind(ftyp("heic", "mif1"))).toBe("heic");
    expect(detectFileKind(enc("BMW owners' club"))).toBeNull();
    expect(detectFileKind(enc("hello"))).toBeNull();
    expect(detectFileKind(new Uint8Array())).toBeNull();
  });

  it("finds a PDF header within the first 1024 bytes only", () => {
    expect(findPdfHeaderOffset(enc("junk%PDF-1.4"))).toBe(4);
    expect(findPdfHeaderOffset(enc(" ".repeat(1100) + "%PDF-1.4"))).toBe(-1);
  });
});

describe("validateFileSet", () => {
  it("accepts valid sets", () => {
    expect(codeOf(() => validateFileSet([{ name: "a", size: 10 }, { name: "b", size: 10 }], spec))).toBeUndefined();
  });

  it("enforces counts, empty files and size limits", () => {
    expect(codeOf(() => validateFileSet([{ name: "a", size: 10 }], spec))).toBe("too_few_files");
    expect(codeOf(() => validateFileSet(Array.from({ length: 101 }, () => ({ name: "x", size: 1 })), spec))).toBe("too_many_files");
    expect(codeOf(() => validateFileSet([{ name: "a", size: 0 }, { name: "b", size: 1 }], spec))).toBe("empty_file");
    expect(codeOf(() => validateFileSet([{ name: "a", size: 201 * MB }, { name: "b", size: 1 }], spec))).toBe("file_too_large");
    expect(codeOf(() => validateFileSet([1, 2, 3].map(() => ({ name: "a", size: 190 * MB })), spec))).toBe("total_too_large");
  });
});

describe("sanitizeFileName", () => {
  it("produces safe download names", () => {
    expect(sanitizeFileName("merged", ".pdf")).toBe("merged.pdf");
    expect(sanitizeFileName("report.PDF", ".pdf")).toBe("report.pdf");
    expect(sanitizeFileName("../../etc/passwd", ".pdf")).toBe("_.._etc_passwd.pdf");
    expect(sanitizeFileName('a<b>:c"d|e?f*g', ".pdf")).toBe("a_b__c_d_e_f_g.pdf");
    expect(sanitizeFileName("   ", ".pdf", "merged")).toBe("merged.pdf");
    expect(sanitizeFileName("CON", ".pdf", "merged")).toBe("merged.pdf");
    expect(sanitizeFileName("Отчёт 2026", ".pdf")).toBe("Отчёт 2026.pdf");
    expect(sanitizeFileName("x".repeat(300), ".pdf")).toHaveLength(124);
  });
});

describe("ToolError", () => {
  it("round-trips through serialization", () => {
    const e = ToolError.from(new ToolError("encrypted", { fileIndex: 2 }).toJSON());
    expect(e.code).toBe("encrypted");
    expect(e.fileIndex).toBe(2);
    expect(ToolError.from(new Error("boom")).code).toBe("unknown");
    expect(ToolError.from({ code: "not-a-code" }).code).toBe("unknown");
  });
});
