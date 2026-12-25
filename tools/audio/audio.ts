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

/* ---------- Test tones (T171) ---------- */

export type ToneShape = "sine" | "square" | "triangle" | "sawtooth" | "noise";

export interface ToneOptions {
  shape: ToneShape;
  /** Frequency in Hz; with `endFrequency`, a sweep from this one. */
  frequency: number;
  endFrequency?: number;
  /** Sweep curve: logarithmic sounds even across octaves. */
  sweep?: "linear" | "log";
  duration: number;
  sampleRate: number;
  /** Peak level in dBFS (≤ 0). */
  levelDb: number;
  channels: 1 | 2;
  /** Seed for the noise generator, so results are reproducible. */
  seed?: number;
}

/** Length of the short fade at each end that prevents clicks, in seconds. */
export const TONE_EDGE = 0.005;

/** Phase (in cycles) at time t for a constant tone or a linear/logarithmic sweep. */
function phaseAt(t: number, o: ToneOptions): number {
  const f0 = o.frequency;
  const f1 = o.endFrequency ?? f0;
  if (f1 === f0) return f0 * t;
  const T = o.duration;
  if (o.sweep === "log") {
    const k = Math.log(f1 / f0) / T;
    return (f0 * (Math.exp(k * t) - 1)) / k;
  }
  return f0 * t + ((f1 - f0) * t * t) / (2 * T);
}

/** Generate a test tone or white noise, with 5 ms fades at both ends. */
export function generateTone(o: ToneOptions): Audio {
  const n = Math.max(1, Math.round(o.duration * o.sampleRate));
  const amp = fromDb(Math.min(0, o.levelDb));
  const out = new Float32Array(n);
  let seed = (o.seed ?? 1) >>> 0 || 1;
  const random = () => {
    // xorshift32: fast, reproducible, good enough for test noise.
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 0xffffffff;
  };
  for (let i = 0; i < n; i++) {
    const p = phaseAt(i / o.sampleRate, o);
    const x = p - Math.floor(p); // 0…1 within the cycle
    let s: number;
    switch (o.shape) {
      case "sine":
        s = Math.sin(2 * Math.PI * p);
        break;
      case "square":
        s = x < 0.5 ? 1 : -1;
        break;
      case "triangle":
        s = x < 0.25 ? 4 * x : x < 0.75 ? 2 - 4 * x : 4 * x - 4;
        break;
      case "sawtooth":
        s = 2 * x - 1;
        break;
      case "noise":
        s = 2 * random() - 1;
        break;
    }
    out[i] = s * amp;
  }
  const edge = Math.min(Math.floor(n / 2), Math.round(TONE_EDGE * o.sampleRate));
  for (let i = 0; i < edge; i++) {
    const g = i / edge;
    out[i] *= g;
    out[n - 1 - i] *= g;
  }
  return { sampleRate: o.sampleRate, channels: o.channels === 2 ? [out, out.slice()] : [out] };
}

/* ---------- Statistics (T172) ---------- */

export interface AudioStats {
  peakDb: number;
  rmsDb: number;
  /** Samples at or beyond full scale (|s| ≥ 0.9999), a sign of clipping. */
  clipped: number;
  /** Per channel: peak and RMS in dBFS. */
  channels: { peakDb: number; rmsDb: number }[];
}

export function stats(audio: Audio): AudioStats {
  let clipped = 0;
  let sumAll = 0;
  let peakAll = 0;
  const per = audio.channels.map((c) => {
    let p = 0;
    let sum = 0;
    for (let i = 0; i < c.length; i++) {
      const a = Math.abs(c[i]);
      if (a > p) p = a;
      sum += c[i] * c[i];
      if (a >= 0.9999) clipped++;
    }
    sumAll += sum;
    peakAll = Math.max(peakAll, p);
    return { peakDb: toDb(p), rmsDb: toDb(Math.sqrt(sum / Math.max(1, c.length))) };
  });
  const total = frames(audio) * audio.channels.length;
  return { peakDb: toDb(peakAll), rmsDb: toDb(Math.sqrt(sumAll / Math.max(1, total))), clipped, channels: per };
}

/* ---------- Silence (T168) ---------- */

/** Window for loudness measurement when finding silence: 10 ms. */
export const SILENCE_WINDOW = 0.01;

/**
 * Silent stretches (in sample frames, [start, end)) at least `minLength`
 * seconds long, where every 10 ms window's RMS over all channels is below
 * `thresholdDb`.
 */
export function silentSpans(audio: Audio, thresholdDb: number, minLength: number): [number, number][] {
  const n = frames(audio);
  const w = Math.max(1, Math.round(SILENCE_WINDOW * audio.sampleRate));
  const limit = fromDb(thresholdDb) ** 2;
  const spans: [number, number][] = [];
  let runStart = -1;
  for (let a = 0; a < n; a += w) {
    const b = Math.min(n, a + w);
    let sum = 0;
    for (const c of audio.channels) for (let i = a; i < b; i++) sum += c[i] * c[i];
    const quiet = sum / ((b - a) * audio.channels.length) < limit;
    if (quiet && runStart < 0) runStart = a;
    if (!quiet && runStart >= 0) {
      spans.push([runStart, a]);
      runStart = -1;
    }
  }
  if (runStart >= 0) spans.push([runStart, n]);
  const min = minLength * audio.sampleRate;
  return spans.filter(([a, b]) => b - a >= min);
}

/**
 * Remove silent stretches. `keep` seconds of each silence are kept at its
 * edges (so words aren't clipped and pauses don't vanish entirely);
 * `edgesOnly` removes only silence at the start and end.
 */
export function removeSilence(audio: Audio, spans: [number, number][], keep: number, edgesOnly: boolean): { audio: Audio; removed: number } {
  const n = frames(audio);
  const pad = Math.round(keep * audio.sampleRate);
  const cuts: [number, number][] = [];
  for (const [a, b] of spans) {
    const atStart = a === 0;
    const atEnd = b === n;
    if (edgesOnly && !atStart && !atEnd) continue;
    const from = atStart ? 0 : a + pad;
    const to = atEnd ? n : b - pad;
    if (to > from) cuts.push([from, to]);
  }
  if (!cuts.length) return { audio: { sampleRate: audio.sampleRate, channels: audio.channels.map((c) => c.slice()) }, removed: 0 };
  const removed = cuts.reduce((s, [a, b]) => s + b - a, 0);
  const channels = audio.channels.map((c) => {
    const out = new Float32Array(n - removed);
    let o = 0;
    let pos = 0;
    for (const [a, b] of cuts) {
      out.set(c.subarray(pos, a), o);
      o += a - pos;
      pos = b;
    }
    out.set(c.subarray(pos), o);
    return out;
  });
  return { audio: { sampleRate: audio.sampleRate, channels }, removed };
}

/* ---------- Merge (T162) ---------- */

/**
 * Join clips end to end (all at one sample rate). Mono clips are copied to
 * every channel when others have more; `gap` seconds of silence go between
 * clips, or a `crossfade` of that many seconds overlaps them (equal-power).
 */
export function concat(clips: Audio[], gap = 0, crossfade = 0): Audio {
  const rate = clips[0]!.sampleRate;
  const ch = Math.max(...clips.map((c) => c.channels.length));
  const lens = clips.map(frames);
  const g = Math.round(gap * rate);
  const xf = clips.length > 1 ? Math.min(Math.round(crossfade * rate), ...lens) : 0;
  const total = lens.reduce((s, l) => s + l, 0) + (clips.length - 1) * (xf ? -xf : g);
  const out = Array.from({ length: ch }, () => new Float32Array(Math.max(0, total)));
  let pos = 0;
  clips.forEach((clip, k) => {
    const n = lens[k]!;
    for (let c = 0; c < ch; c++) {
      const src = clip.channels[Math.min(c, clip.channels.length - 1)]!;
      const dst = out[c]!;
      for (let i = 0; i < n; i++) {
        let s = src[i]!;
        if (xf) {
          if (k > 0 && i < xf) s *= Math.sin(((i + 0.5) / xf) * (Math.PI / 2));
          if (k < clips.length - 1 && i >= n - xf) s *= Math.cos(((i - (n - xf) + 0.5) / xf) * (Math.PI / 2));
        }
        dst[pos + i] += s;
      }
    }
    pos += n + (k < clips.length - 1 ? (xf ? -xf : g) : 0);
  });
  return { sampleRate: rate, channels: out };
}
