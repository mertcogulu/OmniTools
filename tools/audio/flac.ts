/**
 * A FLAC encoder (RFC 9639), own code. It writes the streamable subset: fixed
 * 4096-sample blocks, CONSTANT / FIXED (orders 0–4) / LPC (up to order 12)
 * subframes, Rice-coded residuals with partition search, stereo decorrelation
 * (left/side, right/side, mid/side) and the MD5 signature of the audio, so any
 * FLAC decoder can verify the result. Integer samples in, bytes out.
 */
import { ToolError } from "@/lib/validation/errors";
import { Md5 } from "@/tools/security/hash";

export interface PcmAudio {
  sampleRate: number;
  /** 8, 16 or 24. */
  bits: number;
  /** One array of signed integer samples per channel (1–8 channels). */
  channels: Int32Array[];
}

export const FLAC_BLOCK = 4096;

/* ---------- bit writer ---------- */

const POW2 = Array.from({ length: 64 }, (_, i) => 2 ** i);

class BitWriter {
  bytes = new Uint8Array(1 << 16);
  length = 0;
  private acc = 0;
  private accBits = 0;

  private push(b: number) {
    if (this.length === this.bytes.length) {
      const next = new Uint8Array(this.bytes.length * 2);
      next.set(this.bytes);
      this.bytes = next;
    }
    this.bytes[this.length++] = b;
  }

  /** Write the low `n` bits (n ≤ 32) of a non-negative value. */
  put(v: number, n: number) {
    if (n === 0) return;
    this.acc = this.acc * POW2[n]! + v;
    this.accBits += n;
    while (this.accBits >= 8) {
      const shift = POW2[this.accBits - 8]!;
      const b = Math.floor(this.acc / shift);
      this.push(b);
      this.acc -= b * shift;
      this.accBits -= 8;
    }
  }

  /** Two's complement of a signed value in `n` bits. */
  putSigned(v: number, n: number) {
    this.put(v < 0 ? v + POW2[n]! : v, n);
  }

  /** `q` zero bits followed by a one. */
  unary(q: number) {
    while (q >= 24) {
      this.put(0, 24);
      q -= 24;
    }
    this.put(1, q + 1);
  }

  alignToByte() {
    if (this.accBits) this.put(0, 8 - this.accBits);
  }

  result() {
    return this.bytes.subarray(0, this.length);
  }
}

/* ---------- checksums ---------- */

const CRC8 = new Uint8Array(256);
const CRC16 = new Uint16Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff;
  CRC8[i] = c;
  let d = i << 8;
  for (let k = 0; k < 8; k++) d = d & 0x8000 ? ((d << 1) ^ 0x8005) & 0xffff : (d << 1) & 0xffff;
  CRC16[i] = d;
}
export function crc8(b: Uint8Array) {
  let c = 0;
  for (const x of b) c = CRC8[c ^ x]!;
  return c;
}
export function crc16(b: Uint8Array) {
  let c = 0;
  for (const x of b) c = ((c << 8) & 0xffff) ^ CRC16[(c >> 8) ^ x]!;
  return c;
}

/* ---------- prediction ---------- */

const zigzag = (r: number) => (r >= 0 ? 2 * r : -2 * r - 1);

/** Residual of a FIXED predictor of the given order (warm-up samples excluded). */
function fixedResidual(x: Int32Array, order: number, out: Float64Array): number {
  const n = x.length;
  for (let i = order; i < n; i++) {
    let r: number;
    switch (order) {
      case 0:
        r = x[i]!;
        break;
      case 1:
        r = x[i]! - x[i - 1]!;
        break;
      case 2:
        r = x[i]! - 2 * x[i - 1]! + x[i - 2]!;
        break;
      case 3:
        r = x[i]! - 3 * x[i - 1]! + 3 * x[i - 2]! - x[i - 3]!;
        break;
      default:
        r = x[i]! - 4 * x[i - 1]! + 6 * x[i - 2]! - 4 * x[i - 3]! + x[i - 4]!;
    }
    out[i - order] = r;
  }
  return n - order;
}

/** LPC coefficients for orders 1..maxOrder from a Tukey-windowed block (Levinson-Durbin). */
function lpcCoefficients(x: Int32Array, maxOrder: number): number[][] {
  const n = x.length;
  const w = new Float64Array(n);
  const taper = Math.max(1, Math.floor(n * 0.25));
  for (let i = 0; i < n; i++) {
    let g = 1;
    if (i < taper) g = 0.5 - 0.5 * Math.cos((Math.PI * i) / taper);
    else if (i >= n - taper) g = 0.5 - 0.5 * Math.cos((Math.PI * (n - 1 - i)) / taper);
    w[i] = x[i]! * g;
  }
  const r = new Float64Array(maxOrder + 1);
  for (let lag = 0; lag <= maxOrder; lag++) {
    let s = 0;
    for (let i = lag; i < n; i++) s += w[i]! * w[i - lag]!;
    r[lag] = s;
  }
  const out: number[][] = [];
  if (r[0] === 0) return out;
  r[0]! *= 1 + 1e-9;
  let a: number[] = [];
  let err = r[0]!;
  for (let i = 1; i <= maxOrder; i++) {
    let acc = r[i]!;
    for (let j = 0; j < i - 1; j++) acc -= a[j]! * r[i - 1 - j]!;
    const k = acc / err;
    const next = a.slice();
    next[i - 1] = k;
    for (let j = 0; j < i - 1; j++) next[j] = a[j]! - k * a[i - 2 - j]!;
    a = next;
    err *= 1 - k * k;
    out.push(a.slice());
    if (!(err > 0)) break;
  }
  return out;
}

/** Quantize LPC coefficients to `precision` bits with a non-negative shift (libFLAC's method). */
function quantize(lp: number[], precision: number): { q: Int32Array; shift: number } | null {
  const cmax = Math.max(...lp.map(Math.abs));
  if (!(cmax > 0) || !Number.isFinite(cmax)) return null;
  const log2cmax = Math.floor(Math.log2(cmax)) + 1;
  const limit = 2 ** (precision - 1) - 1;
  let shift = precision - 1 - log2cmax;
  shift = Math.min(15, Math.max(0, shift));
  const q = new Int32Array(lp.length);
  let error = 0;
  for (let i = 0; i < lp.length; i++) {
    error += lp[i]! * 2 ** shift;
    const v = Math.max(-limit - 1, Math.min(limit, Math.round(error)));
    q[i] = v;
    error -= v;
  }
  return { q, shift };
}

function lpcResidual(x: Int32Array, q: Int32Array, shift: number, out: Float64Array): number {
  const order = q.length;
  const div = 2 ** shift;
  for (let i = order; i < x.length; i++) {
    let s = 0;
    for (let j = 0; j < order; j++) s += q[j]! * x[i - 1 - j]!;
    out[i - order] = x[i]! - Math.floor(s / div);
  }
  return x.length - order;
}

/* ---------- residual coding ---------- */

interface RicePlan {
  bits: number;
  order: number;
  params: number[];
}

/** Best partition order and Rice parameters, with an estimated size in bits. */
function planRice(res: Float64Array, count: number, blockSize: number, predOrder: number): RicePlan {
  const maxK = 30;
  let maxP = 0;
  while (maxP < 8 && blockSize % (1 << (maxP + 1)) === 0 && blockSize >> (maxP + 1) > predOrder) maxP++;
  // Sum of zigzagged residuals per partition at the finest order, then merge upwards.
  const parts = 1 << maxP;
  const sums = new Float64Array(parts);
  const lens = new Int32Array(parts);
  const per = blockSize >> maxP;
  for (let p = 0; p < parts; p++) {
    const start = p === 0 ? 0 : p * per - predOrder;
    const end = (p + 1) * per - predOrder;
    let s = 0;
    for (let i = start; i < end && i < count; i++) s += zigzag(res[i]!);
    sums[p] = s;
    lens[p] = Math.max(0, Math.min(end, count) - start);
  }
  const cost = (sum: number, len: number) => {
    if (len === 0) return { k: 0, bits: 0 };
    let k = sum > len ? Math.min(maxK, Math.floor(Math.log2(sum / len))) : 0;
    let best = len * (k + 1) + Math.floor(sum / POW2[k]!);
    for (const t of [k - 1, k + 1]) {
      if (t < 0 || t > maxK) continue;
      const b = len * (t + 1) + Math.floor(sum / POW2[t]!);
      if (b < best) [best, k] = [b, t];
    }
    return { k, bits: best };
  };
  let bestPlan: RicePlan | null = null;
  let curSums = sums;
  let curLens = lens;
  for (let p = maxP; p >= 0; p--) {
    const n = 1 << p;
    const params: number[] = [];
    let bits = 6;
    for (let i = 0; i < n; i++) {
      const c = cost(curSums[i]!, curLens[i]!);
      params.push(c.k);
      bits += c.bits + 5;
    }
    if (!bestPlan || bits < bestPlan.bits) bestPlan = { bits, order: p, params };
    if (p > 0) {
      const s2 = new Float64Array(n / 2);
      const l2 = new Int32Array(n / 2);
      for (let i = 0; i < n / 2; i++) {
        s2[i] = curSums[2 * i]! + curSums[2 * i + 1]!;
        l2[i] = curLens[2 * i]! + curLens[2 * i + 1]!;
      }
      curSums = s2;
      curLens = l2;
    }
  }
  return bestPlan!;
}

function writeResidual(w: BitWriter, res: Float64Array, plan: RicePlan, blockSize: number, predOrder: number) {
  const rice2 = plan.params.some((k) => k > 14);
  w.put(rice2 ? 1 : 0, 2);
  w.put(plan.order, 4);
  const parts = 1 << plan.order;
  const per = blockSize >> plan.order;
  let i = 0;
  for (let p = 0; p < parts; p++) {
    const k = plan.params[p]!;
    w.put(k, rice2 ? 5 : 4);
    const len = p === 0 ? per - predOrder : per;
    const pk = POW2[k]!;
    for (let j = 0; j < len; j++, i++) {
      const u = zigzag(res[i]!);
      const q = Math.floor(u / pk);
      w.unary(q);
      w.put(u - q * pk, k);
    }
  }
}

/* ---------- subframes ---------- */

interface Candidate {
  bits: number;
  write: (w: BitWriter) => void;
}

function subframe(x: Int32Array, bps: number, maxLpc: number): Candidate {
  const n = x.length;
  if (x.every((v) => v === x[0])) {
    return {
      bits: 8 + bps,
      write: (w) => {
        w.put(0, 8);
        w.putSigned(x[0]!, bps);
      },
    };
  }
  const verbatim: Candidate = {
    bits: 8 + n * bps,
    write: (w) => {
      w.put(0b00000010, 8);
      for (let i = 0; i < n; i++) w.putSigned(x[i]!, bps);
    },
  };
  let best = verbatim;
  const consider = (order: number, header: number, extra: number, writeExtra: (w: BitWriter) => void, res: Float64Array, count: number) => {
    if (n <= order) return;
    const plan = planRice(res, count, n, order);
    const bits = 8 + order * bps + extra + plan.bits;
    if (bits >= best.bits) return;
    const saved = res.slice(0, count);
    best = {
      bits,
      write: (w) => {
        w.put(header, 8);
        for (let i = 0; i < order; i++) w.putSigned(x[i]!, bps);
        writeExtra(w);
        writeResidual(w, saved, plan, n, order);
      },
    };
  };
  const res = new Float64Array(n);
  for (let order = 0; order <= 4 && order < n; order++) {
    const count = fixedResidual(x, order, res);
    consider(order, (0b001000 | order) << 1, 0, () => {}, res, count);
  }
  if (maxLpc > 0 && n > 32) {
    const precision = bps <= 16 ? 14 : 15;
    const sets = lpcCoefficients(x, Math.min(maxLpc, n - 1));
    for (const order of [2, 4, 6, 8, 10, 12]) {
      const lp = sets[order - 1];
      if (!lp) continue;
      const qz = quantize(lp, precision);
      if (!qz) continue;
      const count = lpcResidual(x, qz.q, qz.shift, res);
      // Residuals must fit in 32-bit signed integers for decoders.
      let ok = true;
      for (let i = 0; i < count; i++) if (Math.abs(res[i]!) >= 2 ** 31 - 1) ok = false;
      if (!ok) continue;
      const q = qz.q;
      const shift = qz.shift;
      consider(order, (0b100000 | (order - 1)) << 1, 4 + 5 + order * precision, (w) => {
        w.put(precision - 1, 4);
        w.put(shift, 5);
        for (const c of q) w.putSigned(c, precision);
      }, res, count);
    }
  }
  return best;
}

/* ---------- frames ---------- */

function utf8Number(n: number): number[] {
  if (n < 0x80) return [n];
  const bytes: number[] = [];
  const count = n < 0x800 ? 2 : n < 0x10000 ? 3 : n < 0x200000 ? 4 : n < 0x4000000 ? 5 : n < 0x80000000 ? 6 : 7;
  for (let i = count - 1; i > 0; i--) {
    bytes.unshift(0x80 | (n % 64));
    n = Math.floor(n / 64);
  }
  const lead = count === 7 ? 0xfe : (0xff << (8 - count)) & 0xff;
  bytes.unshift(lead | n);
  return bytes;
}

const RATE_CODES: Record<number, number> = { 88200: 1, 176400: 2, 192000: 3, 8000: 4, 16000: 5, 22050: 6, 24000: 7, 32000: 8, 44100: 9, 48000: 10, 96000: 11 };
const BITS_CODES: Record<number, number> = { 8: 1, 12: 2, 16: 4, 20: 5, 24: 6 };

function frame(pcm: PcmAudio, start: number, frameNumber: number, maxLpc: number): Uint8Array {
  const { sampleRate, bits } = pcm;
  const n = Math.min(FLAC_BLOCK, pcm.channels[0]!.length - start);
  const chans = pcm.channels.map((c) => c.subarray(start, start + n));
  let assignment = chans.length - 1;
  let subs: Candidate[];
  if (chans.length === 2) {
    const [l, r] = chans as [Int32Array, Int32Array];
    const side = new Int32Array(n);
    const mid = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      side[i] = l[i]! - r[i]!;
      mid[i] = (l[i]! + r[i]!) >> 1;
    }
    const L = subframe(l, bits, maxLpc);
    const R = subframe(r, bits, maxLpc);
    const S = subframe(side, bits + 1, maxLpc);
    const M = subframe(mid, bits, maxLpc);
    const options: [number, Candidate[]][] = [
      [1, [L, R]],
      [8, [L, S]],
      [9, [S, R]],
      [10, [M, S]],
    ];
    options.sort((a, b) => a[1][0]!.bits + a[1][1]!.bits - (b[1][0]!.bits + b[1][1]!.bits));
    [assignment, subs] = options[0]!;
  } else subs = chans.map((c) => subframe(c, bits, maxLpc));

  const rateCode = RATE_CODES[sampleRate] ?? (sampleRate % 1000 === 0 && sampleRate <= 255000 ? 12 : sampleRate <= 65535 ? 13 : 14);
  const head = new BitWriter();
  head.put(0xfff8, 16);
  head.put(n === FLAC_BLOCK ? 12 : 7, 4);
  head.put(rateCode, 4);
  head.put(assignment, 4);
  head.put(BITS_CODES[bits]!, 3);
  head.put(0, 1);
  for (const b of utf8Number(frameNumber)) head.put(b, 8);
  if (n !== FLAC_BLOCK) head.put(n - 1, 16);
  if (rateCode === 12) head.put(sampleRate / 1000, 8);
  else if (rateCode === 13) head.put(sampleRate, 16);
  else if (rateCode === 14) head.put(sampleRate / 10, 16);
  const headBytes = head.result();
  const w = new BitWriter();
  for (const b of headBytes) w.put(b, 8);
  w.put(crc8(headBytes), 8);
  for (const s of subs) s.write(w);
  w.alignToByte();
  const body = w.result().slice();
  const crc = crc16(body);
  const out = new Uint8Array(body.length + 2);
  out.set(body);
  out[body.length] = crc >> 8;
  out[body.length + 1] = crc & 255;
  return out;
}

/** MD5 of the samples as interleaved little-endian signed integers, as STREAMINFO requires. */
function audioMd5(pcm: PcmAudio): Uint8Array {
  const md5 = new Md5();
  const bytesPer = pcm.bits / 8;
  const n = pcm.channels[0]!.length;
  const chunk = 4096;
  const buf = new Uint8Array(chunk * pcm.channels.length * bytesPer);
  for (let s = 0; s < n; s += chunk) {
    const m = Math.min(chunk, n - s);
    let o = 0;
    for (let i = 0; i < m; i++) {
      for (const c of pcm.channels) {
        const v = c[s + i]!;
        for (let b = 0; b < bytesPer; b++) buf[o++] = (v >> (8 * b)) & 255;
      }
    }
    md5.update(buf.subarray(0, o));
  }
  return md5.digest();
}

export interface FlacOptions {
  /** Highest LPC order tried: 8 is quick, 12 compresses a little better. */
  maxLpcOrder?: number;
  vendor?: string;
  onProgress?: (done: number) => void;
}

/** Encode integer PCM as a FLAC file. Yields to the event loop now and then. */
export async function encodeFlac(pcm: PcmAudio, options: FlacOptions = {}): Promise<Uint8Array> {
  const { bits, sampleRate } = pcm;
  const ch = pcm.channels.length;
  if (![8, 16, 24].includes(bits)) throw new ToolError("unsupported_output");
  if (ch < 1 || ch > 8 || sampleRate < 1 || sampleRate > 655350) throw new ToolError("unsupported_output");
  const n = pcm.channels[0]!.length;
  const frames: Uint8Array[] = [];
  let minFrame = Infinity;
  let maxFrame = 0;
  let last = Date.now();
  for (let start = 0, f = 0; start < n; start += FLAC_BLOCK, f++) {
    const fr = frame(pcm, start, f, options.maxLpcOrder ?? 8);
    frames.push(fr);
    minFrame = Math.min(minFrame, fr.length);
    maxFrame = Math.max(maxFrame, fr.length);
    if (Date.now() - last > 40) {
      options.onProgress?.(start / n);
      await new Promise((r) => setTimeout(r, 0));
      last = Date.now();
    }
  }
  if (!frames.length) minFrame = maxFrame = 0;

  const si = new BitWriter();
  si.put(FLAC_BLOCK, 16);
  si.put(FLAC_BLOCK, 16);
  si.put(minFrame, 24);
  si.put(maxFrame, 24);
  si.put(sampleRate, 20);
  si.put(ch - 1, 3);
  si.put(bits - 1, 5);
  si.put(Math.floor(n / 2 ** 32), 4);
  si.put(n % 2 ** 32, 32);
  for (const b of audioMd5(pcm)) si.put(b, 8);
  const streaminfo = si.result();

  const vendor = new TextEncoder().encode(options.vendor ?? "Tulyra FLAC encoder");
  const vorbis = new Uint8Array(8 + vendor.length);
  new DataView(vorbis.buffer).setUint32(0, vendor.length, true);
  vorbis.set(vendor, 4);
  const blocks: [number, Uint8Array][] = [
    [0, streaminfo],
    [4, vorbis],
    [1, new Uint8Array(1024)],
  ];
  const parts: Uint8Array[] = [Uint8Array.from([0x66, 0x4c, 0x61, 0x43])];
  blocks.forEach(([type, data], i) => {
    parts.push(Uint8Array.of((i === blocks.length - 1 ? 0x80 : 0) | type, data.length >> 16, (data.length >> 8) & 255, data.length & 255), data);
  });
  parts.push(...frames);
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  options.onProgress?.(1);
  return out;
}
