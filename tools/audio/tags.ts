/**
 * Read and write audio tags without touching the audio itself: ID3v2 in MP3,
 * Vorbis comments and pictures in FLAC, and LIST/INFO in WAV. Pure functions.
 */
import { ToolError } from "@/lib/validation/errors";

export type TagKind = "mp3" | "flac" | "wav";
export const TAG_FIELDS = ["title", "artist", "album", "year", "track", "genre", "comment"] as const;
export type TagField = (typeof TAG_FIELDS)[number];
export type TagValues = Record<TagField, string>;
export interface Cover {
  mime: string;
  data: Uint8Array;
}
export interface Tags {
  values: TagValues;
  cover: Cover | null;
  /** What was found, e.g. "ID3v2.3", "ID3v1", "Vorbis comment", "LIST/INFO". */
  found: string[];
}

export const emptyValues = (): TagValues => ({ title: "", artist: "", album: "", year: "", track: "", genre: "", comment: "" });

const latin1 = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join("");
const utf8 = new TextDecoder("utf-8");
const utf8Strict = new TextDecoder("utf-8", { fatal: true });
const encoder = new TextEncoder();
const isLatin1 = (s: string) => /^[\u0000-\u00ff]*$/.test(s);

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
const be32 = (n: number) => Uint8Array.of(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const le32 = (n: number) => Uint8Array.of(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24);
const syncsafe = (n: number) => Uint8Array.of((n >>> 21) & 127, (n >>> 14) & 127, (n >>> 7) & 127, n & 127);
const readBe32 = (b: Uint8Array, o: number) => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
const readLe32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;
const readSyncsafe = (b: Uint8Array, o: number) => (b[o]! << 21) | (b[o + 1]! << 14) | (b[o + 2]! << 7) | b[o + 3]!;

/* ---------------- ID3v2 (MP3) ---------------- */

const ID3_IDS: Record<TagField, [string, string, string]> = {
  // [v2.2, v2.3, v2.4]
  title: ["TT2", "TIT2", "TIT2"],
  artist: ["TP1", "TPE1", "TPE1"],
  album: ["TAL", "TALB", "TALB"],
  year: ["TYE", "TYER", "TDRC"],
  track: ["TRK", "TRCK", "TRCK"],
  genre: ["TCO", "TCON", "TCON"],
  comment: ["COM", "COMM", "COMM"],
};

function decodeText(enc: number, b: Uint8Array): string {
  let s: string;
  if (enc === 0) s = latin1(b);
  else if (enc === 3) s = utf8.decode(b);
  else {
    let le = enc === 1;
    let start = 0;
    if (b[0] === 0xff && b[1] === 0xfe) [le, start] = [true, 2];
    else if (b[0] === 0xfe && b[1] === 0xff) [le, start] = [false, 2];
    else if (enc === 2) le = false;
    s = new TextDecoder(le ? "utf-16le" : "utf-16be").decode(b.subarray(start, start + ((b.length - start) & ~1)));
  }
  return s.replace(/\u0000+$/, "");
}

/** Index after the terminator of an encoded string starting at `o`. */
function skipString(enc: number, b: Uint8Array, o: number): [number, number] {
  if (enc === 0 || enc === 3) {
    let i = o;
    while (i < b.length && b[i] !== 0) i++;
    return [i, Math.min(b.length, i + 1)];
  }
  let i = o;
  while (i + 1 < b.length && (b[i] !== 0 || b[i + 1] !== 0)) i += 2;
  return [i, Math.min(b.length, i + 2)];
}

/** ID3v1 genre numbers that tags still carry as "(13)" or "13". */
const V1_GENRES = "Blues,Classic Rock,Country,Dance,Disco,Funk,Grunge,Hip-Hop,Jazz,Metal,New Age,Oldies,Other,Pop,R&B,Rap,Reggae,Rock,Techno,Industrial,Alternative,Ska,Death Metal,Pranks,Soundtrack,Euro-Techno,Ambient,Trip-Hop,Vocal,Jazz+Funk,Fusion,Trance,Classical,Instrumental,Acid,House,Game,Sound Clip,Gospel,Noise,AlternRock,Bass,Soul,Punk,Space,Meditative,Instrumental Pop,Instrumental Rock,Ethnic,Gothic,Darkwave,Techno-Industrial,Electronic,Pop-Folk,Eurodance,Dream,Southern Rock,Comedy,Cult,Gangsta,Top 40,Christian Rap,Pop/Funk,Jungle,Native American,Cabaret,New Wave,Psychadelic,Rave,Showtunes,Trailer,Lo-Fi,Tribal,Acid Punk,Acid Jazz,Polka,Retro,Musical,Rock & Roll,Hard Rock".split(",");
const genreName = (g: string) => {
  const m = /^\((\d+)\)(.*)$/.exec(g) ?? /^(\d+)()$/.exec(g);
  return m ? m[2] || V1_GENRES[Number(m[1])] || g : g;
};

interface Id3Frame {
  id: string;
  flags: [number, number];
  body: Uint8Array;
}
interface Id3Tag {
  version: number;
  frames: Id3Frame[];
  size: number;
  /** Frames can be copied as they are when rewriting in the same version. */
  copyable: boolean;
}

function parseId3(b: Uint8Array): Id3Tag | null {
  if (b.length < 10 || latin1(b.subarray(0, 3)) !== "ID3") return null;
  const version = b[3]!;
  const flags = b[5]!;
  const size = 10 + readSyncsafe(b, 6) + (flags & 0x10 ? 10 : 0);
  if (version < 2 || version > 4) return { version, frames: [], size, copyable: false };
  let body = b.subarray(10, Math.min(b.length, 10 + readSyncsafe(b, 6)));
  const unsync = !!(flags & 0x80);
  if (unsync && version < 4) {
    const out: number[] = [];
    for (let i = 0; i < body.length; i++) {
      out.push(body[i]!);
      if (body[i] === 0xff && body[i + 1] === 0) i++;
    }
    body = Uint8Array.from(out);
  }
  let o = 0;
  if (flags & 0x40 && version === 3) o = 4 + readBe32(body, 0);
  else if (flags & 0x40 && version === 4) o = readSyncsafe(body, 0);
  const frames: Id3Frame[] = [];
  const idLen = version === 2 ? 3 : 4;
  const head = version === 2 ? 6 : 10;
  while (o + head <= body.length && body[o] !== 0) {
    const id = latin1(body.subarray(o, o + idLen));
    if (!/^[A-Z0-9]+$/.test(id)) break;
    const len = version === 2 ? (body[o + 3]! << 16) | (body[o + 4]! << 8) | body[o + 5]! : version === 4 ? readSyncsafe(body, o + 4) : readBe32(body, o + 4);
    const fl: [number, number] = version === 2 ? [0, 0] : [body[o + 8]!, body[o + 9]!];
    if (o + head + len > body.length) break;
    let fb = body.subarray(o + head, o + head + len);
    if (version === 4 && fl[1] & 0x02) {
      const out: number[] = [];
      for (let i = 0; i < fb.length; i++) {
        out.push(fb[i]!);
        if (fb[i] === 0xff && fb[i + 1] === 0) i++;
      }
      fb = Uint8Array.from(out);
    }
    frames.push({ id, flags: fl, body: fb });
    o += head + len;
  }
  return { version, frames, size, copyable: !unsync };
}

function readId3(tag: Id3Tag, values: TagValues): Cover | null {
  const vi = tag.version === 2 ? 0 : tag.version === 3 ? 1 : 2;
  let cover: Cover | null = null;
  for (const f of tag.frames) {
    // Compressed or encrypted frames are left alone.
    if (tag.version > 2 && (f.flags[1] & (tag.version === 3 ? 0xc0 : 0x0c)) !== 0) continue;
    const field = TAG_FIELDS.find((k) => ID3_IDS[k][vi] === f.id || (k === "year" && tag.version === 4 && f.id === "TYER"));
    const enc = f.body[0]!;
    if (field === "comment") {
      // encoding, language (3), description, text — the first comment without a description wins.
      const [descEnd, textStart] = skipString(enc, f.body, 4);
      if (!values.comment || descEnd === 4) values.comment = decodeText(enc, f.body.subarray(textStart));
    } else if (field) {
      const text = decodeText(enc, f.body.subarray(1)).split("\u0000")[0]!;
      values[field] = field === "genre" ? genreName(text) : text;
    } else if ((f.id === "APIC" || f.id === "PIC") && !cover) {
      let mime: string;
      let o: number;
      if (f.id === "PIC") {
        const fmt = latin1(f.body.subarray(1, 4)).toUpperCase();
        mime = fmt === "PNG" ? "image/png" : "image/jpeg";
        o = 4;
      } else {
        const end = f.body.indexOf(0, 1);
        mime = latin1(f.body.subarray(1, end)).toLowerCase() || "image/jpeg";
        if (!mime.includes("/")) mime = `image/${mime === "jpg" ? "jpeg" : mime}`;
        o = end + 1;
      }
      const type = f.body[o]!;
      const [, dataStart] = skipString(enc, f.body, o + 1);
      const c = { mime, data: f.body.slice(dataStart) };
      if (type === 3 || !cover) cover = c;
    }
  }
  return cover;
}

function readId3v1(b: Uint8Array, values: TagValues): boolean {
  if (b.length < 128) return false;
  const t = b.subarray(b.length - 128);
  if (latin1(t.subarray(0, 3)) !== "TAG") return false;
  const str = (o: number, n: number) => latin1(t.subarray(o, o + n)).replace(/[\u0000 ]+$/, "");
  values.title ||= str(3, 30);
  values.artist ||= str(33, 30);
  values.album ||= str(63, 30);
  values.year ||= str(93, 4);
  const v11 = t[125] === 0 && t[126] !== 0;
  values.comment ||= str(97, v11 ? 28 : 30);
  if (v11) values.track ||= String(t[126]);
  if (t[127]! < V1_GENRES.length) values.genre ||= V1_GENRES[t[127]!]!;
  return true;
}

function textFrame(version: 3 | 4, id: string, text: string): Uint8Array {
  if (version === 4) return concat([Uint8Array.of(3), encoder.encode(text)]);
  if (isLatin1(text)) return concat([Uint8Array.of(0), Uint8Array.from(text, (c) => c.charCodeAt(0))]);
  return concat([Uint8Array.of(1), utf16le(text)]);
}
function utf16le(text: string): Uint8Array {
  const out = new Uint8Array(2 + text.length * 2);
  out.set([0xff, 0xfe]);
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    out[2 + i * 2] = c & 255;
    out[3 + i * 2] = c >> 8;
  }
  return out;
}
function commentFrame(version: 3 | 4, text: string): Uint8Array {
  const lang = Uint8Array.from("eng", (c) => c.charCodeAt(0));
  if (version === 4) return concat([Uint8Array.of(3), lang, Uint8Array.of(0), encoder.encode(text)]);
  if (isLatin1(text)) return concat([Uint8Array.of(0), lang, Uint8Array.of(0), Uint8Array.from(text, (c) => c.charCodeAt(0))]);
  return concat([Uint8Array.of(1), lang, utf16le(""), Uint8Array.of(0, 0), utf16le(text)]);
}
function pictureFrame(cover: Cover): Uint8Array {
  return concat([Uint8Array.of(0), Uint8Array.from(cover.mime, (c) => c.charCodeAt(0)), Uint8Array.of(0, 3, 0), cover.data]);
}

function writeMp3(b: Uint8Array, values: TagValues, cover: Cover | null): Uint8Array {
  const old = parseId3(b);
  let audio = b.subarray(old ? Math.min(b.length, old.size) : 0);
  // An ID3v1 tag at the end would hold stale, truncated copies: it is removed.
  if (audio.length >= 128 && latin1(audio.subarray(audio.length - 128, audio.length - 125)) === "TAG") audio = audio.subarray(0, audio.length - 128);
  const version: 3 | 4 = old?.version === 4 ? 4 : 3;
  const vi = version === 3 ? 1 : 2;
  const ours = new Set<string>([...TAG_FIELDS.map((k) => ID3_IDS[k][vi]), "APIC", ...(version === 4 ? ["TYER"] : ["TDRC"])]);
  const frames: Uint8Array[] = [];
  const frame = (id: string, body: Uint8Array, flags = Uint8Array.of(0, 0)) => frames.push(concat([Uint8Array.from(id, (c) => c.charCodeAt(0)), version === 4 ? syncsafe(body.length) : be32(body.length), flags, body]));
  for (const k of TAG_FIELDS) {
    const v = values[k].trim();
    if (v) frame(ID3_IDS[k][vi], k === "comment" ? commentFrame(version, v) : textFrame(version, ID3_IDS[k][vi], v));
  }
  if (cover) frame("APIC", pictureFrame(cover));
  // Keep every other frame (lyrics, other pictures, chapters…) when it can be copied safely:
  // same version and no unsynchronisation. ID3v2.2 tags are rare; their other frames are not kept.
  for (const f of old?.frames ?? []) {
    if (ours.has(f.id) && !(f.id === "APIC" && f.body.length && pictureType(f) !== 3)) continue;
    if (old!.copyable && old!.version === version) frame(f.id, f.body, Uint8Array.of(f.flags[0], version === 4 ? f.flags[1] & ~0x03 : f.flags[1]));
  }
  const body = concat(frames);
  const header = concat([Uint8Array.from("ID3", (c) => c.charCodeAt(0)), Uint8Array.of(version, 0, 0), syncsafe(body.length)]);
  return frames.length ? concat([header, body, audio]) : audio.slice();
}

function pictureType(f: Id3Frame): number {
  const end = f.body.indexOf(0, 1);
  return f.body[end + 1] ?? 3;
}

/* ---------------- FLAC ---------------- */

const VORBIS: Record<TagField, string> = { title: "TITLE", artist: "ARTIST", album: "ALBUM", year: "DATE", track: "TRACKNUMBER", genre: "GENRE", comment: "COMMENT" };

interface FlacBlock {
  type: number;
  data: Uint8Array;
}
function flacBlocks(b: Uint8Array): { blocks: FlacBlock[]; audioStart: number } {
  if (latin1(b.subarray(0, 4)) !== "fLaC") throw new ToolError("wrong_format");
  const blocks: FlacBlock[] = [];
  let o = 4;
  for (;;) {
    if (o + 4 > b.length) throw new ToolError("corrupt");
    const last = !!(b[o]! & 0x80);
    const type = b[o]! & 0x7f;
    const len = (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!;
    if (o + 4 + len > b.length) throw new ToolError("corrupt");
    blocks.push({ type, data: b.subarray(o + 4, o + 4 + len) });
    o += 4 + len;
    if (last) return { blocks, audioStart: o };
  }
}

function parseVorbis(d: Uint8Array): { vendor: string; comments: [string, string][] } {
  let o = 0;
  const vlen = readLe32(d, o);
  const vendor = utf8.decode(d.subarray(4, 4 + vlen));
  o = 4 + vlen;
  const n = readLe32(d, o);
  o += 4;
  const comments: [string, string][] = [];
  for (let i = 0; i < n && o + 4 <= d.length; i++) {
    const len = readLe32(d, o);
    const s = utf8.decode(d.subarray(o + 4, o + 4 + len));
    o += 4 + len;
    const eq = s.indexOf("=");
    if (eq > 0) comments.push([s.slice(0, eq), s.slice(eq + 1)]);
  }
  return { vendor, comments };
}

function parsePicture(d: Uint8Array): { type: number; cover: Cover } {
  const type = readBe32(d, 0);
  const ml = readBe32(d, 4);
  const mime = latin1(d.subarray(8, 8 + ml));
  let o = 8 + ml;
  o += 4 + readBe32(d, o) + 16;
  const len = readBe32(d, o);
  return { type, cover: { mime, data: d.slice(o + 4, o + 4 + len) } };
}

function writeFlacPicture(cover: Cover, size: { width: number; height: number }): Uint8Array {
  const mime = Uint8Array.from(cover.mime, (c) => c.charCodeAt(0));
  return concat([be32(3), be32(mime.length), mime, be32(0), be32(size.width), be32(size.height), be32(24), be32(0), be32(cover.data.length), cover.data]);
}

/** Width and height of a PNG or JPEG, or zeros when unknown (allowed by the FLAC format). */
export function imageSize(data: Uint8Array): { width: number; height: number } {
  if (data[0] === 0x89 && data[1] === 0x50) return { width: readBe32(data, 16), height: readBe32(data, 20) };
  if (data[0] === 0xff && data[1] === 0xd8) {
    let o = 2;
    while (o + 9 < data.length) {
      if (data[o] !== 0xff) break;
      const m = data[o + 1]!;
      const len = (data[o + 2]! << 8) | data[o + 3]!;
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { height: (data[o + 5]! << 8) | data[o + 6]!, width: (data[o + 7]! << 8) | data[o + 8]! };
      o += 2 + len;
    }
  }
  return { width: 0, height: 0 };
}

function writeFlac(b: Uint8Array, values: TagValues, cover: Cover | null): Uint8Array {
  const { blocks, audioStart } = flacBlocks(b);
  const keys = new Set(Object.values(VORBIS));
  let vendor = "Tulyra";
  const kept: [string, string][] = [];
  const out: FlacBlock[] = [];
  for (const bl of blocks) {
    if (bl.type === 4) {
      const v = parseVorbis(bl.data);
      vendor = v.vendor;
      // Keep comments we don't edit; "DESCRIPTION" is a common spelling of COMMENT.
      for (const [k, val] of v.comments) if (!keys.has(k.toUpperCase()) && k.toUpperCase() !== "DESCRIPTION" && k.toUpperCase() !== "YEAR") kept.push([k, val]);
    } else if (bl.type === 1) continue;
    else if (bl.type === 6 && parsePicture(bl.data).type === 3) continue;
    else out.push(bl);
  }
  const comments = [...TAG_FIELDS.filter((k) => values[k].trim()).map((k): [string, string] => [VORBIS[k], values[k].trim()]), ...kept];
  const vb = encoder.encode(vendor);
  const vorbis = concat([le32(vb.length), vb, le32(comments.length), ...comments.flatMap(([k, v]) => {
    const s = encoder.encode(`${k}=${v}`);
    return [le32(s.length), s];
  })]);
  // STREAMINFO stays first; the comment and cover follow it.
  out.splice(1, 0, { type: 4, data: vorbis }, ...(cover ? [{ type: 6, data: writeFlacPicture(cover, imageSize(cover.data)) }] : []));
  out.push({ type: 1, data: new Uint8Array(1024) });
  for (const bl of out) if (bl.data.length > 0xffffff) throw new ToolError("output_too_large");
  return concat([
    Uint8Array.from("fLaC", (c) => c.charCodeAt(0)),
    ...out.map((bl, i) => concat([Uint8Array.of((i === out.length - 1 ? 0x80 : 0) | bl.type, bl.data.length >> 16, (bl.data.length >> 8) & 255, bl.data.length & 255), bl.data])),
    b.subarray(audioStart),
  ]);
}

/* ---------------- WAV ---------------- */

const INFO: Record<TagField, string> = { title: "INAM", artist: "IART", album: "IPRD", year: "ICRD", track: "ITRK", genre: "IGNR", comment: "ICMT" };

function riffChunks(b: Uint8Array): { id: string; start: number; data: Uint8Array }[] {
  if (latin1(b.subarray(0, 4)) !== "RIFF" || latin1(b.subarray(8, 12)) !== "WAVE") throw new ToolError("wrong_format");
  const out: { id: string; start: number; data: Uint8Array }[] = [];
  let o = 12;
  while (o + 8 <= b.length) {
    const id = latin1(b.subarray(o, o + 4));
    const len = readLe32(b, o + 4);
    out.push({ id, start: o, data: b.subarray(o + 8, Math.min(b.length, o + 8 + len)) });
    o += 8 + len + (len & 1);
  }
  return out;
}

function infoEntries(list: Uint8Array): [string, Uint8Array][] {
  const out: [string, Uint8Array][] = [];
  let o = 4;
  while (o + 8 <= list.length) {
    const len = readLe32(list, o + 4);
    out.push([latin1(list.subarray(o, o + 4)), list.subarray(o + 8, o + 8 + len)]);
    o += 8 + len + (len & 1);
  }
  return out;
}

const infoText = (b: Uint8Array) => {
  const t = b.subarray(0, b.indexOf(0) < 0 ? b.length : b.indexOf(0));
  try {
    return utf8Strict.decode(t);
  } catch {
    return latin1(t);
  }
};

function writeWav(b: Uint8Array, values: TagValues): Uint8Array {
  const chunks = riffChunks(b);
  const ids = new Set(Object.values(INFO));
  const kept: [string, Uint8Array][] = [];
  const parts: Uint8Array[] = [];
  for (const c of chunks) {
    const raw = b.subarray(c.start, Math.min(b.length, c.start + 8 + c.data.length + (c.data.length & 1)));
    if (c.id === "LIST" && latin1(c.data.subarray(0, 4)) === "INFO") {
      for (const [id, v] of infoEntries(c.data)) if (!ids.has(id)) kept.push([id, v]);
    } else parts.push(raw);
  }
  const entries: [string, Uint8Array][] = [...TAG_FIELDS.filter((k) => values[k].trim()).map((k): [string, Uint8Array] => [INFO[k], concat([encoder.encode(values[k].trim()), Uint8Array.of(0)])]), ...kept];
  if (entries.length) {
    const sub = entries.map(([id, v]) => concat([Uint8Array.from(id, (c) => c.charCodeAt(0)), le32(v.length), v, v.length & 1 ? Uint8Array.of(0) : new Uint8Array(0)]));
    const body = concat([Uint8Array.from("INFO", (c) => c.charCodeAt(0)), ...sub]);
    parts.push(concat([Uint8Array.from("LIST", (c) => c.charCodeAt(0)), le32(body.length), body]));
  }
  const rest = concat(parts);
  return concat([Uint8Array.from("RIFF", (c) => c.charCodeAt(0)), le32(4 + rest.length), Uint8Array.from("WAVE", (c) => c.charCodeAt(0)), rest]);
}

/* ---------------- Public API ---------------- */

export function readTags(kind: TagKind, b: Uint8Array): Tags {
  const values = emptyValues();
  const found: string[] = [];
  let cover: Cover | null = null;
  if (kind === "mp3") {
    const id3 = parseId3(b);
    if (id3) {
      found.push(`ID3v2.${id3.version}`);
      cover = readId3(id3, values);
    }
    if (readId3v1(b, values)) found.push("ID3v1");
  } else if (kind === "flac") {
    for (const bl of flacBlocks(b).blocks) {
      if (bl.type === 4) {
        found.push("Vorbis comment");
        for (const [k, v] of parseVorbis(bl.data).comments) {
          const key = k.toUpperCase();
          const field = TAG_FIELDS.find((f) => VORBIS[f] === key) ?? (key === "DESCRIPTION" ? "comment" : key === "YEAR" ? "year" : undefined);
          if (field && !values[field]) values[field] = v;
        }
      } else if (bl.type === 6) {
        const p = parsePicture(bl.data);
        if (p.type === 3 || !cover) cover = p.cover;
      }
    }
  } else {
    for (const c of riffChunks(b)) {
      if (c.id !== "LIST" || latin1(c.data.subarray(0, 4)) !== "INFO") continue;
      found.push("LIST/INFO");
      for (const [id, v] of infoEntries(c.data)) {
        const field = TAG_FIELDS.find((f) => INFO[f] === id) ?? (id === "IPRT" ? "track" : undefined);
        if (field && !values[field]) values[field] = infoText(v);
      }
    }
  }
  return { values, cover, found };
}

/** The file with new tags. The audio bytes are copied unchanged. WAV has no cover. */
export function writeTags(kind: TagKind, b: Uint8Array, values: TagValues, cover: Cover | null): Uint8Array {
  if (kind === "mp3") return writeMp3(b, values, cover);
  if (kind === "flac") return writeFlac(b, values, cover);
  return writeWav(b, values);
}
