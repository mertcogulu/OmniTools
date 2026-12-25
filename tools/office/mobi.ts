/**
 * Read Mobipocket books and write them as EPUB 3. Reads MOBI 6, the MOBI 6 part of combined
 * MOBI/KF8 files (what KindleGen writes), and plain PalmDOC text:
 * - PalmDB records, with PalmDOC or HUFF/CDIC compression and trailing entries;
 * - EXTH metadata;
 * - filepos links, recindex images and page breaks, which become chapters.
 * DRM-protected books are refused. KF8-only books (AZW3) are not read. Own code.
 */
import { ToolError } from "@/lib/validation/errors";
import { packageEpub, uuidFrom, type EpubImageIn, type EpubTocEntry } from "./epub-package";
import { escapeHtml, parseXml, textOf, type XNode } from "./xml";

const u16 = (b: Uint8Array, o: number) => ((b[o] ?? 0) << 8) | (b[o + 1] ?? 0);
const u32 = (b: Uint8Array, o: number) => (((b[o] ?? 0) << 24) | ((b[o + 1] ?? 0) << 16) | ((b[o + 2] ?? 0) << 8) | (b[o + 3] ?? 0)) >>> 0;
/** One character per byte, so string indexes are byte offsets. */
const bytesText = (b: Uint8Array) => new TextDecoder("windows-1252").decode(b);
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
/** Decompressed text past this is refused (a damaged or hostile header could ask for far more). */
const MAX_TEXT = 128 * 1024 * 1024;

function concat(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// ---------------------------------------------------------------- compression

/** PalmDOC (LZ77 with byte pairs): literals, runs of 1–8 raw bytes, space + character, back references. */
export function palmdocDecompress(src: Uint8Array): Uint8Array {
  let out = new Uint8Array(Math.max(8192, src.length * 2));
  let o = 0;
  const room = (k: number) => {
    if (o + k <= out.length) return;
    const next = new Uint8Array(Math.max(out.length * 2, o + k));
    next.set(out.subarray(0, o));
    out = next;
  };
  for (let i = 0; i < src.length; ) {
    const c = src[i++]!;
    if (c >= 1 && c <= 8) {
      const n = Math.min(c, src.length - i);
      room(n);
      out.set(src.subarray(i, i + n), o);
      o += n;
      i += n;
    } else if (c < 0x80) {
      room(1);
      out[o++] = c;
    } else if (c >= 0xc0) {
      room(2);
      out[o++] = 0x20;
      out[o++] = c ^ 0x80;
    } else {
      if (i >= src.length) break;
      const pair = (c << 8) | src[i++]!;
      const dist = (pair >> 3) & 0x7ff;
      const len = (pair & 7) + 3;
      if (dist === 0 || dist > o) throw new ToolError("corrupt", { detail: "palmdoc distance" });
      room(len);
      for (let k = 0; k < len; k++, o++) out[o] = out[o - dist]!;
    }
  }
  return out.subarray(0, o);
}

/** HUFF/CDIC: a canonical Huffman code over a phrase dictionary whose phrases may themselves be coded. */
export class HuffCdic {
  private dict1: { len: number; term: boolean; max: number }[] = [];
  private mincode: number[] = [0];
  private maxcode: number[] = [0];
  private phrases: ({ bytes: Uint8Array; done: boolean } | null)[] = [];
  private produced = 0;

  constructor(huff: Uint8Array, cdics: Uint8Array[]) {
    if (ascii(huff, 0, 4) !== "HUFF" || u32(huff, 4) !== 0x18 || huff.length < 24) throw new ToolError("corrupt", { detail: "HUFF" });
    const off1 = u32(huff, 8);
    const off2 = u32(huff, 12);
    if (off1 + 1024 > huff.length || off2 + 256 > huff.length) throw new ToolError("corrupt", { detail: "HUFF tables" });
    for (let i = 0; i < 256; i++) {
      const v = u32(huff, off1 + i * 4);
      const len = v & 0x1f;
      if (!len) throw new ToolError("corrupt", { detail: "HUFF code length" });
      this.dict1.push({ len, term: (v & 0x80) !== 0, max: ((v >>> 8) + 1) * 2 ** (32 - len) - 1 });
    }
    for (let len = 1; len <= 32; len++) {
      this.mincode.push(u32(huff, off2 + (len - 1) * 8) * 2 ** (32 - len));
      this.maxcode.push((u32(huff, off2 + (len - 1) * 8 + 4) + 1) * 2 ** (32 - len) - 1);
    }
    for (const cdic of cdics) {
      if (ascii(cdic, 0, 4) !== "CDIC" || u32(cdic, 4) !== 0x10) throw new ToolError("corrupt", { detail: "CDIC" });
      const total = u32(cdic, 8);
      const bits = u32(cdic, 12);
      const n = Math.min(2 ** Math.min(bits, 16), total - this.phrases.length);
      for (let k = 0; k < n; k++) {
        const off = 16 + u16(cdic, 16 + k * 2);
        const blen = u16(cdic, off);
        if (off + 2 + (blen & 0x7fff) > cdic.length) throw new ToolError("corrupt", { detail: "CDIC phrase" });
        this.phrases.push({ bytes: cdic.subarray(off + 2, off + 2 + (blen & 0x7fff)), done: (blen & 0x8000) !== 0 });
      }
    }
  }

  unpack(data: Uint8Array, depth = 0): Uint8Array {
    if (depth > 32) throw new ToolError("corrupt", { detail: "HUFF nesting" });
    const b = new Uint8Array(data.length + 8);
    b.set(data);
    let left = data.length * 8;
    let bit = 0;
    const parts: Uint8Array[] = [];
    for (;;) {
      const p = bit >>> 3;
      const s = bit & 7;
      const code = ((((b[p]! << 24) | (b[p + 1]! << 16) | (b[p + 2]! << 8) | b[p + 3]!) << s) | (b[p + 4]! >>> (8 - s))) >>> 0;
      const first = this.dict1[code >>> 24]!;
      let { len, max } = first;
      if (!first.term) {
        while (len < 32 && code < this.mincode[len]!) len++;
        max = this.maxcode[len]!;
      }
      bit += len;
      left -= len;
      if (left < 0) break;
      const r = Math.floor((max - code) / 2 ** (32 - len));
      const entry = this.phrases[r];
      if (!entry) throw new ToolError("corrupt", { detail: "HUFF phrase" });
      if (!entry.done) {
        this.phrases[r] = null;
        this.phrases[r] = { bytes: this.unpack(entry.bytes, depth + 1), done: true };
      }
      const out = this.phrases[r]!.bytes;
      parts.push(out);
      if ((this.produced += out.length) > MAX_TEXT) throw new ToolError("output_too_large");
    }
    return concat(parts);
  }
}

/** Bytes at the end of a text record that are not text: indexing entries and a split character's tail. */
export function trailingSize(rec: Uint8Array, flags: number): number {
  let num = 0;
  for (let f = flags >>> 1; f; f >>>= 1) {
    if (!(f & 1)) continue;
    // A variable-width size, read backwards; the byte with the high bit set is its first.
    let value = 0;
    let shift = 0;
    for (let p = rec.length - num; p > 0; ) {
      const v = rec[--p]!;
      value |= (v & 0x7f) << shift;
      shift += 7;
      if (v & 0x80 || shift >= 28) break;
    }
    num += value;
    if (num > rec.length) return rec.length;
  }
  if (flags & 1 && rec.length - num - 1 >= 0) num += (rec[rec.length - num - 1]! & 3) + 1;
  return Math.min(num, rec.length);
}

// ---------------------------------------------------------------- container

interface Raw {
  records: Uint8Array[];
  name: string;
  text: Uint8Array;
  encoding: string;
  exth: Map<number, Uint8Array[]>;
  firstImage: number;
  fullName: string;
  locale: number;
  combined: boolean;
  compression: "none" | "palmdoc" | "huffcdic";
  plain: boolean;
}

function readRaw(data: Uint8Array): Raw {
  if (data.length < 86) throw new ToolError("wrong_format");
  const type = ascii(data, 60, 68);
  if (type !== "BOOKMOBI" && type !== "TEXtREAd") throw new ToolError("wrong_format", { detail: type });
  const count = u16(data, 76);
  if (count < 2 || 78 + count * 8 > data.length) throw new ToolError("corrupt", { detail: "record list" });
  const offsets = Array.from({ length: count }, (_, i) => u32(data, 78 + i * 8));
  const records = offsets.map((start, i) => {
    const end = i + 1 < count ? offsets[i + 1]! : data.length;
    if (start > end || end > data.length) throw new ToolError("corrupt", { detail: "record offsets" });
    return data.subarray(start, end);
  });
  const nameEnd = data.subarray(0, 32).indexOf(0);
  const name = bytesText(data.subarray(0, nameEnd < 0 ? 32 : nameEnd)).trim();
  const r0 = records[0]!;
  if (r0.length < 16) throw new ToolError("corrupt", { detail: "record 0" });
  const compressionCode = u16(r0, 0);
  const textLength = u32(r0, 4);
  const textRecords = u16(r0, 8);
  if (u16(r0, 12) !== 0) throw new ToolError("encrypted", { detail: "DRM" });
  const plain = type === "TEXtREAd";
  const mobi = !plain && ascii(r0, 16, 20) === "MOBI";
  if (!plain && !mobi) throw new ToolError("corrupt", { detail: "MOBI header" });
  const headerLength = mobi ? u32(r0, 20) : 0;
  const version = mobi ? u32(r0, 36) : 0;
  const encoding = mobi && u32(r0, 28) === 65001 ? "utf-8" : "windows-1252";
  const exth = new Map<number, Uint8Array[]>();
  if (mobi && u32(r0, 0x80) & 0x40) {
    const at = 16 + headerLength;
    if (ascii(r0, at, at + 4) === "EXTH") {
      const n = u32(r0, at + 8);
      let p = at + 12;
      for (let k = 0; k < n && p + 8 <= r0.length; k++) {
        const t = u32(r0, p);
        const len = u32(r0, p + 4);
        if (len < 8 || p + len > r0.length) break;
        exth.set(t, [...(exth.get(t) ?? []), r0.subarray(p + 8, p + len)]);
        p += len;
      }
    }
  }
  const boundary = exth.get(121)?.[0];
  const combined = !!boundary && boundary.length >= 4 && u32(boundary, 0) !== 0xffffffff;
  if (mobi && version >= 8 && !combined) throw new ToolError("wrong_format", { detail: "kf8" });
  const extraFlags = mobi && headerLength >= 0xe4 ? u16(r0, 0xf2) : 0;
  const compression = compressionCode === 1 ? "none" : compressionCode === 2 ? "palmdoc" : compressionCode === 17480 ? "huffcdic" : null;
  if (!compression) throw new ToolError("corrupt", { detail: `compression ${compressionCode}` });

  let huff: HuffCdic | null = null;
  if (compression === "huffcdic") {
    const first = u32(r0, 0x70);
    const n = u32(r0, 0x74);
    if (!n || first + n > records.length) throw new ToolError("corrupt", { detail: "HUFF records" });
    huff = new HuffCdic(records[first]!, records.slice(first + 1, first + n));
  }
  const parts: Uint8Array[] = [];
  let total = 0;
  for (let i = 1; i <= Math.min(textRecords, records.length - 1); i++) {
    const rec = records[i]!;
    const body = rec.subarray(0, rec.length - trailingSize(rec, extraFlags));
    const out = compression === "none" ? body : compression === "palmdoc" ? palmdocDecompress(body) : huff!.unpack(body);
    parts.push(out);
    if ((total += out.length) > MAX_TEXT) throw new ToolError("output_too_large");
  }
  let text = concat(parts);
  if (textLength && textLength < text.length) text = text.subarray(0, textLength);
  const fullName = mobi ? new TextDecoder(encoding).decode(r0.subarray(u32(r0, 0x54), Math.min(r0.length, u32(r0, 0x54) + u32(r0, 0x58)))) : "";
  return { records, name, text, encoding, exth, firstImage: mobi ? u32(r0, 0x6c) : 0xffffffff, fullName, locale: mobi ? u32(r0, 0x5c) : 0, combined, compression, plain };
}

// ---------------------------------------------------------------- markup

/** Windows language ids (the low byte of the MOBI locale) to BCP 47, for books without EXTH 524. */
const LOCALES: Record<number, string> = { 1: "ar", 2: "bg", 3: "ca", 4: "zh", 5: "cs", 6: "da", 7: "de", 8: "el", 9: "en", 10: "es", 11: "fi", 12: "fr", 13: "he", 14: "hu", 15: "is", 16: "it", 17: "ja", 18: "ko", 19: "nl", 20: "nb", 21: "pl", 22: "pt", 24: "ro", 25: "ru", 26: "hr", 27: "sk", 29: "sv", 31: "tr", 34: "uk", 37: "et", 38: "lv", 39: "lt", 42: "vi" };

const BLOCK = new Set(["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "ul", "ol", "li", "dl", "dt", "dd", "table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption", "pre", "hr", "center", "address"]);
const INLINE: Record<string, string> = { b: "b", strong: "strong", i: "i", em: "em", u: "u", s: "s", strike: "s", del: "del", ins: "ins", sub: "sub", sup: "sup", small: "small", big: "span", font: "span", span: "span", code: "code", tt: "code", cite: "cite", q: "q", abbr: "abbr", kbd: "kbd", var: "var", samp: "samp" };
const KEEP_BLOCK = new Set(["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "ul", "ol", "li", "dl", "dt", "dd", "table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption", "pre", "address"]);
const SKIP = new Set(["script", "style", "head", "guide", "title", "meta", "link", "object", "embed", "iframe", "form", "input", "button", "select", "textarea", "noscript"]);
/** HTML font sizes 1–7. */
const FONT_SIZES = ["x-small", "small", "medium", "large", "x-large", "xx-large", "xxx-large"];
const BAD_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;

const el = (n: XNode | string): n is XNode => typeof n !== "string";
const text = (s: string) => escapeHtml(s.replace(BAD_XML, ""));
const clean = (s: string) => s.replace(/\s+/g, " ").trim();
/** Text with a space at block boundaries and line breaks (textOf runs adjacent paragraphs together). */
const plainText = (n: XNode | string): string => {
  if (typeof n === "string") return n;
  const gap = BLOCK.has(n.name) || n.name === "br" ? " " : "";
  return gap + n.children.map(plainText).join("") + gap;
};

function length(v: string | undefined): string | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*(pt|em|px|%)?\s*$/i.exec(v ?? "");
  return m ? `${m[1]}${(m[2] ?? "pt").toLowerCase()}` : null;
}

/** Closes an open paragraph where a block starts, as HTML parsers do, so unclosed <p> tags don't nest. */
export function closeParagraphs(src: string): string {
  let open = 0;
  let out = "";
  let last = 0;
  for (const m of src.matchAll(/<(\/?)([a-zA-Z][\w:]*)\b[^>]*?(\/?)>/g)) {
    const name = m[2]!.toLowerCase();
    if (m[1]) {
      if (name === "p" && open) open--;
      continue;
    }
    if (open && /^(p|div|h[1-6]|ul|ol|dl|table|blockquote|center|pre|hr|address)$/.test(name)) {
      out += src.slice(last, m.index) + "</p>".repeat(open);
      last = m.index;
      open = 0;
    }
    if (name === "p" && !m[3]) open++;
  }
  return out + src.slice(last);
}

export interface MobiChapter {
  file: string;
  title: string;
  body: string;
  words: number;
}
export interface MobiBook {
  title: string;
  authors: string[];
  language: string;
  publisher: string;
  description: string;
  date: string;
  isbn: string;
  subjects: string[];
  chapters: MobiChapter[];
  toc: EpubTocEntry[];
  images: EpubImageIn[];
  cover: string | null;
  coverPage: boolean;
  /** Read from the MOBI 6 part of a combined MOBI/KF8 file. */
  combined: boolean;
  compression: "none" | "palmdoc" | "huffcdic";
  uid: string;
}

function imageMime(b: Uint8Array): string | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif";
  return null;
}

/** Puts an anchor at every byte offset a filepos link points to, so links can find their place. */
function anchorFileposes(raw: Uint8Array, utf8: boolean): { bytes: Uint8Array; tocPos: number | null } {
  const s = bytesText(raw);
  const wanted = new Set<number>();
  for (const m of s.matchAll(/filepos\s*=\s*["']?0*(\d+)/gi)) {
    const pos = Number(m[1]);
    if (pos <= raw.length) wanted.add(pos);
  }
  const guide = /<reference\b[^>]*\btype\s*=\s*["']?toc["']?[^>]*>/i.exec(s.slice(0, s.search(/<body\b/i) >>> 0 || s.length));
  const tocMatch = guide && /filepos\s*=\s*["']?0*(\d+)/i.exec(guide[0]);
  const at = new Map<number, number[]>();
  for (const pos of [...wanted].sort((a, b) => a - b)) {
    let p = pos;
    // Inside a tag: put the anchor before it.
    const lt = s.lastIndexOf("<", p - 1);
    if (lt > s.lastIndexOf(">", p - 1)) p = lt;
    while (utf8 && p > 0 && p < raw.length && (raw[p]! & 0xc0) === 0x80) p--;
    at.set(p, [...(at.get(p) ?? []), pos]);
  }
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  let last = 0;
  for (const p of [...at.keys()].sort((a, b) => a - b)) {
    parts.push(raw.subarray(last, p), enc.encode(at.get(p)!.map((pos) => `<a id="filepos${pos}"></a>`).join("")));
    last = p;
  }
  parts.push(raw.subarray(last));
  return { bytes: concat(parts), tocPos: tocMatch ? Number(tocMatch[1]) : null };
}

export function readMobi(data: Uint8Array): MobiBook {
  const raw = readRaw(data);
  const decode = (b: Uint8Array) => new TextDecoder(raw.encoding).decode(b).replace(BAD_XML, "");
  const ex = (t: number) => (raw.exth.get(t) ?? []).map((b) => clean(decode(b))).filter(Boolean);
  const title = ex(503)[0] || clean(raw.fullName) || raw.name || "";
  const authors = ex(100);
  const language = (ex(524)[0] ?? LOCALES[raw.locale & 0xff] ?? "und").replace(/_/g, "-").toLowerCase();
  const description = clean(textOf(parseXml(ex(103)[0] ?? "", true)));

  // The markup: filepos anchors in, then split into chapters at page breaks.
  let html: string;
  let tocPos: number | null = null;
  if (raw.plain) {
    html = decode(raw.text)
      .split(/\r?\n/)
      .map((line) => (line.trim() ? `<p>${escapeHtml(line)}</p>` : ""))
      .join("");
  } else {
    const anchored = anchorFileposes(raw.text, raw.encoding === "utf-8");
    html = decode(anchored.bytes);
    tocPos = anchored.tocPos;
    const open = /<body\b[^>]*>/i.exec(html);
    if (open) html = html.slice(open.index + open[0].length);
    const close = html.search(/<\/body\s*>/i);
    if (close >= 0) html = html.slice(0, close);
  }
  const chunks = html.split(/<mbp:pagebreak\b[^>]*>|<\/mbp:pagebreak\s*>/i);
  // Anchors just before a page break belong to the page after it.
  for (let i = 1; i < chunks.length; i++) {
    const m = /(?:\s*<a id="filepos\d+"><\/a>)+\s*$/.exec(chunks[i - 1]!);
    if (m) {
      chunks[i - 1] = chunks[i - 1]!.slice(0, m.index);
      chunks[i] = m[0].trim() + chunks[i];
    }
  }

  // Images, numbered by recindex from the first image record.
  const images: EpubImageIn[] = [];
  const imagePath = new Map<number, string>();
  const image = (recindex: number): string | null => {
    if (imagePath.has(recindex)) return imagePath.get(recindex)!;
    const at = raw.firstImage + recindex - 1;
    const rec = raw.firstImage !== 0xffffffff && recindex > 0 ? raw.records[at] : undefined;
    const mime = rec ? imageMime(rec) : null;
    if (!rec || !mime) return null;
    const path = `images/img${images.length + 1}.${mime === "image/jpeg" ? "jpg" : mime.slice(6)}`;
    images.push({ path, mime, bytes: rec });
    imagePath.set(recindex, path);
    return path;
  };
  const coverOffset = raw.exth.get(201)?.[0];
  const coverIndex = coverOffset && coverOffset.length >= 4 && u32(coverOffset, 0) !== 0xffffffff ? u32(coverOffset, 0) + 1 : 0;
  const cover = coverIndex ? image(coverIndex) : null;

  // Ids must be unique in the book and valid in XML.
  const ids = new Set<string>();
  const idFile = new Map<string, string>();
  const takeId = (v: string | undefined, file: string) => {
    if (!v) return "";
    let id = v.trim().replace(/[^\w.-]/g, "_");
    if (!/^[A-Za-z_]/.test(id)) id = `id_${id}`;
    if (ids.has(id)) return "";
    ids.add(id);
    idFile.set(id, file);
    return ` id="${escapeHtml(id)}"`;
  };

  const hasBlock = (n: XNode): boolean => n.children.some((c) => el(c) && (BLOCK.has(c.name) || (!SKIP.has(c.name) && hasBlock(c))));
  const styleOf = (n: XNode, block: boolean) => {
    const st: string[] = [];
    const align = (n.attrs.align ?? "").toLowerCase();
    if (block && ["left", "right", "center", "justify"].includes(align)) st.push(`text-align:${align}`);
    if (n.name === "p" || n.name === "div") {
      const indent = length(n.attrs.width);
      const top = length(n.attrs.height);
      if (indent) st.push(`text-indent:${indent}`);
      if (top) st.push(`margin-top:${top}`);
    }
    if (n.name === "font") {
      const size = /^([+-]?)(\d)$/.exec((n.attrs.size ?? "").trim());
      if (size) {
        const k = size[1] === "+" ? 3 + Number(size[2]) : size[1] === "-" ? 3 - Number(size[2]) : Number(size[2]);
        st.push(`font-size:${FONT_SIZES[Math.max(1, Math.min(7, k)) - 1]}`);
      }
      if (/^(#[0-9a-f]{3,6}|[a-z]{3,20})$/i.test(n.attrs.color ?? "")) st.push(`color:${n.attrs.color}`);
    }
    if (n.name === "big") st.push("font-size:larger");
    if (n.name === "center") st.push("text-align:center");
    return st.length ? ` style="${st.join(";")}"` : "";
  };

  const convert = (n: XNode | string, file: string): string => {
    if (typeof n === "string") return text(n);
    const name = n.name;
    const inner = () => n.children.map((c) => convert(c, file)).join("");
    if (SKIP.has(name)) return "";
    if (name.includes(":")) return inner();
    switch (name) {
      case "br":
        return "<br/>";
      case "hr":
        return "<hr/>";
      case "img": {
        const index = Number(n.attrs.recindex ?? n.attrs.hirecindex ?? n.attrs.lorecindex);
        const path = Number.isInteger(index) ? image(index) : null;
        if (!path) return "";
        const dim = (a: string) => (/^\d{1,5}$/.test(n.attrs[a] ?? "") ? ` ${a}="${n.attrs[a]}"` : "");
        return `<img src="../${path}" alt="${escapeHtml(n.attrs.alt ?? "")}"${dim("width")}${dim("height")}/>`;
      }
      case "a": {
        const id = takeId(n.attrs.id ?? n.attrs.name, file);
        const fp = /^\s*0*(\d+)\s*$/.exec(n.attrs.filepos ?? "");
        const h = n.attrs.href ?? "";
        const href = fp ? `\u0001filepos${fp[1]}\u0001` : h.startsWith("#") ? `\u0001${h.slice(1).replace(/[^\w.-]/g, "_")}\u0001` : /^(https?:|mailto:)/i.test(h) ? escapeHtml(h) : "";
        if (!href) return id ? `<a${id}></a>${inner()}` : inner();
        return `<a${id} href="${href}">${inner()}</a>`;
      }
      case "center":
        return `<div${takeId(n.attrs.id, file)}${styleOf(n, true)}>${inner()}</div>`;
      case "ol":
      case "ul": {
        const start = /^\d{1,6}$/.test(n.attrs.start ?? "") ? ` start="${n.attrs.start}"` : "";
        const type = /^[1aAiI]$/.test(n.attrs.type ?? "") && name === "ol" ? ` type="${n.attrs.type}"` : "";
        return `<${name}${takeId(n.attrs.id, file)}${start}${type}>${inner()}</${name}>`;
      }
      case "td":
      case "th": {
        const span = (a: string) => (/^\d{1,3}$/.test(n.attrs[a] ?? "") && Number(n.attrs[a]) > 1 ? ` ${a}="${n.attrs[a]}"` : "");
        return `<${name}${span("colspan")}${span("rowspan")}${styleOf(n, true)}>${inner()}</${name}>`;
      }
    }
    if (KEEP_BLOCK.has(name)) {
      // A paragraph holding blocks becomes a division, which may hold both.
      const tag = name === "p" && hasBlock(n) ? "div" : name;
      return `<${tag}${takeId(n.attrs.id, file)}${styleOf(n, true)}>${inner()}</${tag}>`;
    }
    const tag = INLINE[name];
    if (tag) {
      if (hasBlock(n)) {
        const weight = name === "b" || name === "strong" ? "font-weight:bold" : name === "i" || name === "em" ? "font-style:italic" : "";
        const st = styleOf(n, true).replace(/^ style="|"$/g, "");
        const all = [st, weight].filter(Boolean).join(";");
        return `<div${all ? ` style="${all}"` : ""}>${inner()}</div>`;
      }
      const st = styleOf(n, false);
      return tag === "span" && !st ? inner() : `<${tag}${st}>${inner()}</${tag}>`;
    }
    return inner();
  };

  const firstTitle = (root: XNode): string => {
    let heading = "";
    let block = "";
    const walk = (n: XNode) => {
      for (const c of n.children) {
        if (heading || !el(c)) continue;
        if (/^h[1-4]$/.test(c.name)) heading = clean(plainText(c));
        else if (!block && (c.name === "p" || c.name === "div" || c.name === "center") && !c.children.some((k) => el(k) && BLOCK.has(k.name))) block = clean(plainText(c));
        else walk(c);
      }
    };
    walk(root);
    return heading || (block.length <= 80 ? block : "");
  };

  // Empty pages (only anchors or space) join the page after them, so their anchors survive.
  const trees: { tree: XNode; file: string }[] = [];
  let carry = "";
  chunks.forEach((chunk, i) => {
    const src = carry + chunk;
    const tree = parseXml(closeParagraphs(src), true);
    const empty = !clean(textOf(tree)) && !/<img\b/i.test(src);
    if (empty && i < chunks.length - 1) {
      carry = src;
      return;
    }
    carry = "";
    if (empty && trees.length) {
      trees[trees.length - 1]!.tree.children.push(...tree.children);
      return;
    }
    trees.push({ tree, file: `text/ch${trees.length + 1}.xhtml` });
  });
  const chapters: MobiChapter[] = trees.map(({ tree, file }) => ({ file, title: firstTitle(tree), body: tree.children.map((c) => convert(c, file)).join(""), words: clean(plainText(tree)).split(" ").filter(Boolean).length }));
  // Links found their targets only now that every page has its file.
  for (const ch of chapters)
    ch.body = ch.body.replace(/<a((?: id="[^"]*")?) href="\u0001([^\u0001]*)\u0001">/g, (_, id: string, target: string) => {
      const file = idFile.get(target);
      if (!file) return `<a${id}>`;
      return `<a${id} href="${file === ch.file ? "" : file.slice(5)}#${encodeURIComponent(target)}">`;
    });

  // The book's own contents page (the guide's "toc") gives the outline; otherwise chapter titles do.
  let toc: EpubTocEntry[] = [];
  const tocFile = tocPos !== null ? idFile.get(`filepos${tocPos}`) : undefined;
  const tocTree = tocFile ? trees.find((t) => t.file === tocFile)?.tree : undefined;
  if (tocTree) {
    const walk = (n: XNode) => {
      for (const c of n.children) {
        if (!el(c)) continue;
        const fp = c.name === "a" ? /^\s*0*(\d+)\s*$/.exec(c.attrs.filepos ?? "") : null;
        const file = fp ? idFile.get(`filepos${fp[1]}`) : undefined;
        const label = clean(textOf(c));
        if (file && file !== tocFile && label) toc.push({ file, id: `filepos${fp![1]}`, title: label, level: 1 });
        else walk(c);
      }
    };
    walk(tocTree);
  }
  if (toc.length < 2) toc = chapters.filter((c) => c.title).map((c) => ({ file: c.file, id: "", title: c.title, level: 1 }));

  // A first page that only shows the cover image already is the cover page.
  const first = chapters[0];
  const coverPage = !!cover && !(first && !first.words && (first.body.match(/<img\b/g) ?? []).length === 1 && first.body.includes(`src="../${cover}"`));
  const isbn = (ex(104)[0] ?? "").replace(/[^\dX]/gi, "");
  return {
    title,
    authors,
    language,
    publisher: ex(101)[0] ?? "",
    description,
    date: (/^\d{4}(-\d{2}(-\d{2})?)?/.exec(ex(106)[0] ?? "") ?? [""])[0],
    isbn: isbn.length === 10 || isbn.length === 13 ? isbn : "",
    subjects: ex(105),
    chapters,
    toc,
    images,
    cover,
    coverPage,
    combined: raw.combined,
    compression: raw.compression,
    uid: `urn:uuid:${uuidFrom(`${title}|${authors.join(",")}|${raw.text.length}`)}`,
  };
}

export const mobiStats = (book: MobiBook) => ({ chapters: book.chapters.length, images: book.images.length, words: book.chapters.reduce((n, c) => n + c.words, 0) });

const CSS =
  "body{margin:0 5%;line-height:1.45;font-family:serif}p{margin:0;text-indent:1.5em;text-align:justify}h1,h2,h3,h4,h5,h6{line-height:1.25;text-indent:0}blockquote{margin:1em 5%}img{max-width:100%;height:auto}.cover{text-align:center;margin:0}.cover img{max-height:100vh}table{border-collapse:collapse;margin:1em auto}td,th{padding:.2em .4em;vertical-align:top}\n";

export function mobiToEpub(book: MobiBook, o: { labels?: { contents: string; cover: string }; modified?: Date } = {}): Uint8Array {
  return packageEpub({
    title: book.title,
    authors: book.authors,
    language: book.language,
    uid: book.uid,
    publisher: book.publisher,
    description: book.description,
    date: book.date,
    subjects: book.subjects,
    isbn: book.isbn,
    chapters: book.chapters,
    toc: book.toc,
    images: book.images,
    cover: book.cover ?? undefined,
    coverPage: book.coverPage,
    css: CSS,
    labels: o.labels ?? { contents: "Contents", cover: "Cover" },
    modified: o.modified,
  });
}
