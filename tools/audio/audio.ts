/**
 * Audio engine for the audio tools: edits on decoded audio (one Float32Array
 * of samples in −1…1 per channel) and WAV encoding. Pure and
 * environment-agnostic; decoding and resampling are done by the browser
 * (see decode.ts).
 */

export interface Audio {
  channels: Float32Array[];
  sampleRate: number;
}

export type WavFormat = "pcm16" | "pcm24" | "float32";

/**
 * Most samples (all channels together) the tools decode: 20 minutes of
 * 48 kHz stereo, about 460 MB as 32-bit floats. Longer audio would risk the
 * browser running out of memory, above all on phones.
 */
export const MAX_SAMPLES = 2 * 48_000 * 20 * 60;

export const frames = (a: Audio) => a.channels[0]?.length ?? 0;
export const duration = (a: Audio) => frames(a) / a.sampleRate;

/** Encode as a WAV file (RIFF, little-endian); float32 uses format 3 with a fact chunk. */
export function encodeWav(audio: Audio, format: WavFormat = "pcm16"): Uint8Array {
  const { channels, sampleRate } = audio;
  const n = frames(audio);
  const ch = channels.length;
  const bytesPerSample = format === "pcm16" ? 2 : format === "pcm24" ? 3 : 4;
  const blockAlign = ch * bytesPerSample;
  const dataBytes = n * blockAlign;
  const float = format === "float32";
  const header = float ? 58 : 44;
  if (header + dataBytes > 0xffffffff) throw new RangeError("WAV over 4 GB");
  const out = new Uint8Array(header + dataBytes);
  const v = new DataView(out.buffer);
  const tag = (i: number, s: string) => {
    for (let k = 0; k < 4; k++) out[i + k] = s.charCodeAt(k);
  };
  tag(0, "RIFF");
  v.setUint32(4, header - 8 + dataBytes, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  v.setUint32(16, float ? 18 : 16, true);
  v.setUint16(20, float ? 3 : 1, true);
  v.setUint16(22, ch, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * blockAlign, true);
  v.setUint16(32, blockAlign, true);
  v.setUint16(34, bytesPerSample * 8, true);
  let p = 36;
  if (float) {
    v.setUint16(36, 0, true); // cbSize
    tag(38, "fact");
    v.setUint32(42, 4, true);
    v.setUint32(46, n, true);
    p = 50;
  }
  tag(p, "data");
  v.setUint32(p + 4, dataBytes, true);
  let o = header;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      // Positive samples scale by 2^(bits-1) - 1 and negative ones by 2^(bits-1): ±1 reach full
      // scale, and this is the inverse of how Chromium's decoder maps integers to floats, so PCM
      // decoded there and written again unchanged keeps every sample.
      const s = Math.max(-1, Math.min(1, channels[c][i]));
      if (format === "pcm16") {
        v.setInt16(o, Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), true);
      } else if (format === "pcm24") {
        const x = Math.round(s < 0 ? s * 0x800000 : s * 0x7fffff);
        out[o] = x & 0xff;
        out[o + 1] = (x >> 8) & 0xff;
        out[o + 2] = (x >> 16) & 0xff;
      } else {
        v.setFloat32(o, channels[c][i], true);
      }
      o += bytesPerSample;
    }
  }
  return out;
}

/** Keep `start`…`end` seconds (clamped to the audio). */
export function trim(audio: Audio, start: number, end: number): Audio {
  const n = frames(audio);
  const a = Math.max(0, Math.min(n, Math.round(start * audio.sampleRate)));
  const b = Math.max(a, Math.min(n, Math.round(end * audio.sampleRate)));
  return { sampleRate: audio.sampleRate, channels: audio.channels.map((c) => c.slice(a, b)) };
}

export type FadeCurve = "linear" | "smooth";

/** Gain 0…1 at position t (0…1) through a fade-in. "smooth" is an S-curve (raised cosine). */
export const fadeGain = (t: number, curve: FadeCurve) => (curve === "linear" ? t : 0.5 - 0.5 * Math.cos(Math.PI * t));

/** Fade in over the first `fadeIn` seconds and out over the last `fadeOut` seconds. */
export function fade(audio: Audio, fadeIn: number, fadeOut: number, curve: FadeCurve = "linear"): Audio {
  const n = frames(audio);
  const fi = Math.min(n, Math.round(fadeIn * audio.sampleRate));
  const fo = Math.min(n, Math.round(fadeOut * audio.sampleRate));
  const channels = audio.channels.map((src) => {
    const c = src.slice();
    for (let i = 0; i < fi; i++) c[i] *= fadeGain(i / fi, curve);
    for (let i = 0; i < fo; i++) c[n - 1 - i] *= fadeGain(i / fo, curve);
    return c;
  });
  return { sampleRate: audio.sampleRate, channels };
}

export function reverse(audio: Audio): Audio {
  return { sampleRate: audio.sampleRate, channels: audio.channels.map((c) => c.slice().reverse()) };
}

/** Average all channels into one. */
export function toMono(audio: Audio): Audio {
  if (audio.channels.length <= 1) return { sampleRate: audio.sampleRate, channels: audio.channels.map((c) => c.slice()) };
  const n = frames(audio);
  const out = new Float32Array(n);
  const k = 1 / audio.channels.length;
  for (const c of audio.channels) for (let i = 0; i < n; i++) out[i] += c[i] * k;
  return { sampleRate: audio.sampleRate, channels: [out] };
}

/** Highest absolute sample value over all channels. */
export function peak(audio: Audio): number {
  let p = 0;
  for (const c of audio.channels) for (let i = 0; i < c.length; i++) p = Math.max(p, Math.abs(c[i]));
  return p;
}

export const toDb = (x: number) => (x > 0 ? 20 * Math.log10(x) : -Infinity);
export const fromDb = (db: number) => 10 ** (db / 20);

/**
 * Peak normalization: one gain for the whole file so its loudest sample
 * reaches `targetDb` dBFS. Silence is returned unchanged.
 */
export function normalize(audio: Audio, targetDb: number): { audio: Audio; gainDb: number } {
  const p = peak(audio);
  if (p === 0) return { audio: { sampleRate: audio.sampleRate, channels: audio.channels.map((c) => c.slice()) }, gainDb: 0 };
  const gain = fromDb(targetDb) / p;
  return { audio: { sampleRate: audio.sampleRate, channels: audio.channels.map((c) => c.map((s) => s * gain)) }, gainDb: toDb(gain) };
}

/** Frames after resampling `n` frames from `from` Hz to `to` Hz. */
export const resampledFrames = (n: number, from: number, to: number) => Math.round((n * to) / from);

/**
 * Minimum and maximum of each of `buckets` equal slices of a channel, for
 * drawing a waveform. Several channels are combined (overall min and max).
 */
export function waveform(channels: Float32Array[], buckets: number): { min: Float32Array; max: Float32Array } {
  const n = channels[0]?.length ?? 0;
  const min = new Float32Array(buckets);
  const max = new Float32Array(buckets);
  for (let b = 0; b < buckets; b++) {
    const a = Math.floor((b * n) / buckets);
    const z = Math.max(a + 1, Math.floor(((b + 1) * n) / buckets));
    let lo = 0;
    let hi = 0;
    for (const c of channels) {
      for (let i = a; i < z && i < n; i++) {
        const s = c[i];
        if (s < lo) lo = s;
        if (s > hi) hi = s;
      }
    }
    min[b] = lo;
    max[b] = hi;
  }
  return { min, max };
}

/** Parse a time typed as seconds ("75.5") or minutes and seconds ("1:15.5", "0:01:15"). */
export function parseTime(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (!t) return null;
  if (!/^\d+(?::\d{1,2})*(?:\.\d+)?$/.test(t) && !/^\d*\.\d+$/.test(t)) return null;
  const parts = t.split(":").map(Number);
  if (parts.some((x) => !Number.isFinite(x))) return null;
  if (parts.slice(1).some((x) => x >= 60)) return null;
  return parts.reduce((acc, x) => acc * 60 + x, 0);
}

/** Format seconds as m:ss.s (or h:mm:ss.s). */
export function formatTime(seconds: number, decimals = 1): string {
  const f = 10 ** decimals;
  const s = Math.round(Math.max(0, seconds) * f) / f;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = (s % 60).toFixed(decimals).padStart(decimals ? 3 + decimals : 2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}
