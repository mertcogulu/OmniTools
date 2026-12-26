/**
 * Display order of frames an AVI stores in decode order without times: H.264 from the picture
 * order count in each slice header (ITU-T H.264 8.2.1), MPEG-4 Part 2 from the VOP coding types
 * (B-VOPs show before the anchor decoded ahead of them), with DivX "packed" chunks (a P-VOP and a
 * B-VOP in one chunk, then a placeholder) split apart.
 */

/** Reads bits of an RBSP (emulation-prevention bytes removed). */
export class Bits {
  private b: number[];
  private bit = 0;
  constructor(nal: Uint8Array, from = 0) {
    this.b = [];
    for (let i = from; i < nal.length; i++) {
      if (i >= from + 2 && nal[i] === 3 && nal[i - 1] === 0 && nal[i - 2] === 0) continue;
      this.b.push(nal[i]);
    }
  }
  get left() {
    return this.b.length * 8 - this.bit;
  }
  u(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const byte = this.b[this.bit >> 3] ?? 0;
      v = v * 2 + ((byte >> (7 - (this.bit & 7))) & 1);
      this.bit++;
    }
    return v;
  }
  ue(): number {
    let zeros = 0;
    while (this.left > 0 && !this.u(1)) zeros++;
    if (zeros > 31) return 0;
    return 2 ** zeros - 1 + this.u(zeros);
  }
  se(): number {
    const k = this.ue();
    return k & 1 ? (k + 1) / 2 : -k / 2;
  }
}

export interface Sps {
  id: number;
  log2MaxFrameNum: number;
  pocType: number;
  log2MaxPocLsb: number;
  frameMbsOnly: boolean;
  separateColourPlane: boolean;
}

function skipScalingList(r: Bits, size: number) {
  let last = 8;
  let next = 8;
  for (let j = 0; j < size; j++) {
    if (next !== 0) next = (last + r.se() + 256) % 256;
    last = next === 0 ? last : next;
  }
}

/** The fields of a sequence parameter set (NAL type 7, header byte included) that slice headers need. */
export function parseSps(nal: Uint8Array): Sps | null {
  const r = new Bits(nal, 1);
  const profile = r.u(8);
  r.u(16);
  const id = r.ue();
  let separateColourPlane = false;
  if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].includes(profile)) {
    const chroma = r.ue();
    if (chroma === 3) separateColourPlane = !!r.u(1);
    r.ue();
    r.ue();
    r.u(1);
    if (r.u(1)) for (let i = 0; i < (chroma !== 3 ? 8 : 12); i++) if (r.u(1)) skipScalingList(r, i < 6 ? 16 : 64);
  }
  const log2MaxFrameNum = r.ue() + 4;
  const pocType = r.ue();
  let log2MaxPocLsb = 0;
  if (pocType === 0) log2MaxPocLsb = r.ue() + 4;
  else if (pocType === 1) {
    r.u(1);
    r.se();
    r.se();
    const n = r.ue();
    for (let i = 0; i < n && i < 256; i++) r.se();
  }
  r.ue();
  r.u(1);
  r.ue();
  r.ue();
  const frameMbsOnly = !!r.u(1);
  if (r.left < 0 || log2MaxFrameNum > 16 || log2MaxPocLsb > 16 || pocType > 2) return null;
  return { id, log2MaxFrameNum, pocType, log2MaxPocLsb, frameMbsOnly, separateColourPlane };
}

export interface Slice {
  idr: boolean;
  ref: boolean;
  lsb: number;
}

/** The start of a slice header (NAL type 1 or 5, header byte included). */
export function parseSlice(nal: Uint8Array, sps: Sps): Slice | null {
  const type = nal[0] & 0x1f;
  if (type !== 1 && type !== 5) return null;
  const r = new Bits(nal.subarray(0, 64), 1);
  r.ue();
  r.ue();
  r.ue();
  if (sps.separateColourPlane) r.u(2);
  r.u(sps.log2MaxFrameNum);
  if (!sps.frameMbsOnly && r.u(1)) r.u(1);
  if (type === 5) r.ue();
  const lsb = sps.pocType === 0 ? r.u(sps.log2MaxPocLsb) : 0;
  return { idr: type === 5, ref: (nal[0] & 0x60) !== 0, lsb };
}

/** Frame indices in display order, from each frame's first slice (null: unknown, kept in place). */
export function h264DisplayOrder(slices: (Slice | null)[], sps: Sps | null): number[] {
  const n = slices.length;
  const order = Array.from({ length: n }, (_, i) => i);
  if (!sps || sps.pocType !== 0) return order;
  const max = 2 ** sps.log2MaxPocLsb;
  const poc = new Array<number>(n).fill(0);
  let prevMsb = 0;
  let prevLsb = 0;
  let last = 0;
  for (let i = 0; i < n; i++) {
    const s = slices[i];
    if (!s) {
      poc[i] = last;
      continue;
    }
    if (s.idr) prevMsb = prevLsb = 0;
    let msb = prevMsb;
    if (s.lsb < prevLsb && prevLsb - s.lsb >= max / 2) msb = prevMsb + max;
    else if (s.lsb > prevLsb && s.lsb - prevLsb > max / 2) msb = prevMsb - max;
    poc[i] = last = msb + s.lsb;
    if (s.ref) {
      prevMsb = msb;
      prevLsb = s.lsb;
    }
  }
  // Within each run from one IDR picture to the next, pictures show in order of their counts.
  const out: number[] = [];
  for (let i = 0; i < n; ) {
    let j = i + 1;
    while (j < n && !slices[j]?.idr) j++;
    const run = order.slice(i, j).sort((a, b) => poc[a] - poc[b] || a - b);
    out.push(...run);
    i = j;
  }
  return out;
}

// ---------- MPEG-4 Part 2 ----------

/** Where each VOP start code (00 00 01 B6) begins in a chunk. */
export function vopStarts(b: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i + 3 < b.length; i++) if (b[i] === 0 && b[i + 1] === 0 && b[i + 2] === 1 && b[i + 3] === 0xb6) out.push(i);
  return out;
}

/** The headers before the first VOP (visual object sequence, object, layer): the decoder's configuration. */
export function mpeg4Config(b: Uint8Array): Uint8Array | null {
  const first = vopStarts(b)[0] ?? b.length;
  for (let i = 0; i + 3 < first; i++) if (b[i] === 0 && b[i + 1] === 0 && b[i + 2] === 1 && b[i + 3] >= 0x20 && b[i + 3] <= 0x2f) return b.slice(0, first);
  return null;
}

/** Bits of vop_time_increment, from vop_time_increment_resolution in the video object layer header. */
export function timeIncrementBits(config: Uint8Array): number {
  let at = -1;
  for (let i = 0; i + 3 < config.length; i++)
    if (config[i] === 0 && config[i + 1] === 0 && config[i + 2] === 1 && config[i + 3] >= 0x20 && config[i + 3] <= 0x2f) {
      at = i + 4;
      break;
    }
  if (at < 0) return 0;
  const r = new Bits(config, at);
  r.u(1);
  r.u(8);
  let verid = 1;
  if (r.u(1)) {
    verid = r.u(4);
    r.u(3);
  }
  if (r.u(4) === 15) r.u(16);
  if (r.u(1)) {
    r.u(2);
    r.u(1);
    if (r.u(1)) {
      r.u(15 + 1 + 15 + 1 + 15 + 1);
      r.u(3 + 11 + 1 + 15 + 1);
    }
  }
  const shape = r.u(2);
  if (shape === 3 && verid !== 1) r.u(4);
  r.u(1);
  const resolution = r.u(16);
  let bits = 1;
  while (2 ** bits < resolution) bits++;
  return resolution ? bits : 0;
}

export interface Vop {
  /** 0 I, 1 P, 2 B, 3 S (sprite). */
  type: number;
  /** False for a VOP that only repeats the previous one (vop_coded 0). */
  coded: boolean;
}

/** The coding type and coded flag of the VOP whose start code is at `at`. */
export function readVop(b: Uint8Array, at: number, incBits: number): Vop {
  const r = new Bits(b.subarray(at + 4, at + 16));
  const type = r.u(2);
  if (!incBits) return { type, coded: true };
  let guard = 0;
  while (r.u(1) && guard++ < 32);
  r.u(1);
  r.u(incBits);
  r.u(1);
  return { type, coded: !!r.u(1) };
}

/** Frame indices in display order: each B-VOP before the anchor (I, P, S) decoded ahead of it. */
export function mpeg4DisplayOrder(types: number[]): number[] {
  const out: number[] = [];
  let pending = -1;
  types.forEach((t, i) => {
    if (t === 2) out.push(i);
    else {
      if (pending >= 0) out.push(pending);
      pending = i;
    }
  });
  if (pending >= 0) out.push(pending);
  return out;
}

/** Gives the frames their times: the sorted chunk times, handed out in display order. */
export function assignTimes(order: number[], times: number[]): number[] {
  const sorted = [...times].sort((a, b) => a - b);
  const pts = new Array<number>(times.length);
  order.forEach((frame, k) => (pts[frame] = sorted[k]!));
  return pts;
}
