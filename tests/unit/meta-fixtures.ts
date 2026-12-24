/** Builders for metadata test files, shared by unit and end-to-end tests. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";

const FIXTURES = join(__dirname, "..", "fixtures");

/** A little-endian TIFF: IFD0 with Make and a GPS pointer, and a GPS IFD with latitude and longitude. */
export function gpsTiff(): Uint8Array {
  const b = new Uint8Array(200);
  const v = new DataView(b.buffer);
  b.set([0x49, 0x49, 42, 0]);
  v.setUint32(4, 8, true);
  // IFD0 at 8: 2 entries.
  v.setUint16(8, 2, true);
  const entry = (o: number, tag: number, type: number, count: number, value: number) => {
    v.setUint16(o, tag, true);
    v.setUint16(o + 2, type, true);
    v.setUint32(o + 4, count, true);
    v.setUint32(o + 8, value, true);
  };
  entry(10, 0x010f, 2, 4, 0x00415a59); // Make "YZA\0" inline (ASCII "YZA")
  b.set([0x54, 0x75, 0x6c, 0x00], 18); // Make = "Tul"
  entry(22, 0x8825, 4, 1, 40); // GPS IFD at 40
  v.setUint32(34, 0, true); // next IFD
  // GPS IFD at 40: 4 entries, values at 100+.
  v.setUint16(40, 4, true);
  entry(42, 0x0001, 2, 2, 0x4e); // LatRef "N"
  entry(54, 0x0002, 5, 3, 100); // Lat
  entry(66, 0x0003, 2, 2, 0x45); // LonRef "E"
  entry(78, 0x0004, 5, 3, 124); // Lon
  v.setUint32(90, 0, true);
  const rat = (o: number, vals: number[]) => vals.forEach((x, i) => (v.setUint32(o + 8 * i, x, true), v.setUint32(o + 8 * i + 4, 1, true)));
  rat(100, [41, 0, 30]);
  rat(124, [29, 1, 0]);
  return b.subarray(0, 148);
}

function seg(marker: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + payload.length);
  out.set([0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 255]);
  out.set(payload, 4);
  return out;
}
const cat = (...p: Uint8Array[]) => {
  const out = new Uint8Array(p.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of p) {
    out.set(x, o);
    o += x.length;
  }
  return out;
};
const enc = (s: string) => new TextEncoder().encode(s);

export function jpegWithLocation(): Uint8Array {
  const base = new Uint8Array(readFileSync(join(FIXTURES, "photo-landscape.jpg")));
  const exif = seg(0xe1, cat(enc("Exif\0\0"), gpsTiff()));
  const xmp = seg(0xe1, cat(enc("http://ns.adobe.com/xap/1.0/\0"), enc(`<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description exif:GPSLatitude="41,30N" exif:GPSLongitude='29,1E' dc:format="image/jpeg" xmlns:exif="http://ns.adobe.com/exif/1.0/" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/"><photoshop:City>İstanbul</photoshop:City><exif:GPSVersionID><rdf:Seq><rdf:li>2</rdf:li></rdf:Seq></exif:GPSVersionID><dc:creator>Ada</dc:creator></rdf:Description></rdf:RDF></x:xmpmeta>`)));
  const iim = cat(Uint8Array.from([0x1c, 2, 90, 0, 8]), enc("Istanbul"), Uint8Array.from([0x1c, 2, 80, 0, 3]), enc("Ada"));
  const res = cat(enc("8BIM"), Uint8Array.from([0x04, 0x04, 0, 0]), Uint8Array.from([0, 0, 0, iim.length]), iim, iim.length & 1 ? new Uint8Array(1) : new Uint8Array(0));
  const iptc = seg(0xed, cat(enc("Photoshop 3.0\0"), res));
  return cat(base.subarray(0, 2), exif, xmp, iptc, base.subarray(2));
}

const CT = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/><Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/></Types>`;
const RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="docProps/custom.xml"/><Relationship Id="rId5" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail" Target="docProps/thumbnail.jpeg"/></Relationships>`;
const CORE = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>Q4 plan</dc:title><dc:creator>Ayşe Yılmaz</dc:creator><cp:lastModifiedBy>Bob &amp; Co</cp:lastModifiedBy><cp:revision>7</cp:revision><dcterms:created xsi:type="dcterms:W3CDTF">2026-01-02T10:00:00Z</dcterms:created></cp:coreProperties>`;
const APP = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Template>Normal.dotm</Template><TotalTime>42</TotalTime><Pages>1</Pages><Company>Acme Ltd</Company><Application>Microsoft Office Word</Application></Properties>`;
const CUSTOM = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="Client"><vt:lpwstr>Secret Corp</vt:lpwstr></property></Properties>`;
export const DOC = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:ins w:id="1" w:author="Reviewer One"><w:r><w:t>Hello</w:t></w:r></w:ins></w:p></w:body></w:document>`;

export function docx(): Uint8Array {
  return zipSync({ "[Content_Types].xml": strToU8(CT), "_rels/.rels": strToU8(RELS), "word/document.xml": strToU8(DOC), "docProps/core.xml": strToU8(CORE), "docProps/app.xml": strToU8(APP), "docProps/custom.xml": strToU8(CUSTOM), "docProps/thumbnail.jpeg": new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) });
}

export function odt(): Uint8Array {
  const meta = `<?xml version="1.0" encoding="UTF-8"?><office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" office:version="1.3"><office:meta><meta:initial-creator>Иван</meta:initial-creator><dc:title>Report</dc:title><meta:generator>LibreOffice/7.6</meta:generator><meta:document-statistic meta:page-count="2"/><meta:user-defined meta:name="Project">Falcon</meta:user-defined></office:meta></office:document-meta>`;
  const man = `<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="Thumbnails/thumbnail.png" manifest:media-type="image/png"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>`;
  return zipSync({ mimetype: [strToU8("application/vnd.oasis.opendocument.text"), { level: 0 }], "content.xml": strToU8("<office:document-content/>"), "meta.xml": strToU8(meta), "META-INF/manifest.xml": strToU8(man), "Thumbnails/thumbnail.png": new Uint8Array([0x89, 0x50]) });
}

