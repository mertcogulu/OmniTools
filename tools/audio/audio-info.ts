/**
 * Reads what the audio tools need from a file's header before decoding it:
 * the sample rate (so decoding keeps it instead of resampling), the channel
 * count, and an estimate of the length in sample frames (so a file too long
 * for the browser's memory is refused before it is decoded).
 *
 * Pure and environment-agnostic; reads headers only. Returns null fields when
 * a value can't be read; the caller then decodes at a default rate.
 */

export type AudioKind = "mp3" | "wav" | "ogg" | "flac";

export interface AudioInfo {
  kind: AudioKind;
  sampleRate: number | null;
  channels: number | null;
  /** Estimated length in sample frames (exact for WAV and FLAC). */
  frames: number | null;
}

const u16le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u32le = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
const u32be = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));

/** WAV: walk the RIFF chunks for "fmt " and "data". */
function wavInfo(head: Uint8Array, size: number): AudioInfo {
  let sampleRate: number | null = null;
  let channels: number | null = null;
  let blockAlign = 0;
  let frames: number | null = null;
  for (let i = 12; i + 8 <= head.length; ) {
    const id = ascii(head, i, 4);
    const len = u32le(head, i + 4);
    if (id === "fmt " && i + 24 <= head.length) {
      channels = u16le(head, i + 10) || null;
      sampleRate = u32le(head, i + 12) || null;
      blockAlign = u16le(head, i + 20);
    } else if (id === "data") {
      // Some writers leave the size at 0 or 0xFFFFFFFF while streaming; fall back to the file size.
      const bytes = len === 0 || len === 0xffffffff ? size - (i + 8) : Math.min(len, size - (i + 8));
      if (blockAlign) frames = Math.floor(bytes / blockAlign);
      break;
    }
    i += 8 + len + (len & 1);
  }
  return { kind: "wav", sampleRate, channels, frames };
}

/** FLAC: STREAMINFO is always the first metadata block and holds the exact length. */
function flacInfo(head: Uint8Array): AudioInfo {
  if (head.length < 42 || (head[4] & 0x7f) !== 0) return { kind: "flac", sampleRate: null, channels: null, frames: null };
  const s = 8; // STREAMINFO body
  const sampleRate = (head[s + 10] << 12) | (head[s + 11] << 4) | (head[s + 12] >> 4);
  const channels = ((head[s + 12] >> 1) & 7) + 1;
  const frames = (head[s + 13] & 0x0f) * 2 ** 32 + u32be(head, s + 14);
  return { kind: "flac", sampleRate: sampleRate || null, channels, frames: frames || null };
}

const MP3_BITRATES: Record<"v1" | "v2", number[]> = {
  v1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  v2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const MP3_RATES: Record<number, number[]> = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

/**
 * MP3: skip an ID3v2 tag, read the first frame header, and estimate the
 * length from a Xing/Info or VBRI frame count (VBR) or from the bitrate and
 * file size (CBR).
 */
/** Bytes taken by an ID3v2 tag at the start of an MP3 (0 if none); cover art can make it large. */
export function id3Size(head: Uint8Array): number {
  if (head.length < 10 || ascii(head, 0, 3) !== "ID3") return 0;
  const tag = ((head[6] & 0x7f) << 21) | ((head[7] & 0x7f) << 14) | ((head[8] & 0x7f) << 7) | (head[9] & 0x7f);
  return 10 + tag + (head[5] & 0x10 ? 10 : 0);
}

/** `head` may start with the ID3 tag or (read from after it) with the audio. */
function mp3Info(head: Uint8Array, size: number): AudioInfo {
  let i = id3Size(head);
  // Find the first frame sync within what was read.
  for (; i + 4 <= head.length; i++) {
    if (head[i] !== 0xff || (head[i + 1] & 0xe0) !== 0xe0) continue;
    const version = (head[i + 1] >> 3) & 3;
    const layer = (head[i + 1] >> 1) & 3;
    const bitrateIndex = head[i + 2] >> 4;
    const rateIndex = (head[i + 2] >> 2) & 3;
    if (version === 1 || layer !== 1 || bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) continue;
    const sampleRate = MP3_RATES[version][rateIndex];
    const mono = head[i + 3] >> 6 === 3;
    const samplesPerFrame = version === 3 ? 1152 : 576;
    const kbps = MP3_BITRATES[version === 3 ? "v1" : "v2"][bitrateIndex];
    // Xing/Info sits after the side information; VBRI 32 bytes after the header.
    const side = version === 3 ? (mono ? 17 : 32) : mono ? 9 : 17;
    const x = i + 4 + side;
    let frameCount: number | null = null;
    if (x + 12 <= head.length && (ascii(head, x, 4) === "Xing" || ascii(head, x, 4) === "Info") && head[x + 7] & 1) frameCount = u32be(head, x + 8);
    else if (i + 36 + 18 <= head.length && ascii(head, i + 36, 4) === "VBRI") frameCount = u32be(head, i + 36 + 14);
    const frames = frameCount !== null ? frameCount * samplesPerFrame : Math.round((((size - i) * 8) / (kbps * 1000)) * sampleRate);
    return { kind: "mp3", sampleRate, channels: mono ? 1 : 2, frames };
  }
  return { kind: "mp3", sampleRate: null, channels: null, frames: null };
}

/** Granule position (sample frames for Vorbis; 48 kHz frames for Opus) of the last Ogg page in `tail`. */
export function lastOggGranule(tail: Uint8Array): number | null {
  for (let i = tail.length - 27; i >= 0; i--) {
    if (tail[i] === 0x4f && tail[i + 1] === 0x67 && tail[i + 2] === 0x67 && tail[i + 3] === 0x53 && tail[i + 4] === 0) {
      const low = u32le(tail, i + 6);
      const high = u32le(tail, i + 10);
      if (high === 0xffffffff) continue; // -1: no packet ends on this page
      return high * 2 ** 32 + low;
    }
  }
  return null;
}

/** Ogg: the first packet is the Vorbis or Opus identification header. */
function oggInfo(head: Uint8Array, tail: Uint8Array | undefined): AudioInfo {
  const segments = head[26];
  const p = 27 + segments; // first packet
  let sampleRate: number | null = null;
  let channels: number | null = null;
  let opus = false;
  if (p + 16 <= head.length && head[p] === 1 && ascii(head, p + 1, 6) === "vorbis") {
    channels = head[p + 11] || null;
    sampleRate = u32le(head, p + 12) || null;
  } else if (p + 19 <= head.length && ascii(head, p, 8) === "OpusHead") {
    opus = true;
    channels = head[p + 9] || null;
    sampleRate = 48000; // Opus always decodes at 48 kHz
  }
  let frames: number | null = null;
  const granule = tail ? lastOggGranule(tail) : null;
  if (granule !== null) frames = opus ? Math.max(0, granule - u16le(head, p + 10)) : granule;
  return { kind: "ogg", sampleRate, channels, frames };
}

/**
 * Header facts for an audio file. `head` is its first bytes (64 KiB is
 * plenty), `tail` its last bytes (used for Ogg), `size` its total size.
 */
export function readAudioInfo(kind: AudioKind, head: Uint8Array, size: number, tail?: Uint8Array): AudioInfo {
  switch (kind) {
    case "wav":
      return wavInfo(head, size);
    case "flac":
      return flacInfo(head);
    case "mp3":
      return mp3Info(head, size);
    case "ogg":
      return oggInfo(head, tail);
  }
}
