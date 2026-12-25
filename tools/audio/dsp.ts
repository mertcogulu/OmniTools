/**
 * Signal processing for the speed, pitch and spectrum tools: an FFT, spectra
 * and a WSOLA time stretch. Pure functions; nothing here touches the DOM.
 */
import { MAX_SAMPLES, type Audio } from "./audio";
import { ToolError } from "@/lib/validation/errors";

/** In-place iterative radix-2 FFT. `re` and `im` must have a power-of-two length. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b]! * cr - im[b]! * ci;
        const ti = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - tr;
        im[b] = im[a]! - ti;
        re[a] = re[a]! + tr;
        im[a] = im[a]! + ti;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

/** The channels averaged into one. */
export function mixdown(audio: Audio): Float32Array {
  const [first, ...rest] = audio.channels;
  if (!rest.length) return first!;
  const out = Float32Array.from(first!);
  for (const c of rest) for (let i = 0; i < out.length; i++) out[i]! += c[i]!;
  for (let i = 0; i < out.length; i++) out[i]! /= audio.channels.length;
  return out;
}

const hann = (size: number) => Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));

/**
 * Magnitude spectrum in dBFS (a full-scale sine reads 0 dB) of `size` samples
 * starting at `start`, with a Hann window. Samples outside the signal count as 0.
 */
function frameDb(x: Float32Array, start: number, size: number, win: Float64Array, re: Float64Array, im: Float64Array, out: Float32Array, offset: number) {
  for (let i = 0; i < size; i++) {
    const k = start + i;
    re[i] = k >= 0 && k < x.length ? x[k]! * win[i]! : 0;
    im[i] = 0;
  }
  fft(re, im);
  const scale = 4 / size;
  for (let b = 0; b < size / 2; b++) {
    const m = Math.hypot(re[b]!, im[b]!) * scale;
    out[offset + b] = m > 1e-12 ? 20 * Math.log10(m) : -240;
  }
}

/**
 * A spectrogram: `columns` spectra evenly spaced over the signal, each `size / 2`
 * bins in dBFS, stored column after column.
 */
export function spectrogram(x: Float32Array, columns: number, size: number): Float32Array {
  const bins = size / 2;
  const out = new Float32Array(columns * bins);
  const win = hann(size);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let c = 0; c < columns; c++) {
    const centre = Math.round(((c + 0.5) / columns) * x.length);
    frameDb(x, centre - size / 2, size, win, re, im, out, c * bins);
  }
  return out;
}

/**
 * The average power spectrum in dBFS over up to `maxFrames` frames spread over
 * the whole signal (half-overlapping when the signal is short enough).
 */
export function averageSpectrum(x: Float32Array, size: number, maxFrames = 2000): Float32Array {
  const bins = size / 2;
  const count = Math.max(1, Math.min(maxFrames, Math.ceil(x.length / (size / 2))));
  const step = x.length <= size ? 0 : (x.length - size) / Math.max(1, count - 1);
  const win = hann(size);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const db = new Float32Array(bins);
  const power = new Float64Array(bins);
  for (let f = 0; f < count; f++) {
    frameDb(x, Math.round(f * step), size, win, re, im, db, 0);
    for (let b = 0; b < bins; b++) power[b]! += 10 ** (db[b]! / 10);
  }
  return Float32Array.from(power, (p) => (p > 0 ? 10 * Math.log10(p / count) : -240));
}

/** The strongest frequency (with parabolic interpolation between bins) and its level. */
export function dominantFrequency(spectrum: Float32Array, sampleRate: number): { frequency: number; db: number } {
  let best = 1;
  for (let b = 2; b < spectrum.length - 1; b++) if (spectrum[b]! > spectrum[best]!) best = b;
  const [a, m, c] = [spectrum[best - 1]!, spectrum[best]!, spectrum[best + 1]!];
  const denom = a - 2 * m + c;
  const shift = denom === 0 ? 0 : (0.5 * (a - c)) / denom;
  const binHz = sampleRate / (spectrum.length * 2);
  return { frequency: (best + shift) * binHz, db: m - 0.25 * (a - c) * shift };
}

/**
 * Stretch audio in time without changing its pitch (WSOLA: waveform-similarity
 * overlap-add). `stretch` is output length / input length, 0.25 to 4. Frames of
 * 30 ms are taken near their nominal place, at the offset (±8 ms) that best
 * continues the previous frame, and overlap-added with a Hann window. The work
 * yields to the event loop now and then so the page stays responsive.
 */
export async function timeStretch(audio: Audio, stretch: number, onProgress?: (done: number) => void): Promise<Audio> {
  if (!(stretch >= 0.25 && stretch <= 4)) throw new ToolError("unknown", { detail: "stretch out of range" });
  const n = audio.channels[0]!.length;
  const outLen = Math.max(1, Math.round(n * stretch));
  if (outLen * audio.channels.length > MAX_SAMPLES) throw new ToolError("output_too_large");
  const sr = audio.sampleRate;
  const hs = Math.max(16, Math.round(sr * 0.015));
  const w = hs * 2;
  const delta = Math.max(4, Math.round(sr * 0.008));
  const ha = hs / stretch;
  const win = hann(w);
  const mono = mixdown(audio);
  const out = audio.channels.map(() => new Float32Array(outLen));
  const wsum = new Float32Array(outLen);
  const at = (i: number) => (i >= 0 && i < n ? mono[i]! : 0);
  const frames = Math.ceil(outLen / hs) + 1;
  const step = 3;
  let prev = 0;
  let lastYield = Date.now();
  for (let k = 0; k < frames; k++) {
    let pos = 0;
    if (k > 0) {
      const natural = prev + hs;
      const nominal = Math.round(k * ha);
      const lo = Math.max(-hs, nominal - delta);
      const hi = Math.min(n, nominal + delta);
      const score = (p: number) => {
        let s = 0;
        for (let i = 0; i < w; i += step) s += at(p + i) * at(natural + i);
        return s;
      };
      // Coarse search every other lag, then refine around the best.
      let best = Math.min(Math.max(nominal, lo), hi);
      let bestScore = -Infinity;
      for (let p = lo; p <= hi; p += 2) {
        const s = score(p);
        if (s > bestScore) [best, bestScore] = [p, s];
      }
      for (const p of [best - 1, best + 1]) {
        if (p < lo || p > hi) continue;
        const s = score(p);
        if (s > bestScore) [best, bestScore] = [p, s];
      }
      pos = best;
    }
    const o = k * hs;
    for (let i = 0; i < w && o + i < outLen; i++) {
      const src = pos + i;
      if (src < 0 || src >= n) {
        wsum[o + i]! += win[i]!;
        continue;
      }
      for (let c = 0; c < out.length; c++) out[c]![o + i]! += win[i]! * audio.channels[c]![src]!;
      wsum[o + i]! += win[i]!;
    }
    prev = pos;
    if (Date.now() - lastYield > 40) {
      onProgress?.(k / frames);
      await new Promise((r) => setTimeout(r, 0));
      lastYield = Date.now();
    }
  }
  for (const c of out) for (let i = 0; i < outLen; i++) if (wsum[i]! > 1e-6) c[i]! /= wsum[i]!;
  onProgress?.(1);
  return { sampleRate: sr, channels: out };
}

/** Frequency ratio of a pitch change in semitones. */
export const semitoneRatio = (semitones: number) => 2 ** (semitones / 12);
