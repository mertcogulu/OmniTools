/**
 * Reads what a video file says about itself: container, length, tracks
 * (codec, size, frame rate, sample rate, language) and the tags writers leave
 * behind (title, dates, device, software, GPS location).
 *
 * Own parsers for ISO-BMFF (MP4, MOV, M4V, 3GP), Matroska/WebM (EBML) and AVI
 * (RIFF). Only headers are read, through `ReadAt`, so a multi-gigabyte file
 * costs a few small slices. Every length is checked against what was read;
 * a damaged part hides only itself. Pure and environment-agnostic.
 */

export type VideoContainer = "mp4" | "mov" | "webm" | "mkv" | "avi";

export type ReadAt = (offset: number, length: number) => Promise<Uint8Array>;
export const blobReader =
  (blob: Blob): ReadAt =>
  async (offset, length) =>
    new Uint8Array(await blob.slice(offset, Math.min(blob.size, offset + length)).arrayBuffer());
export const bytesReader =
  (b: Uint8Array): ReadAt =>
  async (offset, length) =>
    b.subarray(Math.min(offset, b.length), Math.min(b.length, offset + length));

export interface VideoTrack {
  kind: "video" | "audio" | "subtitle" | "other";
  /** The four-character code or Matroska codec ID as stored. */
  codecId: string;
  /** A readable codec name, e.g. "H.264 (AVC) High@L4.0". */
  codec: string;
  /** RFC 6381 codec string for MediaSource / canPlayType, when it can be built. */
  mime?: string;
  language?: string;
  name?: string;
  isDefault?: boolean;
  width?: number;
  height?: number;
  /** Display size after the pixel aspect ratio, when it differs. */
  displayWidth?: number;
  displayHeight?: number;
  /** Frames per second (average when the rate varies). */
  frameRate?: number;
  variableFrameRate?: boolean;
  /** Clockwise rotation the player applies (0, 90, 180, 270). */
  rotation?: number;
  bitDepth?: number;
  channels?: number;
  sampleRate?: number;
  /** Seconds. */
  duration?: number;
  /** Bits per second, from the stored sample sizes. */
  bitrate?: number;
  frames?: number;
}

export interface VideoInfo {
  container: VideoContainer;
  /** Brand (MP4), DocType (Matroska) or "AVI". */
  format: string;
  /** Seconds, or null when the file doesn't store it. */
  duration: number | null;
  /** True when the length was estimated from the last cluster (Matroska files written live). */
  durationEstimated?: boolean;
  tracks: VideoTrack[];
  created?: Date;
  title?: string;
  /** Muxer and encoder software. */
  software?: string[];
  make?: string;
  model?: string;
  location?: { lat: number; lon: number; alt?: number };
  /** Every other readable tag, as stored. */
  tags: { key: string; value: string }[];
  /** MP4: the index (moov) comes before the media data, so playback can start while downloading. */
  fastStart?: boolean;
  fragmented?: boolean;
}

export class VideoFormatError extends Error {}

const u16 = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u32 = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const u64 = (b: Uint8Array, i: number) => u32(b, i) * 2 ** 32 + u32(b, i + 4);
const s32 = (b: Uint8Array, i: number) => (b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3];
const u16le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u32le = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, Math.min(b.length, i + n)));
const hex2 = (n: number) => n.toString(16).padStart(2, "0").toUpperCase();
const utf8 = (b: Uint8Array) => new TextDecoder("utf-8").decode(b).replace(/\0+$/, "").trim();
const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;

/** Which container a file is, from its first bytes (at least 64). Image files that share ISO-BMFF are refused. */
export function detectVideoContainer(b: Uint8Array): VideoContainer | null {
  if (b.length >= 12 && ascii(b, 4, 4) === "ftyp") {
    const size = Math.min(u32(b, 0), b.length);
    const brands = [ascii(b, 8, 4)];
    for (let p = 16; p + 4 <= size; p += 4) brands.push(ascii(b, p, 4));
    if (brands.some((x) => /^(avif|avis|mif1|msf1|heic|heix|heim|heis|hevc|hevx|crx )$/.test(x))) return null;
    return brands[0] === "qt  " ? "mov" : "mp4";
  }
  // Old QuickTime files start straight with an atom.
  if (b.length >= 8 && /^(moov|mdat|wide|free|skip|pnot)$/.test(ascii(b, 4, 4)) && u32(b, 0) >= 8) return "mov";
  if (b.length >= 4 && u32(b, 0) === 0x1a45dfa3) return ascii(b, 0, Math.min(b.length, 64)).includes("webm") ? "webm" : "mkv";
  if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "AVI ") return "avi";
  return null;
}

export async function readVideoInfo(read: ReadAt, size: number): Promise<VideoInfo> {
  const head = await read(0, 64);
  const container = detectVideoContainer(head);
  if (!container) throw new VideoFormatError("not a video container");
  if (container === "webm" || container === "mkv") return readMatroska(read, size, container);
  if (container === "avi") return readAvi(read, size);
  return readIsoBmff(read, size, container);
}

// ---------------------------------------------------------------- ISO-BMFF

interface Box {
  type: string;
  /** Payload start and end, relative to the buffer the box was found in. */
  start: number;
  end: number;
}

function* boxes(b: Uint8Array, from = 0, to = b.length): Generator<Box> {
  let p = from;
  while (p + 8 <= to) {
    let size = u32(b, p);
    const type = ascii(b, p + 4, 4);
    let start = p + 8;
    if (size === 1) {
      if (p + 16 > to) return;
      size = u64(b, p + 8);
      start = p + 16;
    } else if (size === 0) size = to - p;
    if (size < start - p || p + size > to) return;
    yield { type, start, end: p + size };
    p += size;
  }
}
const child = (b: Uint8Array, box: Box, type: string, skip = 0) => {
  for (const c of boxes(b, box.start + skip, box.end)) if (c.type === type) return c;
  return undefined;
};
const path = (b: Uint8Array, box: Box | undefined, ...types: string[]) => {
  let cur = box;
  for (const t of types) cur = cur && child(b, cur, t);
  return cur;
};

const MAC_EPOCH = Date.UTC(1904, 0, 1);
const macDate = (secs: number) => (secs > 0 && secs < 2 ** 33 ? new Date(MAC_EPOCH + secs * 1000) : undefined);

const ISO_CODECS: Record<string, string> = {
  avc1: "H.264 (AVC)",
  avc3: "H.264 (AVC)",
  hvc1: "H.265 (HEVC)",
  hev1: "H.265 (HEVC)",
  dvh1: "Dolby Vision (HEVC)",
  dvhe: "Dolby Vision (HEVC)",
  av01: "AV1",
  vp08: "VP8",
  vp09: "VP9",
  mp4v: "MPEG-4 Part 2",
  s263: "H.263",
  jpeg: "Motion JPEG",
  mjpa: "Motion JPEG",
  apch: "Apple ProRes 422 HQ",
  apcn: "Apple ProRes 422",
  apcs: "Apple ProRes 422 LT",
  apco: "Apple ProRes 422 Proxy",
  ap4h: "Apple ProRes 4444",
  ap4x: "Apple ProRes 4444 XQ",
  mp4a: "AAC",
  Opus: "Opus",
  "ac-3": "Dolby Digital (AC-3)",
  "ec-3": "Dolby Digital Plus (E-AC-3)",
  alac: "Apple Lossless (ALAC)",
  fLaC: "FLAC",
  ".mp3": "MP3",
  lpcm: "PCM",
  sowt: "PCM",
  twos: "PCM",
  ipcm: "PCM",
  fpcm: "PCM",
  samr: "AMR",
  tx3g: "Timed text (3GPP)",
  wvtt: "WebVTT",
  stpp: "TTML",
  c608: "CEA-608 captions",
  c708: "CEA-708 captions",
};

const AVC_PROFILES: Record<number, string> = { 66: "Baseline", 77: "Main", 88: "Extended", 100: "High", 110: "High 10", 122: "High 4:2:2", 244: "High 4:4:4" };
const AAC_TYPES: Record<number, string> = { 1: "AAC Main", 2: "AAC-LC", 3: "AAC SSR", 4: "AAC LTP", 5: "HE-AAC", 29: "HE-AAC v2", 23: "AAC-LD", 39: "AAC-ELD" };

/** MP4 descriptor length: up to four bytes of seven bits each. */
function descLen(b: Uint8Array, p: number, end: number): [number, number] {
  let len = 0;
  for (let i = 0; i < 4 && p < end; i++) {
    const c = b[p++];
    len = (len << 7) | (c & 0x7f);
    if (!(c & 0x80)) break;
  }
  return [len, p];
}

/** esds → [object type indication, audio object type, channel configuration]. */
function readEsds(b: Uint8Array, box: Box): { oti?: number; aot?: number; channels?: number } {
  const out: { oti?: number; aot?: number; channels?: number } = {};
  let p = box.start + 4;
  const end = box.end;
  while (p + 2 <= end) {
    const tag = b[p++];
    const [len, q] = descLen(b, p, end);
    p = q;
    if (tag === 3) {
      const flags = b[p + 2];
      p += 3;
      if (flags & 0x80) p += 2;
      if (flags & 0x40) p += 1 + b[p];
      if (flags & 0x20) p += 2;
      continue;
    }
    if (tag === 4) {
      out.oti = b[p];
      p += 13;
      continue;
    }
    if (tag === 5 && len >= 2) {
      let aot = b[p] >> 3;
      let bit = 5;
      if (aot === 31) {
        aot = 32 + (((b[p] & 7) << 3) | (b[p + 1] >> 5));
        bit = 11;
      }
      const at = (n: number) => {
        let v = 0;
        for (let i = 0; i < n; i++, bit++) v = (v << 1) | ((b[p + (bit >> 3)] >> (7 - (bit & 7))) & 1);
        return v;
      };
      const freqIndex = at(4);
      if (freqIndex === 15) at(24);
      out.aot = aot;
      out.channels = at(4) || undefined;
      break;
    }
    p += len;
  }
  return out;
}

/** "+37.3318-122.0312+012.000/" (ISO 6709). */
export function parseIso6709(text: string): { lat: number; lon: number; alt?: number } | undefined {
  const m = /^([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)?/.exec(text.trim());
  if (!m) return undefined;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return undefined;
  return { lat, lon, ...(m[3] ? { alt: Number(m[3]) } : {}) };
}

function isoLanguage(code: number): string | undefined {
  if (!code || code === 0x7fff) return undefined;
  const s = String.fromCharCode(((code >> 10) & 31) + 0x60, ((code >> 5) & 31) + 0x60, (code & 31) + 0x60);
  return /^[a-z]{3}$/.test(s) && s !== "und" ? s : undefined;
}

function readTrak(b: Uint8Array, trak: Box): VideoTrack | null {
  const tkhd = child(b, trak, "tkhd");
  const mdia = child(b, trak, "mdia");
  const mdhd = mdia && child(b, mdia, "mdhd");
  const hdlr = mdia && child(b, mdia, "hdlr");
  const stbl = mdia && path(b, mdia, "minf", "stbl");
  const stsd = stbl && child(b, stbl, "stsd");
  if (!hdlr || !stsd || !mdhd) return null;
  const handler = ascii(b, hdlr.start + 8, 4);
  const kind: VideoTrack["kind"] = handler === "vide" ? "video" : handler === "soun" ? "audio" : /^(text|sbtl|subt|clcp)$/.test(handler) ? "subtitle" : "other";
  const t: VideoTrack = { kind, codecId: "", codec: "" };

  // Media header: timescale, duration, language.
  const v = b[mdhd.start];
  const timescale = v === 1 ? u32(b, mdhd.start + 20) : u32(b, mdhd.start + 12);
  const mediaDuration = v === 1 ? u64(b, mdhd.start + 24) : u32(b, mdhd.start + 16);
  t.language = isoLanguage(v === 1 ? u16(b, mdhd.start + 32) : u16(b, mdhd.start + 20));
  if (timescale && mediaDuration && mediaDuration < 2 ** 52) t.duration = round(mediaDuration / timescale);
  // ISO writes a C string, QuickTime a Pascal string (length byte first).
  const rawName = b.subarray(hdlr.start + 24, hdlr.end);
  const name = utf8(rawName.length > 1 && rawName[0] === rawName.length - 1 ? rawName.subarray(1) : rawName[0] > 0 && rawName[0] < rawName.length && rawName[0] < 32 ? rawName.subarray(1, 1 + rawName[0]) : rawName);
  if (name && !/handler$/i.test(name) && !/^(Core Media|Apple|Mainconcept|ISO Media file|L-SMASH)/i.test(name) && name.length < 80) t.name = name;

  // Track header: rotation from the matrix, enabled flag.
  if (tkhd) {
    const tv = b[tkhd.start];
    const m = tkhd.start + (tv === 1 ? 52 : 40);
    if (m + 36 <= tkhd.end) {
      const a = s32(b, m) / 65536;
      const bb = s32(b, m + 4) / 65536;
      const deg = Math.round((Math.atan2(bb, a) * 180) / Math.PI);
      const r = ((deg % 360) + 360) % 360;
      if (kind === "video" && [90, 180, 270].includes(r)) t.rotation = r;
    }
  }

  // Sample description.
  const entry = [...boxes(b, stsd.start + 8, stsd.end)][0];
  if (entry) {
    t.codecId = entry.type;
    t.codec = ISO_CODECS[entry.type] ?? entry.type.trim();
    const e = entry.start;
    if (kind === "video" && e + 70 <= entry.end) {
      t.width = u16(b, e + 24);
      t.height = u16(b, e + 26);
      const depth = u16(b, e + 74);
      for (const c of boxes(b, e + 78, entry.end)) {
        if (c.type === "avcC" && c.end - c.start >= 4) {
          const profile = b[c.start + 1];
          const level = b[c.start + 3];
          t.codec += ` ${AVC_PROFILES[profile] ?? `profile ${profile}`}@L${(level / 10).toFixed(1)}`;
          t.mime = `${entry.type}.${hex2(profile)}${hex2(b[c.start + 2])}${hex2(level)}`;
        } else if (c.type === "hvcC" && c.end - c.start >= 13) {
          const profile = b[c.start + 1] & 31;
          const level = b[c.start + 12];
          t.codec += ` ${profile === 1 ? "Main" : profile === 2 ? "Main 10" : profile === 4 ? "Range extensions" : `profile ${profile}`}@L${(level / 30).toFixed(1)}`;
          t.mime = `${entry.type}.${profile}.4.L${level}.B0`;
        } else if (c.type === "av1C" && c.end - c.start >= 3) {
          const profile = b[c.start + 1] >> 5;
          const level = b[c.start + 1] & 31;
          const high = (b[c.start + 2] >> 6) & 1;
          const twelve = (b[c.start + 2] >> 5) & 1;
          t.bitDepth = high ? (profile === 2 && twelve ? 12 : 10) : 8;
          t.codec += ` ${["Main", "High", "Professional"][profile] ?? ""}`.trimEnd();
          t.mime = `av01.${profile}.${String(level).padStart(2, "0")}${b[c.start + 2] >> 7 ? "H" : "M"}.${String(t.bitDepth).padStart(2, "0")}`;
        } else if (c.type === "vpcC" && c.end - c.start >= 7) {
          const profile = b[c.start + 4];
          const level = b[c.start + 5];
          t.bitDepth = b[c.start + 6] >> 4;
          t.codec += ` profile ${profile}`;
          t.mime = `vp09.${String(profile).padStart(2, "0")}.${String(level).padStart(2, "0")}.${String(t.bitDepth).padStart(2, "0")}`;
        } else if (c.type === "pasp" && c.end - c.start >= 8) {
          const h = u32(b, c.start);
          const vv = u32(b, c.start + 4);
          if (h && vv && h !== vv) {
            t.displayWidth = Math.round((t.width * h) / vv);
            t.displayHeight = t.height;
          }
        }
      }
      if (!t.bitDepth && depth === 24 && /^(avc|hvc|hev)/.test(entry.type)) t.bitDepth = undefined;
      if (entry.type === "vp08") t.mime = "vp8";
    } else if (kind === "audio" && e + 28 <= entry.end) {
      const version = u16(b, e + 8);
      let childFrom = e + 28;
      if (version === 2 && e + 64 <= entry.end) {
        // QuickTime sound description v2: the rate is a float64.
        t.sampleRate = Math.round(new DataView(b.buffer, b.byteOffset + e + 32, 8).getFloat64(0));
        t.channels = u32(b, e + 40);
        childFrom = e + 64;
      } else {
        t.channels = u16(b, e + 16);
        t.sampleRate = u32(b, e + 24) >>> 16;
        if (version === 1) childFrom = e + 44;
      }
      for (const c of boxes(b, childFrom, entry.end)) {
        if (c.type === "esds") {
          const es = readEsds(b, c);
          if (es.oti === 0x69 || es.oti === 0x6b) {
            t.codec = "MP3";
            t.mime = "mp4a.6B";
          } else if (es.aot) {
            t.codec = AAC_TYPES[es.aot] ?? `MPEG-4 audio type ${es.aot}`;
            t.mime = `mp4a.40.${es.aot}`;
          }
          if (es.channels && !t.channels) t.channels = es.channels;
        } else if (c.type === "dOps" && c.end - c.start >= 8) {
          t.channels = b[c.start + 1];
          t.mime = "opus";
        } else if (c.type === "dfLa") t.mime = "flac";
        else if (c.type === "wave") {
          // QuickTime wraps esds inside a 'wave' atom.
          const inner = child(b, c, "esds");
          if (inner) {
            const es = readEsds(b, inner);
            if (es.aot) {
              t.codec = AAC_TYPES[es.aot] ?? t.codec;
              t.mime = `mp4a.40.${es.aot}`;
            }
          }
        }
      }
      if (entry.type === "ac-3") t.mime = "ac-3";
      if (entry.type === "ec-3") t.mime = "ec-3";
    }
  }

  // Frame rate from the sample timing table, bitrate from the sample sizes.
  const stts = stbl && child(b, stbl, "stts");
  if (stts && timescale) {
    const n = u32(b, stts.start + 4);
    let samples = 0;
    let ticks = 0;
    let deltas = new Set<number>();
    for (let i = 0, p = stts.start + 8; i < n && p + 8 <= stts.end; i++, p += 8) {
      const count = u32(b, p);
      const delta = u32(b, p + 4);
      samples += count;
      ticks += count * delta;
      if (count > 1 || i < n - 1) deltas.add(delta);
    }
    if (deltas.size > 8) deltas = new Set([...deltas].slice(0, 9));
    if (kind === "video" && samples > 1 && ticks > 0) {
      t.frames = samples;
      t.frameRate = round((samples * timescale) / ticks, 3);
      t.variableFrameRate = deltas.size > 1;
    }
  }
  const stsz = stbl && (child(b, stbl, "stsz") ?? child(b, stbl, "stz2"));
  if (stsz && t.duration) {
    let bytes = 0;
    if (stsz.type === "stsz") {
      const fixed = u32(b, stsz.start + 4);
      const count = u32(b, stsz.start + 8);
      if (fixed) bytes = fixed * count;
      else for (let i = 0, p = stsz.start + 12; i < count && p + 4 <= stsz.end; i++, p += 4) bytes += u32(b, p);
    }
    if (bytes > 0) t.bitrate = Math.round((bytes * 8) / t.duration);
  }
  if (!t.codec) return null;
  return t;
}

/** Apple 'ilst' item → text. */
function ilstValue(b: Uint8Array, item: Box): string | undefined {
  const data = child(b, item, "data");
  if (!data || data.end - data.start < 8) return undefined;
  const type = u32(b, data.start) & 0xffffff;
  const v = b.subarray(data.start + 8, data.end);
  if (type === 1 || type === 4) return utf8(v);
  if (type === 2) return new TextDecoder("utf-16be").decode(v).trim();
  if (type === 21 || type === 22) {
    let n = 0;
    for (const x of v) n = n * 256 + x;
    return String(n);
  }
  return undefined;
}

const ILST_KEYS: Record<string, string> = {
  "©nam": "title",
  "©day": "date",
  "©too": "software",
  "©swr": "software",
  "©ART": "artist",
  "©cmt": "comment",
  "©des": "description",
  "©mak": "make",
  "©mod": "model",
  "©xyz": "location",
  desc: "description",
  cprt: "copyright",
  "©cpy": "copyright",
};

function addTag(info: VideoInfo, key: string, value: string | undefined) {
  if (!value) return;
  const v = value.trim();
  if (!v) return;
  const k = key.toLowerCase();
  if (k === "title" || k.endsWith(".title") || k === "©nam") info.title ??= v;
  else if (k === "make" || k.endsWith(".make")) info.make ??= v;
  else if (k === "model" || k.endsWith(".model")) info.model ??= v;
  else if (k === "software" || k.endsWith(".software") || k === "encoder" || k === "encoded_by" || k === "muxingapp" || k === "writingapp") {
    info.software ??= [];
    if (!info.software.includes(v)) info.software.push(v);
  } else if (k === "location" || k.includes("location.iso6709") || k === "©xyz") info.location ??= parseIso6709(v);
  else if (k === "date" || k.endsWith("creationdate") || k === "creation_time" || k === "date_recorded") {
    // The capture date a camera writes beats the container's own (often the export time).
    const d = new Date(v.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
    if (Number.isNaN(d.getTime())) info.tags.push({ key, value: v });
    else if (!info.created || k.endsWith("creationdate") || k === "date_recorded") info.created = d;
  } else if (info.tags.length < 100 && !info.tags.some((t) => t.key === key && t.value === v)) info.tags.push({ key, value: v.slice(0, 500) });
}

function readMetaBoxes(b: Uint8Array, parent: Box, info: VideoInfo) {
  for (const c of boxes(b, parent.start, parent.end)) {
    if (c.type === "meta") {
      // ISO 'meta' is a full box (4 bytes of version and flags); QuickTime's is not.
      const skip = ascii(b, c.start + 4, 4) === "hdlr" ? 0 : 4;
      const keysBox = child(b, c, "keys", skip);
      const ilst = child(b, c, "ilst", skip);
      const keys: string[] = [];
      if (keysBox) {
        const n = u32(b, keysBox.start + 4);
        let p = keysBox.start + 8;
        for (let i = 0; i < n && p + 8 <= keysBox.end; i++) {
          const size = u32(b, p);
          if (size < 8 || p + size > keysBox.end) break;
          keys.push(ascii(b, p + 8, size - 8));
          p += size;
        }
      }
      if (ilst)
        for (const item of boxes(b, ilst.start, ilst.end)) {
          const idx = u32(b, item.start - 4);
          const key = keys.length && idx >= 1 && idx <= keys.length ? keys[idx - 1] : (ILST_KEYS[item.type] ?? item.type);
          addTag(info, key, ilstValue(b, item));
        }
    } else if (c.type.charCodeAt(0) === 0xa9 && c.end - c.start > 4) {
      // QuickTime user data text: 2-byte length, 2-byte language, text.
      const len = u16(b, c.start);
      if (len > 0 && c.start + 4 + len <= c.end) addTag(info, ILST_KEYS[c.type] ?? c.type, utf8(b.subarray(c.start + 4, c.start + 4 + len)));
    }
  }
}

async function readIsoBmff(read: ReadAt, size: number, container: VideoContainer): Promise<VideoInfo> {
  const info: VideoInfo = { container, format: "", duration: null, tracks: [], tags: [] };
  let pos = 0;
  let moov: Uint8Array | null = null;
  let sawMdat = false;
  for (let guard = 0; pos + 8 <= size && guard < 10_000; guard++) {
    const h = await read(pos, 16);
    if (h.length < 8) break;
    let boxSize = u32(h, 0);
    const type = ascii(h, 4, 4);
    if (boxSize === 1) boxSize = h.length >= 16 ? u64(h, 8) : 0;
    else if (boxSize === 0) boxSize = size - pos;
    if (boxSize < 8 || !/^[\x20-\x7e\xa9]{4}$/.test(type)) break;
    if (type === "ftyp") {
      const f = await read(pos, Math.min(boxSize, 256));
      info.format = ascii(f, 8, 4).trim();
    } else if (type === "moov" && !moov) {
      if (boxSize > 128 * 1024 * 1024) throw new VideoFormatError("index too large");
      moov = await read(pos, boxSize);
      if (moov.length < boxSize) throw new VideoFormatError("truncated index");
      info.fastStart = !sawMdat;
    } else if (type === "mdat") sawMdat = true;
    else if (type === "moof") info.fragmented = true;
    pos += boxSize;
    if (moov && sawMdat && (info.fragmented || pos > size)) break;
  }
  if (!moov) throw new VideoFormatError("no movie header");
  const root = [...boxes(moov)][0];
  if (!root) throw new VideoFormatError("unreadable index");
  const mvhd = child(moov, root, "mvhd");
  if (mvhd) {
    const v = moov[mvhd.start];
    const created = v === 1 ? u64(moov, mvhd.start + 4) : u32(moov, mvhd.start + 4);
    const timescale = v === 1 ? u32(moov, mvhd.start + 20) : u32(moov, mvhd.start + 12);
    const duration = v === 1 ? u64(moov, mvhd.start + 24) : u32(moov, mvhd.start + 16);
    info.created ??= macDate(created);
    if (timescale && duration && duration < 2 ** 52 && duration !== 0xffffffff) info.duration = round(duration / timescale);
  }
  if (child(moov, root, "mvex")) info.fragmented = true;
  for (const c of boxes(moov, root.start, root.end))
    if (c.type === "trak") {
      const t = readTrak(moov, c);
      if (!t) continue;
      // In a fragmented file the samples live in the fragments; the index only describes the start.
      if (info.fragmented) for (const k of ["duration", "frames", "frameRate", "variableFrameRate", "bitrate"] as const) delete t[k];
      info.tracks.push(t);
    }
  readMetaBoxes(moov, root, info);
  const udta = child(moov, root, "udta");
  if (udta) readMetaBoxes(moov, udta, info);
  if (info.duration === null) {
    const longest = Math.max(0, ...info.tracks.map((t) => t.duration ?? 0));
    if (longest) info.duration = longest;
  }
  if (!info.format) info.format = container === "mov" ? "qt" : "mp4";
  return info;
}

// ---------------------------------------------------------------- Matroska

interface Ebml {
  id: number;
  /** Data start and end in the buffer (end clipped to the buffer for unknown or long sizes). */
  start: number;
  end: number;
  /** Declared size, or -1 when unknown. */
  size: number;
}

function vint(b: Uint8Array, p: number, keepMarker: boolean): [number, number] | null {
  const first = b[p];
  if (first === undefined || first === 0) return null;
  let len = 1;
  while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++;
  if (len > 8 || p + len > b.length) return null;
  let v = keepMarker ? first : first & (0xff >> len);
  let allOnes = v === (0xff >> len);
  for (let i = 1; i < len; i++) {
    v = v * 256 + b[p + i];
    if (b[p + i] !== 0xff) allOnes = false;
  }
  return [!keepMarker && allOnes ? -1 : v, len];
}

function* elements(b: Uint8Array, from: number, to: number): Generator<Ebml> {
  let p = from;
  while (p < to) {
    const id = vint(b, p, true);
    if (!id || id[1] > 4) return;
    const sz = vint(b, p + id[1], false);
    if (!sz) return;
    const start = p + id[1] + sz[1];
    const end = sz[0] < 0 ? to : Math.min(to, start + sz[0]);
    yield { id: id[0], start, end, size: sz[0] };
    if (sz[0] < 0) return;
    p = start + sz[0];
  }
}
const uint = (b: Uint8Array, e: Ebml) => {
  let v = 0;
  for (let i = e.start; i < e.end && i < e.start + 8; i++) v = v * 256 + b[i];
  return v;
};
const float = (b: Uint8Array, e: Ebml) => {
  const n = e.end - e.start;
  const dv = new DataView(b.buffer, b.byteOffset + e.start, n);
  return n === 4 ? dv.getFloat32(0) : n === 8 ? dv.getFloat64(0) : 0;
};
const str = (b: Uint8Array, e: Ebml) => utf8(b.subarray(e.start, e.end));

const MKV = {
  EBML: 0x1a45dfa3,
  DocType: 0x4282,
  Segment: 0x18538067,
  SeekHead: 0x114d9b74,
  Seek: 0x4dbb,
  SeekID: 0x53ab,
  SeekPosition: 0x53ac,
  Info: 0x1549a966,
  TimestampScale: 0x2ad7b1,
  Duration: 0x4489,
  DateUTC: 0x4461,
  Title: 0x7ba9,
  MuxingApp: 0x4d80,
  WritingApp: 0x5741,
  Tracks: 0x1654ae6b,
  TrackEntry: 0xae,
  TrackNumber: 0xd7,
  TrackType: 0x83,
  FlagDefault: 0x88,
  DefaultDuration: 0x23e383,
  Name: 0x536e,
  Language: 0x22b59c,
  LanguageBCP47: 0x22b59d,
  CodecID: 0x86,
  Video: 0xe0,
  PixelWidth: 0xb0,
  PixelHeight: 0xba,
  DisplayWidth: 0x54b0,
  DisplayHeight: 0x54ba,
  DisplayUnit: 0x54b2,
  Audio: 0xe1,
  SamplingFrequency: 0xb5,
  OutputSamplingFrequency: 0x78b5,
  Channels: 0x9f,
  BitDepth: 0x6264,
  Cluster: 0x1f43b675,
  Timestamp: 0xe7,
  SimpleBlock: 0xa3,
  BlockGroup: 0xa0,
  Block: 0xa1,
  Tags: 0x1254c367,
  Tag: 0x7373,
  SimpleTag: 0x67c8,
  TagName: 0x45a3,
  TagString: 0x4487,
} as const;

const MKV_CODECS: Record<string, [string, string?]> = {
  V_VP8: ["VP8", "vp8"],
  V_VP9: ["VP9", "vp09.00.10.08"],
  V_AV1: ["AV1", "av01.0.04M.08"],
  "V_MPEG4/ISO/AVC": ["H.264 (AVC)", "avc1.42E01E"],
  "V_MPEGH/ISO/HEVC": ["H.265 (HEVC)"],
  "V_MPEG4/ISO/ASP": ["MPEG-4 Part 2"],
  V_MPEG2: ["MPEG-2"],
  V_THEORA: ["Theora", "theora"],
  V_MJPEG: ["Motion JPEG"],
  A_OPUS: ["Opus", "opus"],
  A_VORBIS: ["Vorbis", "vorbis"],
  A_AAC: ["AAC", "mp4a.40.2"],
  A_AC3: ["Dolby Digital (AC-3)"],
  A_EAC3: ["Dolby Digital Plus (E-AC-3)"],
  A_DTS: ["DTS"],
  A_FLAC: ["FLAC", "flac"],
  "A_MPEG/L3": ["MP3", "mp3"],
  "A_PCM/INT/LIT": ["PCM"],
  "A_PCM/FLOAT/IEEE": ["PCM (float)"],
  "S_TEXT/UTF8": ["Plain text subtitles"],
  "S_TEXT/ASS": ["ASS subtitles"],
  "S_TEXT/SSA": ["SSA subtitles"],
  "S_TEXT/WEBVTT": ["WebVTT"],
  S_VOBSUB: ["VobSub (image subtitles)"],
  "S_HDMV/PGS": ["PGS (image subtitles)"],
};

const MKV_EPOCH = Date.UTC(2001, 0, 1);

function readTrackEntry(b: Uint8Array, te: Ebml, container: VideoContainer): VideoTrack & { number?: number } {
  // Matroska's default language is English, but writers that leave it out rarely mean it: show only what is stored.
  const t: VideoTrack & { number?: number } = { kind: "other", codecId: "", codec: "", isDefault: true };
  let type = 0;
  for (const e of elements(b, te.start, te.end)) {
    if (e.id === MKV.TrackNumber) t.number = uint(b, e);
    else if (e.id === MKV.TrackType) type = uint(b, e);
    else if (e.id === MKV.CodecID) t.codecId = str(b, e);
    else if (e.id === MKV.Name) t.name = str(b, e) || undefined;
    else if (e.id === MKV.Language) t.language = str(b, e);
    else if (e.id === MKV.LanguageBCP47) t.language = str(b, e);
    else if (e.id === MKV.FlagDefault) t.isDefault = uint(b, e) === 1;
    else if (e.id === MKV.DefaultDuration) {
      const ns = uint(b, e);
      if (ns > 0) t.frameRate = round(1e9 / ns, 3);
    } else if (e.id === MKV.Video) {
      let dw = 0;
      let dh = 0;
      let unit = 0;
      for (const v of elements(b, e.start, e.end)) {
        if (v.id === MKV.PixelWidth) t.width = uint(b, v);
        else if (v.id === MKV.PixelHeight) t.height = uint(b, v);
        else if (v.id === MKV.DisplayWidth) dw = uint(b, v);
        else if (v.id === MKV.DisplayHeight) dh = uint(b, v);
        else if (v.id === MKV.DisplayUnit) unit = uint(b, v);
      }
      if (unit === 0 && dw && dh && t.width && t.height && (dw !== t.width || dh !== t.height)) {
        t.displayWidth = dw;
        t.displayHeight = dh;
      }
    } else if (e.id === MKV.Audio) {
      let out = 0;
      for (const a of elements(b, e.start, e.end)) {
        if (a.id === MKV.SamplingFrequency) t.sampleRate = Math.round(float(b, a));
        else if (a.id === MKV.OutputSamplingFrequency) out = Math.round(float(b, a));
        else if (a.id === MKV.Channels) t.channels = uint(b, a);
        else if (a.id === MKV.BitDepth) t.bitDepth = uint(b, a);
      }
      if (t.sampleRate === undefined) t.sampleRate = 8000;
      if (out) t.sampleRate = out;
      t.channels ??= 1;
    }
  }
  t.kind = type === 1 ? "video" : type === 2 ? "audio" : type === 17 ? "subtitle" : "other";
  const known = MKV_CODECS[t.codecId];
  t.codec = known?.[0] ?? t.codecId;
  if (known?.[1]) t.mime = known[1];
  if (t.language === "und") t.language = undefined;
  if (t.kind === "audio" && !/^A_(PCM|FLAC|ALAC)/.test(t.codecId)) delete t.bitDepth;
  // WebM players accept only VP8/VP9/AV1 with Opus/Vorbis; don't promise more.
  if (container === "webm" && t.mime && !/^(vp8|vp09|av01|opus|vorbis)/.test(t.mime)) t.mime = undefined;
  return t;
}

/** Estimate the length of a file written live (no Duration): the last cluster's time plus its last block. */
function lastClusterTime(tail: Uint8Array, scale: number): number | null {
  let best: number | null = null;
  for (let i = tail.length - 8; i >= 0; i--) {
    if (tail[i] !== 0x1f || tail[i + 1] !== 0x43 || tail[i + 2] !== 0xb6 || tail[i + 3] !== 0x75) continue;
    const sz = vint(tail, i + 4, false);
    if (!sz) continue;
    const start = i + 4 + sz[1];
    let ts: number | null = null;
    let maxRel = 0;
    for (const e of elements(tail, start, tail.length)) {
      if (e.id === MKV.Timestamp) ts = uint(tail, e);
      else if (e.id === MKV.SimpleBlock || e.id === MKV.BlockGroup) {
        let blk: Ebml | undefined = e;
        if (e.id === MKV.BlockGroup) blk = [...elements(tail, e.start, e.end)].find((x) => x.id === MKV.Block);
        if (!blk) continue;
        const tn = vint(tail, blk.start, false);
        if (!tn || blk.start + tn[1] + 2 > tail.length) continue;
        const rel = (tail[blk.start + tn[1]] << 8) | tail[blk.start + tn[1] + 1];
        maxRel = Math.max(maxRel, rel > 32767 ? rel - 65536 : rel);
      } else if (e.id === MKV.Cluster) break;
    }
    if (ts !== null) {
      best = ((ts + maxRel) * scale) / 1e9;
      break;
    }
  }
  return best;
}

async function readMatroska(read: ReadAt, size: number, container: VideoContainer): Promise<VideoInfo> {
  const info: VideoInfo = { container, format: container === "webm" ? "webm" : "matroska", duration: null, tracks: [], tags: [] };
  const firstLen = Math.min(size, 2 * 1024 * 1024);
  const b = await read(0, firstLen);
  const top = [...elements(b, 0, b.length)];
  const ebml = top.find((e) => e.id === MKV.EBML);
  const seg = top.find((e) => e.id === MKV.Segment);
  if (!ebml || !seg) throw new VideoFormatError("no segment");
  for (const e of elements(b, ebml.start, ebml.end)) if (e.id === MKV.DocType) info.format = str(b, e) || info.format;
  let scale = 1_000_000;
  let rawDuration: number | null = null;
  const found = new Set<number>();
  const seeks = new Map<number, number>();

  const parseLevel1 = (buf: Uint8Array, e: Ebml) => {
    found.add(e.id);
    if (e.id === MKV.SeekHead) {
      for (const s of elements(buf, e.start, e.end))
        if (s.id === MKV.Seek) {
          let id = 0;
          let pos = -1;
          for (const x of elements(buf, s.start, s.end)) {
            if (x.id === MKV.SeekID) id = uint(buf, x);
            else if (x.id === MKV.SeekPosition) pos = uint(buf, x);
          }
          if (id && pos >= 0 && !seeks.has(id)) seeks.set(id, pos);
        }
    } else if (e.id === MKV.Info) {
      for (const x of elements(buf, e.start, e.end)) {
        if (x.id === MKV.TimestampScale) scale = uint(buf, x) || scale;
        else if (x.id === MKV.Duration) rawDuration = float(buf, x);
        else if (x.id === MKV.DateUTC && x.end - x.start === 8) {
          const ns = Number(new DataView(buf.buffer, buf.byteOffset + x.start, 8).getBigInt64(0));
          if (ns !== 0) info.created = new Date(MKV_EPOCH + ns / 1e6);
        } else if (x.id === MKV.Title) addTag(info, "title", str(buf, x));
        else if (x.id === MKV.MuxingApp) addTag(info, "muxingapp", str(buf, x));
        else if (x.id === MKV.WritingApp) addTag(info, "writingapp", str(buf, x));
      }
    } else if (e.id === MKV.Tracks) {
      for (const x of elements(buf, e.start, e.end)) if (x.id === MKV.TrackEntry) info.tracks.push(readTrackEntry(buf, x, container));
    } else if (e.id === MKV.Tags) {
      for (const tag of elements(buf, e.start, e.end))
        if (tag.id === MKV.Tag)
          for (const st of elements(buf, tag.start, tag.end))
            if (st.id === MKV.SimpleTag) {
              let name = "";
              let value = "";
              for (const x of elements(buf, st.start, st.end)) {
                if (x.id === MKV.TagName) name = str(buf, x);
                else if (x.id === MKV.TagString) value = str(buf, x);
              }
              if (name) addTag(info, name, value);
            }
    }
  };

  for (const e of elements(b, seg.start, seg.end)) {
    if (e.id === MKV.Cluster) break;
    if (e.end - e.start < (e.size < 0 ? 0 : e.size)) {
      found.add(-1);
      break; // cut off by the first read; fetched below through the seek table
    }
    parseLevel1(b, e);
  }
  // Elements the first read didn't reach (Tags at the end, or a large Tracks): follow the seek table.
  for (const id of [MKV.Info, MKV.Tracks, MKV.Tags]) {
    const rel = seeks.get(id);
    if (found.has(id) || rel === undefined) continue;
    const at = seg.start + rel;
    if (at >= size) continue;
    const h = await read(at, 16);
    const idv = vint(h, 0, true);
    const sz = idv && vint(h, idv[1], false);
    if (!idv || !sz || idv[0] !== id || sz[0] < 0 || sz[0] > 8 * 1024 * 1024) continue;
    const buf = await read(at, idv[1] + sz[1] + sz[0]);
    const el = [...elements(buf, 0, buf.length)][0];
    if (el) parseLevel1(buf, el);
  }
  for (const t of info.tracks) delete (t as { number?: number }).number;
  if (rawDuration !== null && rawDuration > 0) info.duration = round((rawDuration * scale) / 1e9);
  else {
    const tailLen = Math.min(size, 1024 * 1024);
    const est = lastClusterTime(await read(size - tailLen, tailLen), scale);
    if (est !== null && est > 0) {
      info.duration = round(est);
      info.durationEstimated = true;
    }
  }
  return info;
}

// ---------------------------------------------------------------- AVI

const FOURCC_NAMES: Record<string, string> = {
  H264: "H.264 (AVC)",
  X264: "H.264 (AVC)",
  AVC1: "H.264 (AVC)",
  HEVC: "H.265 (HEVC)",
  H265: "H.265 (HEVC)",
  XVID: "MPEG-4 Part 2 (Xvid)",
  DIVX: "MPEG-4 Part 2 (DivX)",
  DX50: "MPEG-4 Part 2 (DivX 5)",
  FMP4: "MPEG-4 Part 2",
  MP4V: "MPEG-4 Part 2",
  MP42: "Microsoft MPEG-4 v2",
  MP43: "Microsoft MPEG-4 v3",
  MJPG: "Motion JPEG",
  DVSD: "DV",
  CVID: "Cinepak",
  IV50: "Indeo 5",
  WMV3: "Windows Media Video 9",
  VP80: "VP8",
};
const WAVE_FORMATS: Record<number, string> = { 1: "PCM", 3: "PCM (float)", 0x55: "MP3", 0x50: "MPEG audio", 0x2000: "Dolby Digital (AC-3)", 0x2001: "DTS", 0xff: "AAC", 0x1610: "AAC", 0x161: "Windows Media Audio", 0x11: "IMA ADPCM", 2: "Microsoft ADPCM" };

async function readAvi(read: ReadAt, size: number): Promise<VideoInfo> {
  const info: VideoInfo = { container: "avi", format: "AVI", duration: null, tracks: [], tags: [] };
  const b = await read(0, Math.min(size, 1024 * 1024));
  let microPerFrame = 0;
  let totalFrames = 0;
  let odmlFrames = 0;
  const walk = (from: number, to: number, depth: number) => {
    for (let p = from; p + 8 <= to && depth < 6; ) {
      const id = ascii(b, p, 4);
      const len = u32le(b, p + 4);
      const start = p + 8;
      const end = Math.min(to, start + len);
      if (id === "LIST") {
        const listType = ascii(b, start, 4);
        if (listType === "movi") break;
        if (listType === "strl") readStrl(start + 4, end);
        else if (listType === "INFO") {
          for (let q = start + 4; q + 8 <= end; ) {
            const k = ascii(b, q, 4);
            const n = u32le(b, q + 4);
            const v = utf8(b.subarray(q + 8, Math.min(end, q + 8 + n)));
            addTag(info, k === "INAM" ? "title" : k === "ISFT" ? "software" : k === "ICRD" ? "date" : k, v);
            q += 8 + n + (n & 1);
          }
        } else walk(start + 4, end, depth + 1);
      } else if (id === "avih" && len >= 40) {
        microPerFrame = u32le(b, start);
        totalFrames = u32le(b, start + 16);
      } else if (id === "dmlh" && len >= 4) odmlFrames = u32le(b, start);
      p = start + len + (len & 1);
    }
  };
  const readStrl = (from: number, to: number) => {
    let t: VideoTrack | null = null;
    let scale = 0;
    let rate = 0;
    let length = 0;
    for (let p = from; p + 8 <= to; ) {
      const id = ascii(b, p, 4);
      const len = u32le(b, p + 4);
      const s = p + 8;
      if (id === "strh" && len >= 36) {
        const type = ascii(b, s, 4);
        const handler = ascii(b, s + 4, 4).replace(/\0/g, " ").trim();
        scale = u32le(b, s + 20);
        rate = u32le(b, s + 24);
        length = u32le(b, s + 32);
        t = { kind: type === "vids" ? "video" : type === "auds" ? "audio" : type === "txts" ? "subtitle" : "other", codecId: handler, codec: handler };
      } else if (id === "strf" && t) {
        if (t.kind === "video" && len >= 20) {
          t.width = Math.abs(s32le(b, s + 4));
          t.height = Math.abs(s32le(b, s + 8));
          const fourcc = ascii(b, s + 16, 4).replace(/\0/g, " ").trim();
          if (fourcc) t.codecId = fourcc;
          t.codec = FOURCC_NAMES[t.codecId.toUpperCase()] ?? t.codecId;
        } else if (t.kind === "audio" && len >= 16) {
          const tag = u16le(b, s);
          t.codecId = `0x${tag.toString(16).padStart(4, "0")}`;
          t.codec = WAVE_FORMATS[tag] ?? t.codecId;
          t.channels = u16le(b, s + 2);
          t.sampleRate = u32le(b, s + 4);
          t.bitrate = u32le(b, s + 8) * 8 || undefined;
          if (tag === 1 || tag === 3) t.bitDepth = u16le(b, s + 14);
        }
      } else if (id === "strn" && t) t.name = utf8(b.subarray(s, s + len)) || undefined;
      p = s + len + (len & 1);
    }
    if (!t) return;
    if (rate && scale) {
      if (t.kind === "video") {
        t.frameRate = round(rate / scale, 3);
        t.frames = length || undefined;
      }
      if (length) t.duration = round((length * scale) / rate);
    }
    info.tracks.push(t);
  };
  const s32le = (bb: Uint8Array, i: number) => bb[i] | (bb[i + 1] << 8) | (bb[i + 2] << 16) | (bb[i + 3] << 24);
  walk(12, b.length, 0);
  const frames = odmlFrames || totalFrames;
  const video = info.tracks.find((t) => t.kind === "video");
  if (video && odmlFrames && video.frameRate) {
    video.frames = odmlFrames;
    video.duration = round(odmlFrames / video.frameRate);
  }
  if (video?.duration) info.duration = video.duration;
  else if (microPerFrame && frames) info.duration = round((frames * microPerFrame) / 1e6);
  if (!info.tracks.length) throw new VideoFormatError("no streams");
  return info;
}
