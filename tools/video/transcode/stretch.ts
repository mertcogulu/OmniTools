/**
 * Changes the speed of sound without changing its pitch: WSOLA (waveform-similarity overlap-add,
 * Verhelst & Roelands 1993). Output frames of 40 ms are laid every 20 ms with a Hann window; each
 * is read from the input near where the speed puts it, shifted by up to ±10 ms to where the
 * waveform best continues the previous frame, so the pieces join without phase jumps.
 *
 * Streaming: push planar blocks in, take finished blocks out, then `finish()`. The output has
 * round(input length / speed) samples.
 */
export class TimeStretcher {
  private readonly n: number;
  private readonly hop: number;
  private readonly tolerance: number;
  private readonly window: Float32Array;
  private readonly speed: number;
  private readonly channels: number;
  /** Input not needed any more is dropped; `base` is the absolute index of input[ch][0]. */
  private input: Float32Array[];
  private filled = 0;
  private base = 0;
  private total = 0;
  /** Overlap-add accumulator: the next output samples, `n` long. */
  private acc: Float32Array[];
  private frame = 0;
  /** Absolute input position of the previous frame (after its shift). */
  private prev = -1;
  private produced = 0;
  private ended = false;

  constructor(speed: number, sampleRate: number, channels: number) {
    if (!(speed > 0)) throw new RangeError("speed");
    this.speed = speed;
    this.channels = channels;
    this.n = 2 * Math.max(64, Math.round(sampleRate * 0.02));
    this.hop = this.n / 2;
    this.tolerance = Math.round(sampleRate * 0.01);
    // Periodic Hann: at half overlap the windows add up to exactly 1.
    this.window = new Float32Array(this.n);
    for (let i = 0; i < this.n; i++) this.window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / this.n);
    this.input = Array.from({ length: channels }, () => new Float32Array(this.n * 8));
    this.acc = Array.from({ length: channels }, () => new Float32Array(this.n));
  }

  /** Adds input (one plane per channel, all the same length) and returns finished output. */
  push(planes: Float32Array[]): Float32Array[] {
    const m = planes[0]?.length ?? 0;
    if (this.filled + m > this.input[0].length) {
      const size = Math.max(this.input[0].length * 2, this.filled + m);
      this.input = this.input.map((p) => {
        const q = new Float32Array(size);
        q.set(p.subarray(0, this.filled));
        return q;
      });
    }
    for (let ch = 0; ch < this.channels; ch++) this.input[ch].set(planes[ch] ?? planes[0], this.filled);
    this.filled += m;
    this.total += m;
    return this.run();
  }

  /** The rest of the output, after the last input. */
  finish(): Float32Array[] {
    this.ended = true;
    return this.run();
  }

  private sample(ch: number, at: number): number {
    const i = at - this.base;
    return i >= 0 && i < this.filled ? this.input[ch][i] : 0;
  }

  /** Mono mix at an absolute position, for the similarity search. */
  private mono(at: number): number {
    let v = 0;
    for (let ch = 0; ch < this.channels; ch++) v += this.sample(ch, at);
    return v;
  }

  /** The shift in ±tolerance where input at `nominal` best matches what followed the previous frame. */
  private bestShift(nominal: number): number {
    if (this.prev < 0) return 0;
    const target = this.prev + this.hop;
    const len = this.hop; // compare over the overlapping half
    const lo = Math.max(-this.tolerance, -nominal);
    const hi = this.tolerance;
    const score = (d: number, step: number) => {
      let s = 0;
      let ea = 0;
      for (let i = 0; i < len; i += step) {
        const a = this.mono(nominal + d + i);
        const b = this.mono(target + i);
        s += a * b;
        ea += a * a;
      }
      return ea > 0 ? s / Math.sqrt(ea) : 0;
    };
    // Coarse search on every 8th shift and sample, then refine around the best.
    let best = 0;
    let bestScore = -Infinity;
    for (let d = lo; d <= hi; d += 8) {
      const s = score(d, 8);
      if (s > bestScore) [best, bestScore] = [d, s];
    }
    const coarse = best;
    bestScore = -Infinity;
    for (let d = Math.max(lo, coarse - 8); d <= Math.min(hi, coarse + 8); d++) {
      const s = score(d, 2);
      if (s > bestScore) [best, bestScore] = [d, s];
    }
    return best;
  }

  private run(): Float32Array[] {
    const out: number[][] = Array.from({ length: this.channels }, () => []);
    const target = Math.round(this.total / this.speed);
    for (;;) {
      if (this.ended && this.produced >= target) break;
      const nominal = Math.round(this.frame * this.hop * this.speed);
      // Input needed: the frame at its furthest shift, and what followed the previous frame.
      const need = Math.max(nominal + this.tolerance + this.n, this.prev + this.hop + this.hop);
      if (!this.ended && need > this.base + this.filled) break;
      const at = nominal + this.bestShift(nominal);
      for (let ch = 0; ch < this.channels; ch++) {
        const acc = this.acc[ch];
        for (let i = 0; i < this.n; i++) {
          // The first frame has nothing before it: no fade in.
          const w = this.frame === 0 && i < this.hop ? 1 : this.window[i];
          acc[i] += w * this.sample(ch, at + i);
        }
      }
      this.prev = at;
      this.frame++;
      // The first half of the accumulator is final now.
      const emit = this.ended ? Math.min(this.hop, Math.max(0, target - this.produced)) : this.hop;
      for (let ch = 0; ch < this.channels; ch++) {
        const acc = this.acc[ch];
        for (let i = 0; i < emit; i++) out[ch].push(acc[i]);
        acc.copyWithin(0, this.hop);
        acc.fill(0, this.n - this.hop);
      }
      this.produced += emit;
      // Drop input no later frame can read.
      const keep = Math.min(Math.round(this.frame * this.hop * this.speed) - this.tolerance, this.prev + this.hop) - this.base;
      if (keep > this.n * 4) {
        for (let ch = 0; ch < this.channels; ch++) this.input[ch].copyWithin(0, keep, this.filled);
        this.filled -= keep;
        this.base += keep;
      }
    }
    return out.map((p) => Float32Array.from(p));
  }
}
