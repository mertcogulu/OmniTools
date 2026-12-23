import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFString, StandardFonts, type PDFObject } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { readPdfMetadata, stripPdfMetadata, writePdfMetadata } from "@/tools/pdf/metadata/engine";

const XMP = '<?xpacket begin=""?><x:xmpmeta xmlns:x="adobe:ns:meta/"><dc:creator>Secret Author</dc:creator></x:xmpmeta><?xpacket end="w"?>';

/** A two-page PDF with every kind of metadata: info entries, a custom key, XMP on the catalog and an image-like stream, PieceInfo on a page. */
async function sample(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([300, 200]).drawText("Hello page one", { x: 20, y: 100, size: 12, font });
  const page2 = doc.addPage([300, 200]);
  page2.drawText("Page two", { x: 20, y: 100, size: 12, font });
  doc.setTitle("Quarterly report");
  doc.setAuthor("Secret Author");
  doc.setSubject("Numbers");
  doc.setKeywords(["finance", "q3"]);
  doc.setCreator("Writer 7");
  doc.setProducer("Exporter 2");
  doc.setCreationDate(new Date("2020-01-02T03:04:05Z"));
  doc.setModificationDate(new Date("2021-02-03T04:05:06Z"));
  (doc.context.lookup(doc.context.trailerInfo.Info) as PDFDict).set(PDFName.of("Company"), PDFString.of("Secret Corp"));
  const xmp = (text: string) => doc.context.register(doc.context.stream(text, { Type: "Metadata", Subtype: "XML" }));
  doc.catalog.set(PDFName.of("Metadata"), xmp(XMP));
  // An extra stream that carries its own XMP, as images and fonts can.
  const other = doc.context.register(doc.context.stream("q Q", { Metadata: xmp(XMP.replace("Secret Author", "Image Author")) }));
  page2.node.set(PDFName.of("Other"), other);
  page2.node.set(PDFName.of("PieceInfo"), doc.context.obj({ App: { Private: PDFHexString.fromText("Secret Corp draft") } }));
  return doc.save({ useObjectStreams: false });
}

/** Every string and every stream's raw text in the file, as parsed. */
async function allText(bytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const out: string[] = [];
  const walk = (o: PDFObject | undefined) => {
    if (!o) return;
    if (o instanceof PDFString || o instanceof PDFHexString) out.push(o.decodeText());
    else if (o instanceof PDFRawStream) {
      out.push(new TextDecoder("latin1").decode(o.contents));
      walk(o.dict);
    } else if ("entries" in o && typeof (o as { entries: unknown }).entries === "function") for (const [, v] of (o as unknown as { entries(): [unknown, PDFObject][] }).entries()) walk(v);
    else if ("asArray" in o && typeof (o as { asArray: unknown }).asArray === "function") for (const v of (o as unknown as { asArray(): PDFObject[] }).asArray()) walk(v);
  };
  for (const [, obj] of doc.context.enumerateIndirectObjects()) walk(obj);
  return out.join("\n");
}

describe("PDF metadata", () => {
  it("reads every standard field, other keys, XMP packets and PieceInfo", async () => {
    const r = await readPdfMetadata(await sample());
    expect(r.fields).toEqual({
      title: "Quarterly report",
      author: "Secret Author",
      subject: "Numbers",
      keywords: "finance q3",
      creator: "Writer 7",
      producer: "Exporter 2",
      created: "2020-01-02T03:04:05.000Z",
      modified: "2021-02-03T04:05:06.000Z",
    });
    expect(r.otherKeys).toEqual(["Company"]);
    expect(r.xmpCount).toBe(2);
    expect(r.pieceInfoCount).toBe(1);
    expect(r.pageCount).toBe(2);
  });

  it("removes all of it, leaving nothing behind in the file, and keeps the pages", async () => {
    const before = await sample();
    expect(await allText(before)).toContain("Secret Author");
    const r = await stripPdfMetadata(before);
    expect(r.removed).toEqual({ infoEntries: 9, xmp: 2, pieceInfo: 1 });
    expect(r.report.fields).toEqual({ title: "", author: "", subject: "", keywords: "", creator: "", producer: "", created: null, modified: null });
    expect(r.report.otherKeys).toEqual([]);
    expect(r.report.xmpCount).toBe(0);
    expect(r.report.pieceInfoCount).toBe(0);
    const text = await allText(r.bytes);
    for (const secret of ["Secret Author", "Image Author", "Secret Corp", "Quarterly report", "Writer 7", "Exporter 2", "xmpmeta"]) expect(text).not.toContain(secret);
    const doc = await PDFDocument.load(r.bytes, { updateMetadata: false });
    expect(doc.getPageCount()).toBe(2);
    expect(doc.context.trailerInfo.Info).toBeUndefined();
  });

  it("edits fields, removes empty ones and the stale XMP, and keeps other keys", async () => {
    const r = await writePdfMetadata(await sample(), {
      title: "Annual report",
      author: "",
      subject: "Ünlü Şirket",
      keywords: "plan, 2027",
      creator: "Writer 7",
      producer: "",
      created: "2020-01-02T03:04:05.000Z",
      modified: null,
    });
    expect(r.report.fields).toEqual({ title: "Annual report", author: "", subject: "Ünlü Şirket", keywords: "plan, 2027", creator: "Writer 7", producer: "", created: "2020-01-02T03:04:05.000Z", modified: null });
    expect(r.report.otherKeys).toEqual(["Company"]);
    // The document's XMP would still say "Secret Author"; the image's own packet is left alone.
    expect(r.report.xmpCount).toBe(1);
    expect(await allText(r.bytes)).not.toContain("Secret Author");
  });

  it("adds fields to a file that has none", async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    const bare = await doc.save();
    const stripped = (await stripPdfMetadata(bare)).bytes;
    const r = await writePdfMetadata(stripped, { title: "New", author: "Me", subject: "", keywords: "", creator: "", producer: "", created: null, modified: "2026-12-23T10:00:00.000Z" });
    expect(r.report.fields.title).toBe("New");
    expect(r.report.fields.author).toBe("Me");
    expect(r.report.fields.modified).toBe("2026-12-23T10:00:00.000Z");
  });

  it("rejects files that aren't PDFs", async () => {
    await expect(readPdfMetadata(new TextEncoder().encode("hello"))).rejects.toMatchObject({ code: "not_pdf" });
  });
});
