/**
 * Document metadata for Office Open XML (DOCX, XLSX, PPTX) and OpenDocument (ODT, ODS, ODP, ODG)
 * files (own code, unit-tested). Both are ZIP packages; properties live in docProps/*.xml or
 * meta.xml. Removal rewrites only those parts (and their references); every other part is copied
 * unchanged, so the document's content and layout are untouched.
 */
import { zipSync, type Zippable } from "fflate";
import { extractEntry, listZip, type ZipEntry } from "@/tools/archive/zip-reader";

export type DocKind = "ooxml" | "odf";

export interface DocProperty {
  /** Part the property is in, e.g. "docProps/core.xml". */
  part: string;
  /** Element name as written, e.g. "dc:creator". */
  name: string;
  value: string;
}

export interface DocInfo {
  kind: DocKind;
  properties: DocProperty[];
  thumbnail: string | null;
  /** Author names left in comments or tracked changes, which are content, not properties. */
  reviewAuthors: string[];
}

export class DocError extends Error {
  constructor(readonly code: "not_document" | "corrupt" | "encrypted") {
    super(code);
  }
}

const utf8 = new TextDecoder();
const enc = new TextEncoder();

function open(data: Uint8Array): { entries: ZipEntry[]; read: (path: string) => string | null; bytes: (e: ZipEntry) => Uint8Array; kind: DocKind } {
  let entries: ZipEntry[];
  try {
    entries = listZip(data, { maxEntries: 20_000 }).entries;
  } catch {
    // Password-protected Office files are OLE compound files, not ZIPs.
    if (data[0] === 0xd0 && data[1] === 0xcf && data[2] === 0x11 && data[3] === 0xe0) throw new DocError("encrypted");
    throw new DocError("not_document");
  }
  const byPath = new Map(entries.map((e) => [e.rawName, e]));
  const bytes = (e: ZipEntry) => {
    try {
      return extractEntry(data, e);
    } catch {
      throw new DocError("corrupt");
    }
  };
  const read = (path: string) => {
    const e = byPath.get(path);
    return e ? utf8.decode(bytes(e)) : null;
  };
  let kind: DocKind;
  if (byPath.has("[Content_Types].xml")) kind = "ooxml";
  else if ((read("mimetype") ?? "").startsWith("application/vnd.oasis.opendocument.")) kind = "odf";
  else throw new DocError("not_document");
  return { entries, read, bytes, kind };
}

const decodeXml = (s: string) =>
  s
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

/** The root element's open tag, inner XML and close tag; null if the root is empty or self-closing. */
function rootParts(xml: string): { head: string; inner: string; tail: string } | null {
  const m = /<([A-Za-z_][\w.:-]*)(\s[^>]*)?>/.exec(xml.replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->/g, (x) => " ".repeat(x.length)));
  if (!m || m[0].endsWith("/>")) return null;
  const close = xml.lastIndexOf(`</${m[1]}`);
  if (close < 0) return null;
  const start = m.index + m[0].length;
  return { head: xml.slice(0, start), inner: xml.slice(start, close), tail: xml.slice(close) };
}

/** Direct child elements of a fragment: name, attributes text and inner XML. */
function children(inner: string): { name: string; attrs: string; body: string; raw: string }[] {
  const out: { name: string; attrs: string; body: string; raw: string }[] = [];
  const re = /<([A-Za-z_][\w.:-]*)(\s[^>]*?)?(\/>|>)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(inner))) {
    const name = m[1]!;
    if (m[3] === "/>") {
      out.push({ name, attrs: m[2] ?? "", body: "", raw: m[0] });
      continue;
    }
    // Find the matching close tag, counting nested elements of the same name.
    let depth = 1;
    const tag = new RegExp(`<(/?)${name.replace(/[.]/g, "\\.")}(?=[\\s/>])[^>]*?(/?)>`, "g");
    tag.lastIndex = re.lastIndex;
    let t: RegExpExecArray | null;
    let end = -1;
    while ((t = tag.exec(inner))) {
      if (t[1]) depth--;
      else if (!t[2]) depth++;
      if (depth === 0) {
        end = t.index + t[0].length;
        break;
      }
    }
    if (end < 0) break;
    out.push({ name, attrs: m[2] ?? "", body: inner.slice(re.lastIndex, end - `</${name}>`.length), raw: inner.slice(m.index, end) });
    re.lastIndex = end;
  }
  return out;
}

const local = (name: string) => name.slice(name.indexOf(":") + 1);
const APP_PRIVATE = new Set(["Company", "Manager", "Template", "TotalTime", "HyperlinkBase", "Application", "AppVersion", "DocSecurity"]);

export function readDocument(data: Uint8Array): DocInfo {
  const doc = open(data);
  const properties: DocProperty[] = [];
  let thumbnail: string | null = null;
  const reviewAuthors = new Set<string>();
  const addChildren = (part: string, xml: string | null, filter?: (name: string) => boolean, inner?: (p: { inner: string }) => string) => {
    if (!xml) return;
    const r = rootParts(xml);
    if (!r) return;
    for (const c of children(inner ? inner(r) : r.inner)) {
      if (filter && !filter(c.name)) continue;
      const value = c.name.endsWith("user-defined") || c.name === "property" ? `${/name="([^"]*)"/.exec(c.attrs)?.[1] ?? ""}: ${decodeXml(c.body)}` : decodeXml(c.body);
      properties.push({ part, name: c.name === "property" ? "custom" : c.name, value: value || (c.attrs.match(/(?:meta|office):[\w-]+="[^"]*"/g) ?? []).join(" ") });
    }
  };
  if (doc.kind === "ooxml") {
    addChildren("docProps/core.xml", doc.read("docProps/core.xml"));
    addChildren("docProps/app.xml", doc.read("docProps/app.xml"), (n) => APP_PRIVATE.has(local(n)));
    addChildren("docProps/custom.xml", doc.read("docProps/custom.xml"));
    // Apple's writers add docProps/meta.xml with the generating app.
    addChildren("docProps/meta.xml", doc.read("docProps/meta.xml"));
    thumbnail = doc.entries.find((e) => /^docProps\/thumbnail\.\w+$/i.test(e.rawName))?.rawName ?? null;
    // Where each format keeps reviewer names: [part pattern, name pattern].
    const AUTHORS: [RegExp, RegExp][] = [
      [/^word\/(document|comments)\.xml$/, /\bw:author="([^"]+)"/g],
      [/^word\/people\.xml$/, /\bw15:author="([^"]+)"/g],
      [/^xl\/comments\d*\.xml$/, /<author>([^<]+)<\/author>/g],
      [/^xl\/persons\/person\.xml$/, /\bdisplayName="([^"]+)"/g],
      [/^ppt\/(commentAuthors|authors)\.xml$/, /<[\w]+:(?:cmAuthor|author)\b[^>]*\bname="([^"]+)"/g],
    ];
    for (const e of doc.entries) {
      const rule = AUTHORS.find(([part]) => part.test(e.rawName));
      if (!rule) continue;
      const xml = utf8.decode(doc.bytes(e));
      for (const m of xml.matchAll(rule[1])) reviewAuthors.add(decodeXml(m[1]!));
    }
  } else {
    const meta = doc.read("meta.xml");
    if (meta) {
      const r = rootParts(meta);
      const m = r && children(r.inner).find((c) => local(c.name) === "meta");
      if (m) addChildren("meta.xml", `<r>${m.body}</r>`);
    }
    thumbnail = doc.entries.find((e) => /^Thumbnails\/thumbnail\.\w+$/i.test(e.rawName))?.rawName ?? null;
    const content = doc.read("content.xml") ?? "";
    for (const m of content.matchAll(/<dc:creator>([^<]+)<\/dc:creator>/g)) reviewAuthors.add(decodeXml(m[1]!));
  }
  return { kind: doc.kind, properties, thumbnail, reviewAuthors: [...reviewAuthors].filter(Boolean).slice(0, 50) };
}

export interface CleanOptions {
  /** Keep the title and subject, which are often meant to be public. */
  keepTitle: boolean;
  /** Remove the preview picture of the first page. */
  removeThumbnail: boolean;
}

const KEEP_TITLE = new Set(["title", "subject"]);

/** Removes document properties. Returns the new file and how many properties were removed. */
export function cleanDocument(data: Uint8Array, o: CleanOptions): { bytes: Uint8Array; removed: number } {
  const doc = open(data);
  const before = readDocument(data).properties.filter((p) => !(o.keepTitle && KEEP_TITLE.has(local(p.name)))).length;
  const replace = new Map<string, string | null>();
  const keepOnly = (xml: string, keep: (name: string) => boolean) => {
    const r = rootParts(xml);
    if (!r) return xml;
    const kept = children(r.inner)
      .filter((c) => keep(c.name))
      .map((c) => c.raw)
      .join("");
    return r.head + kept + r.tail;
  };
  if (doc.kind === "ooxml") {
    const core = doc.read("docProps/core.xml");
    if (core) replace.set("docProps/core.xml", keepOnly(core, (n) => o.keepTitle && KEEP_TITLE.has(local(n))));
    const app = doc.read("docProps/app.xml");
    if (app) replace.set("docProps/app.xml", keepOnly(app, (n) => !APP_PRIVATE.has(local(n))));
    const apple = doc.read("docProps/meta.xml");
    if (apple) replace.set("docProps/meta.xml", keepOnly(apple, () => false));
    const drop = new Set<string>();
    if (doc.read("docProps/custom.xml") !== null) drop.add("docProps/custom.xml");
    const thumb = doc.entries.find((e) => /^docProps\/thumbnail\.\w+$/i.test(e.rawName));
    if (thumb && o.removeThumbnail) drop.add(thumb.rawName);
    for (const d of drop) replace.set(d, null);
    if (drop.size) {
      // Remove relationships and content-type overrides pointing at removed parts.
      const rels = doc.read("_rels/.rels");
      if (rels) replace.set("_rels/.rels", rels.replace(/<Relationship\b[^>]*\/>/g, (m) => ([...drop].some((d) => new RegExp(`Target="/?${d.replace(/[.]/g, "\\.")}"`).test(m)) ? "" : m)));
      const ct = doc.read("[Content_Types].xml");
      if (ct) replace.set("[Content_Types].xml", ct.replace(/<Override\b[^>]*\/>/g, (m) => ([...drop].some((d) => m.includes(`PartName="/${d}"`)) ? "" : m)));
    }
  } else {
    const meta = doc.read("meta.xml");
    if (meta) {
      const r = rootParts(meta);
      const m = r && children(r.inner).find((c) => local(c.name) === "meta");
      if (r && m) {
        const kept = children(m.body)
          .filter((c) => o.keepTitle && KEEP_TITLE.has(local(c.name)))
          .map((c) => c.raw)
          .join("");
        replace.set("meta.xml", r.head + r.inner.replace(m.raw, `<${m.name}${m.attrs}>${kept}</${m.name}>`) + r.tail);
      }
    }
    const thumb = doc.entries.find((e) => /^Thumbnails\/thumbnail\.\w+$/i.test(e.rawName));
    if (thumb && o.removeThumbnail) {
      replace.set(thumb.rawName, null);
      const man = doc.read("META-INF/manifest.xml");
      if (man) replace.set("META-INF/manifest.xml", man.replace(/<manifest:file-entry\b[^>]*manifest:full-path="Thumbnails\/[^"]*"[^>]*\/>/g, ""));
    }
  }
  // Rebuild the package in the original order. ODF needs "mimetype" first and stored.
  const out: Zippable = {};
  for (const e of doc.entries) {
    if (replace.has(e.rawName) && replace.get(e.rawName) === null) continue;
    const text = replace.get(e.rawName);
    const body = text !== undefined && text !== null ? enc.encode(text) : doc.bytes(e);
    const store = e.rawName === "mimetype" || e.method === 0;
    out[e.rawName] = e.dir ? [new Uint8Array(0), { level: 0 }] : [body, { level: store ? 0 : 6, mtime: e.modified ?? undefined }];
  }
  const bytes = zipSync(out);
  const after = readDocument(bytes).properties.filter((p) => !(o.keepTitle && KEEP_TITLE.has(local(p.name)))).length;
  return { bytes, removed: before - after };
}
