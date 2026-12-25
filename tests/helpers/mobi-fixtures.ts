/**
 * Writes small Mobipocket files for tests: PalmDB records, a MOBI header with EXTH, text records
 * stored, PalmDOC-compressed or HUFF/CDIC-compressed, trailing entries, and image records.
 */

const TEXT_RECORD = 4096;

const be16 = (v: number) => [(v >>> 8) & 0xff, v & 0xff];
const be32 = (v: number) => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];

/** PalmDOC compression: back references of 3–10 bytes up to 2047 back, space + character, raw runs. */
export function palmdocCompress(src: Uint8Array): Uint8Array {
  const out: number[] = [];
  const plain = (c: number) => c === 0 || (c >= 0x09 && c <= 0x7f);
  for (let i = 0; i < src.length; ) {
    let best = 0;
    let dist = 0;
    for (let d = 1; d <= Math.min(2047, i); d++) {
      let l = 0;
      while (l < 10 && i + l < src.length && src[i + l - d] === src[i + l]) l++;
      if (l > best) {
        best = l;
        dist = d;
      }
    }
    if (best >= 3) {
      const v = 0x8000 | (dist << 3) | (best - 3);
      out.push(v >>> 8, v & 0xff);
      i += best;
    } else if (src[i] === 0x20 && i + 1 < src.length && src[i + 1]! >= 0x40 && src[i + 1]! <= 0x7f) {
      out.push(src[i + 1]! ^ 0x80);
      i += 2;
    } else if (plain(src[i]!)) {
      out.push(src[i++]!);
    } else {
      let n = 1;
      while (n < 8 && i + n < src.length && !plain(src[i + n]!)) n++;
      out.push(n, ...src.subarray(i, i + n));
      i += n;
    }
  }
  return Uint8Array.from(out);
}

/**
 * HUFF/CDIC with every code 8 bits long: phrase r is the byte 255 − r. Phrases are the text's words
 * and the spaces between them; with `nested`, the first phrase is stored coded itself.
 */
export function huffCdicCompress(records: Uint8Array[], nested = false): { huff: Uint8Array; cdic: Uint8Array; records: Uint8Array[] } {
  const latin = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join("");
  const phrases: string[] = [];
  const index = new Map<string, number>();
  const tokens = records.map((r) => latin(r).match(/\s+|[^\s]+/g) ?? []);
  for (const t of tokens.flat())
    if (!index.has(t)) {
      index.set(t, phrases.length);
      phrases.push(t);
    }
  if (phrases.length > 255) throw new Error("too many phrases for the test coder");
  // A nested phrase: the concatenation of phrases 1 and 2, stored as their codes.
  const nestedIndex = nested && phrases.length >= 3 ? phrases.length : -1;
  if (nestedIndex >= 0) phrases.push(phrases[1]! + phrases[2]!);
  const code = (r: number) => 255 - r;
  const coded = tokens.map((ts) => {
    const out: number[] = [];
    for (let k = 0; k < ts.length; k++) {
      if (nestedIndex >= 0 && ts[k] === phrases[1] && ts[k + 1] === phrases[2]) {
        out.push(code(nestedIndex));
        k++;
      } else out.push(code(index.get(ts[k]!)!));
    }
    return Uint8Array.from(out);
  });
  // A 24-byte header: magic, its length, the offsets of the two tables, eight unused bytes.
  const huff = [..."HUFF"].map((c) => c.charCodeAt(0)).concat(be32(0x18), be32(24), be32(24 + 1024), be32(0), be32(0));
  for (let i = 0; i < 256; i++) huff.push(...be32((255 << 8) | 0x80 | 8));
  for (let i = 0; i < 64; i++) huff.push(...be32(0));
  const entries = phrases.map((p, r) => {
    const raw = r === nestedIndex ? [code(1), code(2)] : Array.from(p, (c) => c.charCodeAt(0));
    return [...be16(raw.length | (r === nestedIndex ? 0 : 0x8000)), ...raw];
  });
  const offsets: number[] = [];
  let at = phrases.length * 2;
  for (const e of entries) {
    offsets.push(at);
    at += e.length;
  }
  const cdic = [..."CDIC"].map((c) => c.charCodeAt(0)).concat(be32(0x10), be32(phrases.length), be32(8), ...offsets.map(be16), ...entries);
  return { huff: Uint8Array.from(huff), cdic: Uint8Array.from(cdic), records: coded };
}

/** Windows-1252 bytes of the characters it has outside Latin-1. */
const CP1252: Record<string, number> = { "€": 0x80, "‚": 0x82, "„": 0x84, "…": 0x85, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "–": 0x96, "—": 0x97, "™": 0x99 };

export interface MobiFixture {
  html: string;
  title?: string;
  encoding?: 65001 | 1252;
  compression?: "none" | "palmdoc" | "huffcdic";
  /** EXTH records: type and value (text, a number written as 4 bytes, or bytes). */
  exth?: [number, string | number | Uint8Array][];
  images?: Uint8Array[];
  /** Trailing entries on text records: bit 0 the multibyte tail, bit 1 an indexing entry. */
  extraFlags?: number;
  encryption?: number;
  version?: number;
  palmType?: "BOOKMOBI" | "TEXtREAd";
  locale?: number;
  nestedPhrase?: boolean;
}

export function makeMobi(o: MobiFixture): Uint8Array {
  const enc = new TextEncoder();
  const encode = (s: string) => (o.encoding === 1252 ? Uint8Array.from(s, (c) => CP1252[c] ?? c.charCodeAt(0) & 0xff) : enc.encode(s));
  const text = encode(o.html);
  const flags = o.extraFlags ?? 0;
  const plainRecords: Uint8Array[] = [];
  for (let at = 0; at < text.length; at += TEXT_RECORD) plainRecords.push(text.subarray(at, at + TEXT_RECORD));
  const compression = o.compression ?? "palmdoc";
  let huff: { huff: Uint8Array; cdic: Uint8Array; records: Uint8Array[] } | null = null;
  let bodies: Uint8Array[];
  if (compression === "huffcdic") {
    huff = huffCdicCompress(plainRecords, o.nestedPhrase);
    bodies = huff.records;
  } else bodies = plainRecords.map((r) => (compression === "palmdoc" ? palmdocCompress(r) : r));
  const textRecords = bodies.map((body, i) => {
    const tail: number[] = [];
    if (flags & 1) {
      // The bytes of a character split by the record boundary, then their count.
      const next = plainRecords[i + 1];
      let k = 0;
      while (next && k < 3 && (next[k]! & 0xc0) === 0x80) k++;
      tail.push(...(next ? next.subarray(0, k) : []), k);
    }
    if (flags & 2) tail.push(0xaa, 0xbb, 0x80 | 3);
    return Uint8Array.from([...body, ...tail]);
  });

  const title = encode(o.title ?? "Test book");
  const exth: number[] = [];
  for (const [type, value] of o.exth ?? []) {
    const data = typeof value === "number" ? be32(value) : Array.from(typeof value === "string" ? encode(value) : value);
    exth.push(...be32(type), ...be32(data.length + 8), ...data);
  }
  const exthBlock = o.exth?.length ? [..."EXTH"].map((c) => c.charCodeAt(0)).concat(be32(12 + exth.length), be32(o.exth.length), exth) : [];
  while (exthBlock.length % 4) exthBlock.push(0);

  const plain = o.palmType === "TEXtREAd";
  const headerLength = 0xe8;
  const huffIndex = 1 + textRecords.length;
  const firstImage = huffIndex + (huff ? 2 : 0);
  const r0: number[] = [...be16(compression === "none" ? 1 : compression === "palmdoc" ? 2 : 17480), 0, 0, ...be32(text.length), ...be16(textRecords.length), ...be16(TEXT_RECORD), ...be16(o.encryption ?? 0), 0, 0];
  if (!plain) {
    const h = new Array<number>(headerLength).fill(0);
    const put = (off: number, bytes: number[]) => bytes.forEach((b, i) => (h[off - 16 + i] = b));
    put(0x10, [..."MOBI"].map((c) => c.charCodeAt(0)));
    put(0x14, be32(headerLength));
    put(0x18, be32(2));
    put(0x1c, be32(o.encoding ?? 65001));
    put(0x20, be32(0x1234));
    put(0x24, be32(o.version ?? 6));
    for (let off = 0x28; off < 0x50; off += 4) put(off, be32(0xffffffff));
    put(0x50, be32(firstImage));
    put(0x54, be32(16 + headerLength + exthBlock.length));
    put(0x58, be32(title.length));
    put(0x5c, be32(o.locale ?? 0x409));
    put(0x68, be32(6));
    put(0x6c, be32(o.images?.length ? firstImage : 0xffffffff));
    put(0x70, be32(huff ? huffIndex : 0));
    put(0x74, be32(huff ? 2 : 0));
    put(0x80, be32(exthBlock.length ? 0x40 : 0));
    put(0xf2, be16(flags));
    put(0xf4, be32(0xffffffff));
    r0.push(...h, ...exthBlock, ...title, 0, 0);
  }
  const records = [Uint8Array.from(r0), ...textRecords, ...(huff ? [huff.huff, huff.cdic] : []), ...(o.images ?? []), Uint8Array.of(0xe9, 0x8e, 0x0d, 0x0a)];

  const name = Uint8Array.from((o.title ?? "Test book").slice(0, 31), (c) => c.charCodeAt(0) & 0x7f);
  const head = new Uint8Array(78 + records.length * 8 + 2);
  head.set(name, 0);
  head.set([..."BOOKMOBI"].map((c) => c.charCodeAt(0)), 60);
  if (plain) head.set([..."TEXtREAd"].map((c) => c.charCodeAt(0)), 60);
  head.set(be16(records.length), 76);
  let at = head.length;
  records.forEach((r, i) => {
    head.set([...be32(at), 0, ...be32(i * 2).slice(1)], 78 + i * 8);
    at += r.length;
  });
  const out = new Uint8Array(at);
  out.set(head, 0);
  let p = head.length;
  for (const r of records) {
    out.set(r, p);
    p += r.length;
  }
  return out;
}

/** A 2×2 PNG (red, green / blue, white), for image records. */
export const TINY_PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAE0lEQVR42mP4z8DAsACIGf4DAQAclwWc+3HWXgAAAABJRU5ErkJggg=="),
  (c) => c.charCodeAt(0),
);

/**
 * Fills in filepos links: [[T:name]] marks a place (and is removed), [[L:name]] becomes its byte
 * offset in the encoded text, ten digits wide as KindleGen writes them.
 */
export function linked(template: string, encoding: 65001 | 1252 = 65001): string {
  const size = (s: string) => (encoding === 1252 ? s.length : new TextEncoder().encode(s).length);
  const parts = template.split(/\[\[(L|T):(\w+)\]\]/);
  const targets = new Map<string, number>();
  let at = 0;
  for (let i = 0; i < parts.length; i += 3) {
    at += size(parts[i]!);
    if (parts[i + 1] === "T") targets.set(parts[i + 2]!, at);
    else if (parts[i + 1] === "L") at += 10;
  }
  let out = "";
  for (let i = 0; i < parts.length; i += 3) {
    out += parts[i]!;
    if (parts[i + 1] === "L") {
      const t = targets.get(parts[i + 2]!);
      if (t === undefined) throw new Error(`no target ${parts[i + 2]}`);
      out += String(t).padStart(10, "0");
    }
  }
  return out;
}
