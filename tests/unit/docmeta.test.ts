import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { cleanDocument, DocError, readDocument } from "@/tools/privacy/docmeta";
import { DOC, docx, odt } from "./meta-fixtures";

describe("document metadata", () => {
  it("reads OOXML properties, thumbnail and reviewer names", () => {
    const info = readDocument(docx());
    expect(info.kind).toBe("ooxml");
    expect(info.properties.map((p) => [p.name, p.value])).toEqual([
      ["dc:title", "Q4 plan"],
      ["dc:creator", "Ayşe Yılmaz"],
      ["cp:lastModifiedBy", "Bob & Co"],
      ["cp:revision", "7"],
      ["dcterms:created", "2026-01-02T10:00:00Z"],
      ["Template", "Normal.dotm"],
      ["TotalTime", "42"],
      ["Company", "Acme Ltd"],
      ["Application", "Microsoft Office Word"],
      ["custom", "Client: Secret Corp"],
    ]);
    expect(info.thumbnail).toBe("docProps/thumbnail.jpeg");
    expect(info.reviewAuthors).toEqual(["Reviewer One"]);
  });

  it("cleans OOXML, keeping content, structure and optionally the title", () => {
    const { bytes, removed } = cleanDocument(docx(), { keepTitle: true, removeThumbnail: true });
    expect(removed).toBe(9);
    const files = unzipSync(bytes);
    const t = (p: string) => new TextDecoder().decode(files[p]);
    expect(Object.keys(files).sort()).toEqual(["[Content_Types].xml", "_rels/.rels", "docProps/app.xml", "docProps/core.xml", "word/document.xml"]);
    expect(t("docProps/core.xml")).toMatch(/<cp:coreProperties [^>]+><dc:title>Q4 plan<\/dc:title><\/cp:coreProperties>$/);
    expect(t("docProps/app.xml")).toContain("<Pages>1</Pages>");
    expect(t("docProps/app.xml")).not.toMatch(/Acme|Normal|TotalTime|Application/);
    expect(t("_rels/.rels")).not.toMatch(/custom\.xml|thumbnail/);
    expect(t("_rels/.rels")).toContain("docProps/core.xml");
    expect(t("[Content_Types].xml")).not.toContain("custom.xml");
    expect(t("[Content_Types].xml")).toContain('Extension="jpeg"');
    expect(t("word/document.xml")).toBe(DOC);
    expect(readDocument(bytes).properties.map((p) => p.name)).toEqual(["dc:title"]);
    const all = cleanDocument(docx(), { keepTitle: false, removeThumbnail: false });
    expect(readDocument(all.bytes).properties).toEqual([]);
    expect(readDocument(all.bytes).thumbnail).toBe("docProps/thumbnail.jpeg");
  });

  it("reads and cleans ODF, keeping mimetype first and stored", () => {
    const info = readDocument(odt());
    expect(info.kind).toBe("odf");
    expect(info.properties.map((p) => p.name)).toEqual(["meta:initial-creator", "dc:title", "meta:generator", "meta:document-statistic", "meta:user-defined"]);
    expect(info.properties.find((p) => p.name === "meta:user-defined")!.value).toBe("Project: Falcon");
    const { bytes, removed } = cleanDocument(odt(), { keepTitle: false, removeThumbnail: true });
    expect(removed).toBe(5);
    const names = Object.keys(unzipSync(bytes));
    expect(names[0]).toBe("mimetype");
    expect(names).not.toContain("Thumbnails/thumbnail.png");
    // Stored: the bytes appear uncompressed right after the first local header.
    expect(new TextDecoder().decode(bytes.subarray(38, 38 + 39))).toBe("application/vnd.oasis.opendocument.text");
    const files = unzipSync(bytes);
    expect(new TextDecoder().decode(files["meta.xml"])).toContain("<office:meta></office:meta>");
    expect(new TextDecoder().decode(files["META-INF/manifest.xml"])).not.toContain("Thumbnails");
  });

  it("rejects other files", () => {
    expect(() => readDocument(zipSync({ "a.txt": strToU8("x") }))).toThrow(DocError);
    expect(() => readDocument(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]))).toThrow(/encrypted/);
    expect(() => readDocument(new Uint8Array(30))).toThrow(/not_document/);
  });
});
