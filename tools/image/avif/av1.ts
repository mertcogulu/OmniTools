/**
 * The parts of an AV1 bitstream an AVIF file needs: the OBUs of a coded frame (AV1 §5.3) and the
 * sequence header's profile, level and colour format (§5.5), from which the av1C configuration
 * record is written (AV1 Codec ISO Media File Format Binding §2.3).
 */

export interface Obu {
  type: number;
  /** The whole OBU, header and size field included. */
  bytes: Uint8Array;
  /** Its payload. */
  payload: Uint8Array;
}

export const OBU_SEQUENCE_HEADER = 1;
export const OBU_TEMPORAL_DELIMITER = 2;

function leb128(b: Uint8Array, at: number): [number, number] {
  let value = 0;
  for (let i = 0; i < 8; i++) {
    const byte = b[at + i];
    if (byte === undefined) throw new Error("AV1: truncated size");
    value += (byte & 0x7f) * 2 ** (7 * i);
    if (!(byte & 0x80)) return [value, i + 1];
  }
  throw new Error("AV1: size too long");
}

/** The OBUs of a low-overhead bitstream (every OBU with its size field). */
export function splitObus(b: Uint8Array): Obu[] {
  const out: Obu[] = [];
  for (let p = 0; p < b.length; ) {
    const header = b[p]!;
    if (header & 0x80) throw new Error("AV1: forbidden bit");
    const type = (header >> 3) & 15;
    const ext = (header >> 2) & 1;
    if (!((header >> 1) & 1)) throw new Error("AV1: OBU without size");
    const [size, n] = leb128(b, p + 1 + ext);
    const start = p + 1 + ext + n;
    if (start + size > b.length) throw new Error("AV1: truncated OBU");
    out.push({ type, bytes: b.subarray(p, start + size), payload: b.subarray(start, start + size) });
    p = start + size;
  }
  return out;
}

class Bits {
  private bit = 0;
  constructor(private b: Uint8Array) {}
  f(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const byte = this.b[this.bit >> 3];
      if (byte === undefined) throw new Error("AV1: truncated sequence header");
      v = v * 2 + ((byte >> (7 - (this.bit & 7))) & 1);
      this.bit++;
    }
    return v;
  }
  uvlc(): number {
    let zeros = 0;
    while (!this.f(1)) if (++zeros >= 32) return 2 ** 32 - 1;
    return zeros ? 2 ** zeros - 1 + this.f(zeros) : 0;
  }
}

export interface SequenceInfo {
  profile: number;
  level: number;
  tier: number;
  highBitDepth: boolean;
  twelveBit: boolean;
  monochrome: boolean;
  subsamplingX: number;
  subsamplingY: number;
  chromaSamplePosition: number;
  maxWidth: number;
  maxHeight: number;
}

/** Reads a sequence header OBU's payload as far as its colour configuration. */
export function readSequenceHeader(payload: Uint8Array): SequenceInfo {
  const r = new Bits(payload);
  const profile = r.f(3);
  r.f(1); // still_picture
  const reduced = r.f(1);
  let level = 0;
  let tier = 0;
  if (reduced) level = r.f(5);
  else {
    let decoderModel = 0;
    let bufferDelayLength = 0;
    if (r.f(1)) {
      // timing_info
      r.f(32);
      r.f(32);
      if (r.f(1)) r.uvlc();
      decoderModel = r.f(1);
      if (decoderModel) {
        bufferDelayLength = r.f(5) + 1;
        r.f(32);
        r.f(5);
        r.f(5);
      }
    }
    const initialDisplayDelay = r.f(1);
    const points = r.f(5) + 1;
    for (let i = 0; i < points; i++) {
      r.f(12);
      const lv = r.f(5);
      const tr = lv > 7 ? r.f(1) : 0;
      if (i === 0) [level, tier] = [lv, tr];
      if (decoderModel && r.f(1)) {
        r.f(bufferDelayLength);
        r.f(bufferDelayLength);
        r.f(1);
      }
      if (initialDisplayDelay && r.f(1)) r.f(4);
    }
  }
  const wBits = r.f(4) + 1;
  const hBits = r.f(4) + 1;
  const maxWidth = r.f(wBits) + 1;
  const maxHeight = r.f(hBits) + 1;
  if (!reduced && r.f(1)) {
    r.f(4);
    r.f(3);
  }
  r.f(3); // 128×128 superblocks, filter intra, intra edge filter
  if (!reduced) {
    r.f(4); // interintra, masked compound, warped motion, dual filter
    const orderHint = r.f(1);
    if (orderHint) r.f(2);
    const chooseScreen = r.f(1);
    const forceScreen = chooseScreen ? 2 : r.f(1);
    if (forceScreen > 0 && !r.f(1)) r.f(1);
    if (orderHint) r.f(3);
  }
  r.f(3); // superres, cdef, restoration
  // color_config
  const highBitDepth = r.f(1) === 1;
  const twelveBit = profile === 2 && highBitDepth ? r.f(1) === 1 : false;
  const monochrome = profile === 1 ? false : r.f(1) === 1;
  let primaries = 2;
  let transfer = 2;
  let matrix = 2;
  if (r.f(1)) {
    primaries = r.f(8);
    transfer = r.f(8);
    matrix = r.f(8);
  }
  let subsamplingX = 1;
  let subsamplingY = 1;
  let chromaSamplePosition = 0;
  if (monochrome) r.f(1);
  else if (primaries === 1 && transfer === 13 && matrix === 0) subsamplingX = subsamplingY = 0;
  else {
    r.f(1); // color_range
    if (profile === 1) subsamplingX = subsamplingY = 0;
    else if (profile === 2) {
      if (twelveBit) {
        subsamplingX = r.f(1);
        subsamplingY = subsamplingX ? r.f(1) : 0;
      } else [subsamplingX, subsamplingY] = [1, 0];
    }
    if (subsamplingX && subsamplingY) chromaSamplePosition = r.f(2);
  }
  return { profile, level, tier, highBitDepth, twelveBit, monochrome, subsamplingX, subsamplingY, chromaSamplePosition, maxWidth, maxHeight };
}

/** The av1C configuration record for a sequence header OBU. */
export function av1Config(sequenceHeader: Obu): Uint8Array {
  const s = readSequenceHeader(sequenceHeader.payload);
  const out = new Uint8Array(4 + sequenceHeader.bytes.length);
  out[0] = 0x81;
  out[1] = (s.profile << 5) | s.level;
  out[2] = (s.tier << 7) | (+s.highBitDepth << 6) | (+s.twelveBit << 5) | (+s.monochrome << 4) | (s.subsamplingX << 3) | (s.subsamplingY << 2) | s.chromaSamplePosition;
  out[3] = 0;
  out.set(sequenceHeader.bytes, 4);
  return out;
}

/** A coded key frame as AVIF item data and its configuration: temporal delimiters dropped. */
export function itemOf(chunk: Uint8Array, previousHeader?: Obu): { data: Uint8Array; config: Uint8Array } {
  const obus = splitObus(chunk);
  const header = obus.find((o) => o.type === OBU_SEQUENCE_HEADER) ?? previousHeader;
  if (!header) throw new Error("AV1: no sequence header");
  const kept = obus.filter((o) => o.type !== OBU_TEMPORAL_DELIMITER);
  const data = new Uint8Array(kept.reduce((n, o) => n + o.bytes.length, 0));
  let at = 0;
  for (const o of kept) {
    data.set(o.bytes, at);
    at += o.bytes.length;
  }
  return { data, config: av1Config(header) };
}
