/**
 * Read and remove image metadata without re-encoding (unit-tested).
 *
 * JPEG, PNG and WebP are walked segment by segment / chunk by chunk; pixels are
 * copied byte for byte. EXIF (TIFF) is parsed with bounds checks on every read,
 * a cap on entries and a guard against IFD loops, since the bytes are untrusted.
 */
import { crc32 } from "@/tools/archive/zip-reader";

export type MetaFormat = "jpeg" | "png" | "webp";
export type TagGroup = "image" | "camera" | "exposure" | "date" | "gps" | "misc";

export interface MetaTag {
  ifd: "ifd0" | "exif" | "gps" | "ifd1";
  tag: number;
  name: string;
  group: TagGroup;
  /** Display value: numbers, text or a short description. */
  value: string;
}

export interface Gps {
  latitude: number;
  longitude: number;
  altitude: number | null;
}

/** Kinds of metadata found, as the remover reports them. */
export type MetaBlock = "exif" | "gps" | "xmp" | "iptc" | "comment" | "thumbnail" | "icc" | "text" | "time";

export interface ImageMetadata {
  format: MetaFormat;
  tags: MetaTag[];
  gps: Gps | null;
  /** EXIF orientation, 1 when absent. */
  orientation: number;
  blocks: MetaBlock[];
  comments: string[];
}

/* ---------------------------------- TIFF ---------------------------------- */

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };
const MAX_ENTRIES = 1000;
const MAX_VALUES = 256;

const TAGS: Record<string, [string, TagGroup]> = {
  "ifd0:0x100": ["ImageWidth", "image"],
  "ifd0:0x101": ["ImageHeight", "image"],
  "ifd0:0x10e": ["ImageDescription", "misc"],
  "ifd0:0x10f": ["Make", "camera"],
  "ifd0:0x110": ["Model", "camera"],
  "ifd0:0x112": ["Orientation", "image"],
  "ifd0:0x11a": ["XResolution", "image"],
  "ifd0:0x11b": ["YResolution", "image"],
  "ifd0:0x128": ["ResolutionUnit", "image"],
  "ifd0:0x131": ["Software", "camera"],
  "ifd0:0x132": ["DateTime", "date"],
  "ifd0:0x13b": ["Artist", "misc"],
  "ifd0:0x213": ["YCbCrPositioning", "image"],
  "ifd0:0x8298": ["Copyright", "misc"],
  "exif:0x829a": ["ExposureTime", "exposure"],
  "exif:0x829d": ["FNumber", "exposure"],
  "exif:0x8822": ["ExposureProgram", "exposure"],
  "exif:0x8827": ["ISO", "exposure"],
  "exif:0x9000": ["ExifVersion", "misc"],
  "exif:0x9003": ["DateTimeOriginal", "date"],
  "exif:0x9004": ["DateTimeDigitized", "date"],
  "exif:0x9010": ["OffsetTime", "date"],
  "exif:0x9011": ["OffsetTimeOriginal", "date"],
  "exif:0x9012": ["OffsetTimeDigitized", "date"],
  "exif:0x9201": ["ShutterSpeedValue", "exposure"],
  "exif:0x9202": ["ApertureValue", "exposure"],
  "exif:0x9203": ["BrightnessValue", "exposure"],
  "exif:0x9204": ["ExposureBiasValue", "exposure"],
  "exif:0x9205": ["MaxApertureValue", "exposure"],
  "exif:0x9207": ["MeteringMode", "exposure"],
  "exif:0x9208": ["LightSource", "exposure"],
  "exif:0x9209": ["Flash", "exposure"],
  "exif:0x920a": ["FocalLength", "exposure"],
  "exif:0x927c": ["MakerNote", "camera"],
  "exif:0x9286": ["UserComment", "misc"],
  "exif:0x9290": ["SubSecTime", "date"],
  "exif:0x9291": ["SubSecTimeOriginal", "date"],
  "exif:0x9292": ["SubSecTimeDigitized", "date"],
  "exif:0xa001": ["ColorSpace", "image"],
  "exif:0xa002": ["PixelXDimension", "image"],
  "exif:0xa003": ["PixelYDimension", "image"],
  "exif:0xa402": ["ExposureMode", "exposure"],
  "exif:0xa403": ["WhiteBalance", "exposure"],
  "exif:0xa404": ["DigitalZoomRatio", "exposure"],
  "exif:0xa405": ["FocalLengthIn35mmFilm", "exposure"],
  "exif:0xa406": ["SceneCaptureType", "exposure"],
  "exif:0xa420": ["ImageUniqueID", "camera"],
  "exif:0xa430": ["CameraOwnerName", "camera"],
  "exif:0xa431": ["BodySerialNumber", "camera"],
  "exif:0xa432": ["LensSpecification", "camera"],
  "exif:0xa433": ["LensMake", "camera"],
  "exif:0xa434": ["LensModel", "camera"],
  "exif:0xa435": ["LensSerialNumber", "camera"],
  "gps:0x0": ["GPSVersionID", "gps"],
  "gps:0x1": ["GPSLatitudeRef", "gps"],
  "gps:0x2": ["GPSLatitude", "gps"],
  "gps:0x3": ["GPSLongitudeRef", "gps"],
  "gps:0x4": ["GPSLongitude", "gps"],
  "gps:0x5": ["GPSAltitudeRef", "gps"],
  "gps:0x6": ["GPSAltitude", "gps"],
  "gps:0x7": ["GPSTimeStamp", "gps"],
  "gps:0xc": ["GPSSpeedRef", "gps"],
  "gps:0xd": ["GPSSpeed", "gps"],
  "gps:0x10": ["GPSImgDirectionRef", "gps"],
  "gps:0x11": ["GPSImgDirection", "gps"],
  "gps:0x12": ["GPSMapDatum", "gps"],
  "gps:0x1d": ["GPSDateStamp", "gps"],
};

/** Tags that point to other IFDs rather than holding a value. */
const POINTERS: Record<number, "exif" | "gps" | null> = { 0x8769: "exif", 0x8825: "gps", 0xa005: null };

type Raw = number[] | string | Uint8Array;

class Tiff {
  private v: DataView;
  readonly le: boolean;
  constructor(private b: Uint8Array) {
    this.v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const order = String.fromCharCode(b[0] ?? 0, b[1] ?? 0);
    if (order !== "II" && order !== "MM") throw new Error("tiff");
    this.le = order === "II";
    if (this.u16(2) !== 42) throw new Error("tiff");
  }
  get length() {
    return this.b.length;
  }
  u16(o: number) {
    if (o < 0 || o + 2 > this.b.length) throw new Error("bounds");
    return this.v.getUint16(o, this.le);
  }
  u32(o: number) {
    if (o < 0 || o + 4 > this.b.length) throw new Error("bounds");
    return this.v.getUint32(o, this.le);
  }
  value(type: number, count: number, at: number): Raw {
    const size = TYPE_SIZE[type] ?? 1;
    const n = Math.min(count, type === 2 || type === 7 ? 2048 : MAX_VALUES);
    if (at < 0 || at + size * n > this.b.length) throw new Error("bounds");
    if (type === 2) return new TextDecoder().decode(this.b.subarray(at, at + n)).replace(/\0[\s\S]*$/, "").trim();
    if (type === 7 || type === 1 || type === 6) return this.b.slice(at, at + n);
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      const o = at + i * size;
      if (type === 3) out.push(this.u16(o));
      else if (type === 8) out.push(this.v.getInt16(o, this.le));
      else if (type === 4) out.push(this.u32(o));
      else if (type === 9) out.push(this.v.getInt32(o, this.le));
      else if (type === 5) out.push(this.u32(o) / (this.u32(o + 4) || 1));
      else if (type === 10) out.push(this.v.getInt32(o, this.le) / (this.v.getInt32(o + 4, this.le) || 1));
      else if (type === 11) out.push(this.v.getFloat32(o, this.le));
      else if (type === 12) out.push(this.v.getFloat64(o, this.le));
    }
    return out;
  }
  /** Rational parts, for showing 1/125 s rather than 0.008. */
  rational(at: number): [number, number] {
    return [this.u32(at), this.u32(at + 4)];
  }
}

interface Entry {
  ifd: MetaTag["ifd"];
  tag: number;
  type: number;
  raw: Raw;
  /** Offset of the value (for rationals). */
  at: number;
}

function readIfds(tiff: Tiff): Entry[] {
  const out: Entry[] = [];
  const seen = new Set<number>();
  const walk = (offset: number, ifd: MetaTag["ifd"]) => {
    if (!offset || seen.has(offset) || seen.size > 16) return 0;
    seen.add(offset);
    const count = tiff.u16(offset);
    if (count > MAX_ENTRIES) throw new Error("entries");
    for (let i = 0; i < count; i++) {
      const e = offset + 2 + i * 12;
      const tag = tiff.u16(e);
      const type = tiff.u16(e + 2);
      const n = tiff.u32(e + 4);
      if (!TYPE_SIZE[type]) continue;
      const at = TYPE_SIZE[type]! * n <= 4 ? e + 8 : tiff.u32(e + 8);
      if (ifd !== "gps" && tag in POINTERS) {
        const target = POINTERS[tag];
        try {
          if (target) walk(tiff.u32(e + 8), target);
        } catch {
          /* a broken sub-IFD doesn't hide the rest */
        }
        continue;
      }
      try {
        out.push({ ifd, tag, type, raw: tiff.value(type, n, at), at });
      } catch {
        /* skip values that point outside the data */
      }
    }
    return tiff.u32(offset + 2 + count * 12);
  };
  const next = walk(tiff.u32(4), "ifd0");
  try {
    if (next) walk(next, "ifd1");
  } catch {
    /* thumbnail IFD optional */
  }
  return out;
}

const fmt = (n: number) => String(Math.round(n * 10000) / 10000);

function describe(e: Entry, tiff: Tiff): string {
  const { raw, type } = e;
  if (typeof raw === "string") return raw;
  if (raw instanceof Uint8Array) {
    if ((e.tag === 0x9000 || e.tag === 0xa000) && raw.length === 4) return String.fromCharCode(...raw);
    if (e.tag === 0x9286) {
      const text = new TextDecoder(String.fromCharCode(...raw.subarray(0, 8)).startsWith("UNICODE") ? "utf-16" : "utf-8").decode(raw.subarray(8));
      return text.replace(/\0+$/, "").trim();
    }
    if (e.ifd === "gps" && e.tag === 0) return Array.from(raw).join(".");
    return `${raw.length} B`;
  }
  const nums = raw;
  if (type === 5 && nums.length === 1) {
    const [num, den] = tiff.rational(e.at);
    if (e.tag === 0x829a && num && den) return num === 1 || den % num !== 0 ? `${num}/${den} s` : `1/${den / num} s`;
    if (e.tag === 0x829d) return `f/${fmt(nums[0]!)}`;
    if (e.tag === 0x920a) return `${fmt(nums[0]!)} mm`;
  }
  if (e.tag === 0xa405 && e.ifd === "exif") return `${nums[0]} mm`;
  return nums.map(fmt).join(", ");
}

function dms(values: Raw | undefined, ref: Raw | undefined, negative: string): number | null {
  if (!Array.isArray(values) || values.length < 3 || values.some((v) => !Number.isFinite(v))) return null;
  const deg = values[0]! + values[1]! / 60 + values[2]! / 3600;
  return typeof ref === "string" && ref.toUpperCase().startsWith(negative) ? -deg : deg;
}

/** Parse EXIF (a TIFF structure). Returns null when it isn't valid TIFF. */
export function parseExif(bytes: Uint8Array): Pick<ImageMetadata, "tags" | "gps" | "orientation"> & { thumbnail: boolean } {
  let tiff: Tiff;
  try {
    tiff = new Tiff(bytes);
  } catch {
    return { tags: [], gps: null, orientation: 1, thumbnail: false };
  }
  let entries: Entry[] = [];
  try {
    entries = readIfds(tiff);
  } catch {
    /* keep what was read */
  }
  const find = (ifd: string, tag: number) => entries.find((e) => e.ifd === ifd && e.tag === tag)?.raw;
  const lat = dms(find("gps", 2), find("gps", 1), "S");
  const lon = dms(find("gps", 4), find("gps", 3), "W");
  const altRaw = find("gps", 6);
  const altRef = find("gps", 5);
  const below = altRef instanceof Uint8Array ? altRef[0] === 1 : Array.isArray(altRef) && altRef[0] === 1;
  const alt = Array.isArray(altRaw) && Number.isFinite(altRaw[0]) ? (below ? -altRaw[0]! : altRaw[0]!) : null;
  const o = find("ifd0", 0x112);
  const orientation = Array.isArray(o) && o[0]! >= 1 && o[0]! <= 8 ? o[0]! : 1;
  const thumbnail = entries.some((e) => e.ifd === "ifd1" && (e.tag === 0x201 || e.tag === 0x111));
  const tags: MetaTag[] = entries
    .filter((e) => e.ifd !== "ifd1")
    .map((e) => {
      const known = TAGS[`${e.ifd}:0x${e.tag.toString(16)}`];
      return { ifd: e.ifd, tag: e.tag, name: known?.[0] ?? `Tag 0x${e.tag.toString(16).padStart(4, "0")}`, group: known?.[1] ?? (e.ifd === "gps" ? "gps" : "misc"), value: describe(e, tiff) };
    });
  return { tags, gps: lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { latitude: lat, longitude: lon, altitude: alt } : null, orientation, thumbnail };
}

/** A minimal EXIF block holding only the orientation tag (big-endian TIFF). */
export function orientationExif(orientation: number): Uint8Array {
  return Uint8Array.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]);
}

/* ------------------------------ Containers ------------------------------ */

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, Math.min(to, b.length)));
const EXIF_HEADER = "Exif\0\0";
const XMP_HEADER = "http://ns.adobe.com/xap/1.0/\0";
const XMP_EXT_HEADER = "http://ns.adobe.com/xmp/extension/\0";

export function detectMetaFormat(b: Uint8Array): MetaFormat | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (ascii(b, 0, 8) === "\x89PNG\r\n\x1a\n") return "png";
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") return "webp";
  return null;
}

interface Segment {
  marker: number;
  start: number;
  end: number;
  /** Payload (after the length field). */
  data: Uint8Array;
}

/** JPEG segments before the scan, and where the scan starts. */
function jpegSegments(b: Uint8Array): { segments: Segment[]; scan: number } {
  const segments: Segment[] = [];
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) throw new Error("jpeg");
    let marker = b[i + 1]!;
    let p = i + 1;
    while (marker === 0xff && p + 1 < b.length) marker = b[++p]!; // fill bytes
    const start = p - 1;
    if (marker === 0xda || marker === 0xd9) return { segments, scan: start };
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i = p + 1;
      continue;
    }
    const len = (b[p + 1]! << 8) | b[p + 2]!;
    const end = p + 1 + len;
    if (len < 2 || end > b.length) throw new Error("jpeg");
    segments.push({ marker, start, end, data: b.subarray(p + 3, end) });
    i = end;
  }
  throw new Error("jpeg");
}

function classifyJpeg(s: Segment): MetaBlock | null {
  const m = s.marker;
  if (m === 0xe1) {
    if (ascii(s.data, 0, 6) === EXIF_HEADER) return "exif";
    if (ascii(s.data, 0, XMP_HEADER.length) === XMP_HEADER || ascii(s.data, 0, XMP_EXT_HEADER.length) === XMP_EXT_HEADER) return "xmp";
    return "exif";
  }
  if (m === 0xe2) return ascii(s.data, 0, 12) === "ICC_PROFILE\0" ? "icc" : "text";
  if (m === 0xed) return "iptc";
  if (m === 0xfe) return "comment";
  // APP0 (JFIF) and APP14 (Adobe: colour transform) are needed to decode the image.
  if (m >= 0xe3 && m <= 0xef && m !== 0xee) return "text";
  return null;
}

interface Chunk {
  type: string;
  start: number;
  end: number;
  data: Uint8Array;
}

function pngChunks(b: Uint8Array): Chunk[] {
  const out: Chunk[] = [];
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let i = 8;
  while (i + 12 <= b.length) {
    const len = v.getUint32(i);
    const end = i + 12 + len;
    if (end > b.length) throw new Error("png");
    const type = ascii(b, i + 4, i + 8);
    out.push({ type, start: i, end, data: b.subarray(i + 8, i + 8 + len) });
    i = end;
    if (type === "IEND") break;
  }
  if (!out.length || out[0]!.type !== "IHDR") throw new Error("png");
  return out;
}

const PNG_META: Record<string, MetaBlock> = { eXIf: "exif", tEXt: "text", zTXt: "text", iTXt: "text", tIME: "time", iCCP: "icc" };

function webpChunks(b: Uint8Array): Chunk[] {
  const out: Chunk[] = [];
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const riffEnd = Math.min(b.length, 8 + v.getUint32(4, true));
  let i = 12;
  while (i + 8 <= riffEnd) {
    const len = v.getUint32(i + 4, true);
    const end = i + 8 + len + (len & 1);
    if (i + 8 + len > b.length) throw new Error("webp");
    out.push({ type: ascii(b, i, i + 4), start: i, end: Math.min(end, b.length), data: b.subarray(i + 8, i + 8 + len) });
    i = end;
  }
  return out;
}

/** The TIFF inside an EXIF payload that may start with "Exif\0\0". */
const tiffOf = (data: Uint8Array) => (ascii(data, 0, 6) === EXIF_HEADER ? data.subarray(6) : data);

/** Read metadata. Throws on files that aren't JPEG, PNG or WebP, or are cut off. */
export function readMetadata(b: Uint8Array): ImageMetadata {
  const format = detectMetaFormat(b);
  if (!format) throw new Error("format");
  const blocks = new Set<MetaBlock>();
  const comments: string[] = [];
  let exif: ReturnType<typeof parseExif> | null = null;
  const takeExif = (tiff: Uint8Array) => {
    if (exif) return;
    exif = parseExif(tiff);
  };
  if (format === "jpeg") {
    for (const s of jpegSegments(b).segments) {
      const kind = classifyJpeg(s);
      if (!kind) continue;
      blocks.add(kind);
      if (kind === "exif" && ascii(s.data, 0, 6) === EXIF_HEADER) takeExif(s.data.subarray(6));
      if (kind === "comment") comments.push(new TextDecoder().decode(s.data).trim());
    }
  } else if (format === "png") {
    for (const c of pngChunks(b)) {
      const kind = PNG_META[c.type];
      if (!kind) continue;
      blocks.add(kind);
      if (c.type === "eXIf") takeExif(tiffOf(c.data));
      if (c.type === "tEXt") {
        const zero = c.data.indexOf(0);
        if (zero > 0) {
          const key = ascii(c.data, 0, zero);
          if (key === "XML:com.adobe.xmp") blocks.add("xmp");
          else comments.push(`${key}: ${new TextDecoder("latin1").decode(c.data.subarray(zero + 1)).slice(0, 500)}`);
        }
      }
      if (c.type === "iTXt" && ascii(c.data, 0, 17) === "XML:com.adobe.xmp") blocks.add("xmp");
    }
  } else {
    for (const c of webpChunks(b)) {
      if (c.type === "EXIF") {
        blocks.add("exif");
        takeExif(tiffOf(c.data));
      } else if (c.type === "XMP ") blocks.add("xmp");
      else if (c.type === "ICCP") blocks.add("icc");
    }
  }
  const found = exif as ReturnType<typeof parseExif> | null;
  if (found?.gps) blocks.add("gps");
  if (found?.thumbnail) blocks.add("thumbnail");
  return { format, tags: found?.tags ?? [], gps: found?.gps ?? null, orientation: found?.orientation ?? 1, blocks: [...blocks], comments };
}

export interface StripOptions {
  /** Keep a minimal EXIF block with only the orientation, so photos stay upright. */
  keepOrientation: boolean;
  /** Keep the ICC colour profile, so colours don't shift. */
  keepColorProfile: boolean;
}

export interface StripResult {
  bytes: Uint8Array;
  removed: MetaBlock[];
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Remove metadata, copying image data unchanged. Throws on unsupported or damaged files. */
export function stripMetadata(b: Uint8Array, opts: StripOptions): StripResult {
  const before = readMetadata(b);
  const keepO = opts.keepOrientation && before.orientation !== 1 ? before.orientation : 0;
  const parts: Uint8Array[] = [];
  if (before.format === "jpeg") {
    const { segments, scan } = jpegSegments(b);
    parts.push(b.subarray(0, 2));
    let wroteOrientation = !keepO;
    for (const s of segments) {
      const kind = classifyJpeg(s);
      const keep = !kind || (kind === "icc" && opts.keepColorProfile);
      // Put the orientation-only EXIF right after APP0, where EXIF normally sits.
      if (!wroteOrientation && s.marker !== 0xe0) {
        parts.push(jpegExif(keepO));
        wroteOrientation = true;
      }
      if (keep) parts.push(b.subarray(s.start, s.end));
    }
    if (!wroteOrientation) parts.push(jpegExif(keepO));
    parts.push(b.subarray(scan));
  } else if (before.format === "png") {
    const chunks = pngChunks(b);
    parts.push(b.subarray(0, 8));
    for (const c of chunks) {
      const kind = PNG_META[c.type];
      if (kind && !(kind === "icc" && opts.keepColorProfile)) continue;
      parts.push(b.subarray(c.start, c.end));
      if (c.type === "IHDR" && keepO) parts.push(pngChunk("eXIf", orientationExif(keepO)));
    }
  } else {
    const chunks = webpChunks(b);
    const body: Uint8Array[] = [];
    for (const c of chunks) {
      if (c.type === "EXIF" || c.type === "XMP " || (c.type === "ICCP" && !opts.keepColorProfile)) continue;
      if (c.type === "VP8X") {
        const x = b.slice(c.start, c.end);
        // Flags: ICC 0x20, EXIF 0x08, XMP 0x04.
        x[8] = (x[8]! & ~0x0c & ~(opts.keepColorProfile ? 0 : 0x20)) | (keepO ? 0x08 : 0);
        body.push(x);
        continue;
      }
      body.push(b.subarray(c.start, c.end));
    }
    // EXIF goes after the image data in the WebP container layout.
    if (keepO) {
      if (!chunks.some((c) => c.type === "VP8X")) throw new Error("webp");
      const exif = orientationExif(keepO);
      const head = new Uint8Array(8);
      head.set([0x45, 0x58, 0x49, 0x46]);
      new DataView(head.buffer).setUint32(4, exif.length, true);
      body.push(head, exif, ...(exif.length & 1 ? [new Uint8Array(1)] : []));
    }
    const riff = new Uint8Array(12);
    riff.set(b.subarray(0, 12));
    new DataView(riff.buffer).setUint32(4, 4 + body.reduce((n, p) => n + p.length, 0), true);
    parts.push(riff, ...body);
  }
  const bytes = concat(parts);
  const after = readMetadata(bytes);
  const removed = before.blocks.filter((k) => !after.blocks.includes(k) || (k === "exif" && keepO && before.tags.length > 1));
  return { bytes, removed };
}

function jpegExif(orientation: number): Uint8Array {
  const tiff = orientationExif(orientation);
  const len = 2 + 6 + tiff.length;
  return concat([Uint8Array.from([0xff, 0xe1, len >> 8, len & 0xff]), new TextEncoder().encode(EXIF_HEADER), tiff]);
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/* ---------- location-only removal (T396) ---------- */

export interface LocationResult {
  bytes: Uint8Array;
  /** GPS tags removed from EXIF. */
  gpsTags: number;
  /** XMP properties blanked (GPS and, if asked, place names). */
  xmpFields: number;
  /** IPTC place fields blanked. */
  iptcFields: number;
  /** Location left that this tool can't edit (compressed XMP, extended XMP). */
  untouched: string[];
}

/** Removes the GPS IFD from a TIFF/EXIF block in place, keeping its length. Returns the GPS tag count. */
function wipeGps(tiff: Uint8Array): number {
  if (tiff.length < 8) return 0;
  const v = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const le = tiff[0] === 0x49;
  if (!le && tiff[0] !== 0x4d) return 0;
  const u16 = (o: number) => v.getUint16(o, le);
  const u32 = (o: number) => v.getUint32(o, le);
  const ifd0 = u32(4);
  if (ifd0 + 2 > tiff.length) return 0;
  const n = u16(ifd0);
  if (n > MAX_ENTRIES || ifd0 + 2 + 12 * n + 4 > tiff.length) return 0;
  let at = -1;
  for (let i = 0; i < n; i++) if (u16(ifd0 + 2 + 12 * i) === 0x8825) at = i;
  if (at < 0) return 0;
  const gps = u32(ifd0 + 2 + 12 * at + 8);
  let tags = 0;
  if (gps + 2 <= tiff.length) {
    const m = u16(gps);
    if (m <= MAX_ENTRIES && gps + 2 + 12 * m <= tiff.length) {
      tags = m;
      for (let i = 0; i < m; i++) {
        const e = gps + 2 + 12 * i;
        const size = (TYPE_SIZE[u16(e + 2)] ?? 1) * u32(e + 4);
        if (size > 4) {
          const off = u32(e + 8);
          if (off + size <= tiff.length) tiff.fill(0, off, off + size);
        }
      }
      tiff.fill(0, gps, Math.min(tiff.length, gps + 2 + 12 * m + 4));
    }
  }
  // Drop the GPS pointer from IFD0: later entries and the next-IFD offset move up by 12 bytes.
  const base = ifd0 + 2;
  tiff.copyWithin(base + 12 * at, base + 12 * (at + 1), base + 12 * n + 4);
  tiff.fill(0, base + 12 * (n - 1) + 4, base + 12 * n + 4);
  v.setUint16(ifd0, n - 1, le);
  return Math.max(tags, 1);
}

const PLACE_PROPS = ["photoshop:City", "photoshop:State", "photoshop:Country", "Iptc4xmpCore:Location", "Iptc4xmpCore:CountryCode", "Iptc4xmpExt:LocationCreated", "Iptc4xmpExt:LocationShown"];

/** Blanks GPS (and place) properties in an XMP packet with spaces, so its length doesn't change. */
function wipeXmp(bytes: Uint8Array, places: boolean): number {
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  const names = `[\\w-]+:GPS[A-Za-z]+${places ? `|${PLACE_PROPS.map((p) => p.replace(/[.]/g, "\\.")).join("|")}` : ""}`;
  const patterns = [new RegExp(`<(${names})\\b[^>]*?(?:/>|>[\\s\\S]*?</\\1\\s*>)`, "g"), new RegExp(`\\s(?:${names})\\s*=\\s*(?:"[^"]*"|'[^']*')`, "g")];
  let count = 0;
  for (const re of patterns) {
    for (const m of s.matchAll(re)) {
      bytes.fill(0x20, m.index!, m.index! + m[0].length);
      count++;
    }
    // Re-read so a blanked element isn't matched again as an attribute.
    s = s.replace(re, (m) => " ".repeat(m.length));
  }
  return count;
}

/** Blanks IPTC-IIM place datasets (city, sublocation, province, country) in a Photoshop APP13 block. */
function wipeIptc(data: Uint8Array): number {
  const sig = "Photoshop 3.0\0";
  if (ascii(data, 0, sig.length) !== sig) return 0;
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let count = 0;
  let p = sig.length;
  while (p + 12 <= data.length && ascii(data, p, p + 4) === "8BIM") {
    const id = v.getUint16(p + 4);
    let q = p + 6;
    const nameLen = data[q]!;
    q += 1 + nameLen + ((1 + nameLen) & 1);
    if (q + 4 > data.length) break;
    const size = v.getUint32(q);
    q += 4;
    const end = Math.min(data.length, q + size);
    if (id === 0x0404) {
      for (let r = q; r + 5 <= end && data[r] === 0x1c; ) {
        const rec = data[r + 1]!,
          ds = data[r + 2]!;
        const len = v.getUint16(r + 3);
        if (len & 0x8000) break; // extended length: not used for these fields
        if (rec === 2 && [90, 92, 95, 100, 101].includes(ds) && len > 0) {
          data.fill(0x20, r + 5, Math.min(end, r + 5 + len));
          count++;
        }
        r += 5 + len;
      }
    }
    p = q + size + (size & 1);
  }
  return count;
}

/**
 * Removes location from a JPEG, PNG or WebP: the EXIF GPS block, GPS properties in XMP and,
 * with `places`, place names in XMP and IPTC. Everything else, including image data and other
 * metadata, is copied byte for byte. Throws on unsupported or damaged files.
 */
export function removeLocation(input: Uint8Array, opts: { places: boolean }): LocationResult {
  const b = input.slice();
  const format = detectMetaFormat(b);
  const r: LocationResult = { bytes: b, gpsTags: 0, xmpFields: 0, iptcFields: 0, untouched: [] };
  if (format === "jpeg") {
    for (const s of jpegSegments(b).segments) {
      const kind = s.marker === 0xe1 ? classifyJpeg(s) : null;
      if (kind === "exif" && ascii(s.data, 0, 6) === EXIF_HEADER) r.gpsTags += wipeGps(s.data.subarray(6));
      else if (kind === "xmp") {
        if (ascii(s.data, 0, XMP_EXT_HEADER.length) === XMP_EXT_HEADER) {
          if (/GPS/.test(ascii(s.data, 0, s.data.length))) r.untouched.push("extended XMP");
        } else r.xmpFields += wipeXmp(s.data.subarray(XMP_HEADER.length), opts.places);
      } else if (s.marker === 0xed && opts.places) r.iptcFields += wipeIptc(s.data);
    }
  } else if (format === "png") {
    const v = new DataView(b.buffer);
    for (const c of pngChunks(b)) {
      let changed = 0;
      if (c.type === "eXIf") changed = wipeGps(tiffOf(c.data));
      else if (c.type === "iTXt" && ascii(c.data, 0, 18) === "XML:com.adobe.xmp\0") {
        if (c.data[18] !== 0) {
          r.untouched.push("compressed XMP");
          continue;
        }
        // Skip compression method, language tag and translated keyword to reach the text.
        let t = 20;
        t = c.data.indexOf(0, t) + 1;
        t = c.data.indexOf(0, t) + 1;
        if (t > 0) {
          const n = wipeXmp(c.data.subarray(t), opts.places);
          r.xmpFields += n;
          changed = n;
        }
      }
      if (c.type === "eXIf") r.gpsTags += changed;
      if (changed) v.setUint32(c.end - 4, crc32(b.subarray(c.start + 4, c.end - 4)));
    }
  } else if (format === "webp") {
    for (const c of webpChunks(b)) {
      if (c.type === "EXIF") r.gpsTags += wipeGps(tiffOf(c.data));
      else if (c.type === "XMP ") r.xmpFields += wipeXmp(c.data, opts.places);
    }
  } else throw new Error("format");
  return r;
}
