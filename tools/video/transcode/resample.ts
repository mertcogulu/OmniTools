/**
 * Changes the sample rate of a sound as it streams: a windowed-sinc low-pass filter evaluated at
 * each output sample's position in the input, read from a table of 512 filter phases with linear
 * interpolation between them. 32 input samples weigh into every output sample; when the rate goes
 * down the filter's cut-off moves down with it, so nothing above the new Nyquist frequency folds
 * back into the sound.
 */

const PHASES = 512;
const HALF = 16;

function blackman(x: number): number {
  // x in [-1, 1]
  const t = Math.PI * (x + 1);
  return 0.42 - 0.5 * Math.cos(t) + 0.08 * Math.cos(2 * t);
}

export class Resampler {
  private readonly step: number;
  private readonly half: number;
  private readonly cutoff: number;
  /** Filter value at offsets k / PHASES, k = 0 … half × PHASES (the filter is symmetric). */
  private readonly table: Float32Array;
  private buffers: Float32Array[];
  /** Samples held in the buffers, and the input index of their first one. */
  private held = 0;
  private base = 0;
  /** Input samples pushed and output samples made so far. */
  private pushed = 0;
  private made = 0;

  private readonly from: number;
  private readonly to: number;
  private readonly channels: number;

  constructor(from: number, to: number, channels: number) {
    this.from = from;
    this.to = to;
    this.channels = channels;
    this.step = from / to;
    this.cutoff = Math.min(1, to / from) * 0.95;
    this.half = Math.ceil(HALF / this.cutoff);
    const n = this.half * PHASES + 2;
    this.table = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const t = k / PHASES;
      const x = Math.PI * this.cutoff * t;
      const sinc = t === 0 ? 1 : Math.sin(x) / x;
      this.table[k] = t >= this.half ? 0 : this.cutoff * sinc * blackman(t / this.half);
    }
    this.buffers = Array.from({ length: channels }, () => new Float32Array(4096));
  }

  private weight(d: number): number {
    const p = Math.abs(d) * PHASES;
    const i = Math.floor(p);
    if (i >= this.table.length - 1) return 0;
    const f = p - i;
    return this.table[i] + (this.table[i + 1] - this.table[i]) * f;
  }

  private append(planes: Float32Array[]): void {
    const m = planes[0]?.length ?? 0;
    if (this.held + m > this.buffers[0].length) {
      const size = Math.max(this.buffers[0].length * 2, this.held + m);
      this.buffers = this.buffers.map((b) => {
        const nb = new Float32Array(size);
        nb.set(b.subarray(0, this.held));
        return nb;
      });
    }
    this.buffers.forEach((b, ch) => b.set(planes[ch] ?? planes[0], this.held));
    this.held += m;
    this.pushed += m;
  }

  /** Makes every output sample whose filter window lies within the samples seen (or `limit`). */
  private drain(limit: number): Float32Array[] {
    const out: number[][] = this.buffers.map(() => []);
    const last = this.base + this.held; // first input index not held
    for (;;) {
      const x = (this.made * this.from) / this.to;
      if (this.made >= limit) break;
      const hi = Math.floor(x) + this.half;
      if (hi >= last && limit === Infinity) break;
      const lo = Math.max(this.base, Math.ceil(x - this.half));
      const top = Math.min(last - 1, hi);
      for (let ch = 0; ch < this.channels; ch++) {
        const b = this.buffers[ch];
        let s = 0;
        for (let i = lo; i <= top; i++) s += b[i - this.base] * this.weight(x - i);
        out[ch].push(s);
      }
      this.made++;
    }
    // Keep only what later windows still reach.
    const x = (this.made * this.from) / this.to;
    const keepFrom = Math.max(this.base, Math.floor(x) - this.half - 1);
    const drop = Math.min(this.held, keepFrom - this.base);
    if (drop > 0) {
      this.buffers.forEach((b) => b.copyWithin(0, drop, this.held));
      this.held -= drop;
      this.base += drop;
    }
    return out.map((v) => Float32Array.from(v));
  }

  /** Planes of input in, planes of output out (any length, possibly empty). */
  push(planes: Float32Array[]): Float32Array[] {
    this.append(planes);
    return this.drain(Infinity);
  }

  /** The rest, so the output has exactly round(input × to / from) samples. */
  finish(): Float32Array[] {
    return this.drain(Math.round((this.pushed * this.to) / this.from));
  }
}
